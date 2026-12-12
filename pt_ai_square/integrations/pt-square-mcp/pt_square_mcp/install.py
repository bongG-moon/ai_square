"""Scope-bound, reviewed installation plans with owned-change rollback."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import time
import uuid
import zipfile

from .config import SquareError, atomic_json, read_json, no_links, scoped_path
from .files import extract, safe_entries, sha256
from .profiles import relative, validate_profile
from .client import installation_download_directory, installation_fields
from ._vendor.package_contract import read_package
from . import transactions


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(',',':')).encode()).hexdigest()


def tree_digest(path):
    path = no_links(path)
    return digest([(p.relative_to(path).as_posix(), sha256(p)) for p in sorted(path.rglob('*')) if no_links(p).is_file()])


def directory_identity(path):
    path = no_links(path)
    if not path.is_dir():
        raise SquareError('선택한 설치 폴더가 없거나 변경되었습니다. 폴더를 다시 선택하세요.')
    info = path.stat()
    return [info.st_dev, info.st_ino]


def check_directory_identity(path, expected):
    if (not isinstance(expected, list) or len(expected) != 2
            or any(type(value) is not int for value in expected)
            or directory_identity(path) != expected):
        raise SquareError('선택한 설치 폴더가 변경되었습니다. 설치를 다시 준비하세요.')


def replace_args(args, scope_dir, install_dir, entrypoint):
    return [s.replace('{scopeDir}',str(scope_dir)).replace('{installDir}',str(install_dir)).replace('{entrypoint}',str(entrypoint)) for s in args]


def installation_profile(manifest):
    """Keep the original manifest unchanged for download and approval checks."""
    if manifest.get('installProfile') is not None:
        return validate_profile(manifest['installProfile'])
    package = manifest.get('package')
    if (not manifest.get('downloadUrl') or manifest.get('packageWarning')
            or Path(str(manifest.get('filename'))).suffix.lower() != '.zip'):
        return None
    if package is not None and (not isinstance(package, dict) or package.get('entryPoint') != 'SKILL.md'
                                or package.get('type') != 'Skill' or package.get('platform') != 'Claude'
                                or 'installProfile' in package):
        return None
    # Earlier manifests only exposed platform and type inside the package.
    if (manifest.get('type', (package or {}).get('type')) != 'Skill'
            or manifest.get('platform', (package or {}).get('platform')) != 'Claude'):
        return None
    name = installation_fields(manifest)['installedSkillName']
    if not re.fullmatch('[a-z][a-z0-9-]{1,63}', name) or name in {'synced', 'anthropic-skills'}:
        return None
    try:
        relative(name)
    except SquareError:
        return None
    return validate_profile(dict(schemaVersion=1, kind='skill', host='claude', slug=name,
                                 scopes=['project', 'user'], entrypoint='SKILL.md'))


def check_inferred_skill(artifact, manifest, profile):
    """Require a canonical root file and the exact declared name before writing."""
    error = 'ZIP 최상위 SKILL.md와 배포 정보를 확인할 수 없습니다. 파일을 내려받아 설치 안내를 확인하세요.'
    try:
        with zipfile.ZipFile(artifact) as archive:
            entries = safe_entries(archive)
            entry = next((e for e in entries if e.filename == 'SKILL.md'), None)
            if not entry or entry.is_dir() or not 0 < entry.file_size <= 128 * 1024:
                raise SquareError(error)
            package = read_package(archive)
            if (package is None and manifest.get('package') is not None
                    or package and (package['type'] != 'Skill' or package['platform'] != 'Claude'
                                    or package['entryPoint'] != 'SKILL.md')):
                raise SquareError(error)
            text = archive.read(entry).decode('utf-8-sig')
    except SquareError:
        raise
    except (zipfile.BadZipFile, ValueError, RuntimeError, RecursionError):
        raise SquareError(error) from None
    header = re.match(r'\A---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|$)', text, re.S)
    names = re.findall(r'^name[ \t]*:[ \t]*(.*?)[ \t]*\r?$', header.group(1), re.M) if header else []
    slug = profile['slug']
    if (len(names) != 1 or names[0] not in (slug, f'"{slug}"', f"'{slug}'")
            or not text[header.end():].strip()):
        raise SquareError('SKILL.md의 이름 또는 본문이 설치 준비안과 맞지 않습니다. 설치하지 않았습니다.')


def check_update_path(record, target, config_file, kind):
    """A plan or record from an older client may point at a different slug."""
    if not record:
        return
    if (record.get('target') != str(target)
            or record.get('configFile') != (str(config_file) if config_file else None)
            or kind == 'mcp' and record.get('serverName') != 'pt-square-' + target.name
            or kind == 'installer' and record.get('status') in {'installed', 'configured'}):
        raise SquareError('새 버전의 설치 위치나 유형이 기존 버전과 다릅니다. 기존 파일과 설정은 유지했습니다. '
                          '등록자에게 기존 설치 폴더명과 유형을 유지한 버전을 요청하세요.')
    if not target.is_dir():
        raise SquareError('기존 설치 폴더가 없습니다. 이전 버전 파일을 확인한 뒤 업데이트하세요.')
    if record.get('scopeIdentity') is not None:
        check_directory_identity(record['scopeDir'], record['scopeIdentity'])


class Installer:
    def __init__(self, settings, client, home=None):
        self.settings, self.client = settings, client
        self.home = no_links(home or Path.home())
        self.record_path = settings.state / 'installations.json'

    def records(self):
        return read_json(self.record_path) if self.record_path.exists() else {}

    def recover(self):
        """Reconcile interrupted mutations without downloading or executing again."""
        return transactions.recover(self)

    def _recover_before_write(self):
        result = self.recover()
        if result['blocked']:
            raise SquareError('중단된 설치를 먼저 확인해야 합니다. 설치된 기능의 복구 안내와 보관본을 확인하세요. 사용자 파일은 변경하지 않았습니다.')
        return result

    def _identity(self, tool_id, host, scope, directory):
        return digest([self.settings.url,tool_id,host,scope,str(directory)])

    def prepare(self, tool_id, scope, project_path='', *, project_roots=()):
        self._recover_before_write()
        if scope not in {'project','user'}:
            raise SquareError('설치 범위를 project(현재 작업 폴더) 또는 user(내 계정)로 명시하세요. 기본 범위는 없습니다.')
        # Additional roots come only from the current MCP host session. They
        # never become persistent source/upload permissions in trustedRoots.
        roots = [*self.settings.roots, *(no_links(root) for root in project_roots)]
        scope_dir = scoped_path(project_path, roots, existing=True) if scope == 'project' and project_path else self.home if scope == 'user' else None
        if scope_dir is None or not scope_dir.is_dir():
            raise SquareError('프로젝트 설치에는 허용된 프로젝트 폴더를 지정하세요.')
        scope_identity = directory_identity(scope_dir)
        manifest = self.client.manifest(tool_id)
        profile = installation_profile(manifest)
        if not profile or profile['kind'] == 'manual' or profile['host'] != 'claude' and profile['kind'] in {'skill','mcp'}:
            return {'canInstall':False,'toolId':tool_id,'release':manifest['release'],
                    **installation_fields(manifest),
                    'reason':'이 항목에는 지원되는 자동 설치 선언이 없습니다. download_item으로 받은 뒤 설치 안내를 따르세요.', 'installed':False}
        if scope not in profile['scopes']:
            raise SquareError('이 도구는 선택한 설치 범위를 지원하지 않습니다.')
        suffix = Path(str(manifest.get('filename',''))).suffix.lower()
        kind = profile['kind']
        if kind=='skill' and profile['slug'] in {'synced','anthropic-skills'}:
            raise SquareError('Claude가 예약한 Skill 이름입니다. 등록자에게 다른 설치 이름을 요청하세요.')
        if not manifest.get('downloadUrl'):
            return {'canInstall':False,'reason':'URL·명령형 항목은 다운로드 파일이 없습니다. 상세 설치 안내를 확인하세요.','installed':False,
                    **installation_fields(manifest)}
        if kind == 'skill' and (suffix not in {'.zip','.md'} or suffix == '.zip' and profile['entrypoint'] != 'SKILL.md'):
            return {'canInstall':False,'reason':'Skill 자동 설치는 단일 MD 또는 최상위 SKILL.md를 포함한 ZIP을 지원합니다.','installed':False,
                    **installation_fields(manifest)}
        if kind == 'mcp':
            cmd = profile['command']
            expected = {'.py'} if cmd['executable'] == 'python' else {'.js','.mjs','.cjs'}
            if suffix != '.zip' or not cmd['args'] or cmd['args'][0] != '{entrypoint}' or Path(profile['entrypoint']).suffix.lower() not in expected:
                return {'canInstall':False,'reason':'MCP 자동 연결은 ZIP의 Python/Node 시작 파일을 직접 실행하는 선언만 지원합니다.','installed':False,
                        **installation_fields(manifest)}
            executable = shutil.which(cmd['executable'])
            if not executable:
                return {'canInstall':False,'reason':cmd['executable'] + ' 실행 환경이 없습니다. 먼저 설치 안내를 확인하세요.','installed':False,
                        **installation_fields(manifest)}
        if kind == 'installer' and suffix not in {'.exe','.msi','.ps1'}:
            return {'canInstall':False,'reason':'설치기 자동 실행은 원본 EXE·MSI·PS1에만 지원됩니다.','installed':False,
                    **installation_fields(manifest)}
        destination = no_links(scope_dir / '.claude' / 'skills' / profile['slug']) if kind == 'skill' else no_links(scope_dir / '.pt-ai-square' / 'tools' / profile['slug'])
        config_file = no_links(scope_dir / ('.mcp.json' if scope == 'project' else '.claude.json')) if kind == 'mcp' else None
        install_id = self._identity(tool_id, profile['host'], scope, scope_dir)
        record = self.records().get(install_id)
        check_update_path(record, destination, config_file, kind)
        if destination.exists() and (not record or record.get('target') != str(destination)):
            raise SquareError('같은 설치 위치를 다른 파일이 사용 중입니다. 기존 파일을 덮어쓰지 않습니다.')
        if record and destination.exists() and tree_digest(destination) != record.get('treeHash'):
            raise SquareError('설치 후 로컬 파일이 수정되었습니다. 변경 내용을 보관한 뒤 별도로 업데이트하세요.')
        existing_config = read_json(config_file) if config_file and config_file.exists() else {}
        if config_file and not isinstance(existing_config.get('mcpServers',{}),dict):
            raise SquareError('기존 MCP 설정의 mcpServers 형식을 확인하세요.')
        config_hash = sha256(config_file) if config_file and config_file.exists() else None
        server_name = 'pt-square-' + profile['slug']
        old_entry = existing_config.get('mcpServers',{}).get(server_name)
        if config_file and record and old_entry is None:
            raise SquareError('기존 MCP 연결 설정이 없습니다. 설정을 확인한 뒤 업데이트하세요.')
        if config_file and old_entry is not None and (not record or old_entry != record.get('configEntry')):
            raise SquareError('같은 이름의 MCP 설정이 이미 있습니다. 다른 설정을 덮어쓰지 않습니다.')
        plan = dict(id=uuid.uuid4().hex,origin=self.settings.url,created=time.time(),toolId=tool_id,manifest=manifest,
                    profile=profile,scope=scope,scopeDir=str(scope_dir),scopeIdentity=scope_identity,target=str(destination),installId=install_id,
                    configFile=str(config_file) if config_file else None,configHash=config_hash,serverName=server_name,
                    existingTreeHash=tree_digest(destination) if destination.exists() else None,
                    existingRecordDigest=digest(record) if record else None)
        if kind == 'mcp':
            plan['command'] = [executable] + replace_args(profile['command']['args'],scope_dir,destination,destination/profile['entrypoint'])
        if kind == 'installer':
            plan['arguments'] = replace_args(profile['installerArgs'][scope],scope_dir,destination,destination/('installer'+suffix))
            if profile.get('verification') and no_links(scope_dir/profile['verification']['relativePath']).exists():
                raise SquareError('설치 확인 파일이 이미 존재합니다. 이 설치기로 새 설치 성공을 판정할 수 없습니다.')
        plan['approvalDigest'] = digest(plan)
        check_directory_identity(scope_dir, scope_identity)
        atomic_json(self.settings.state / 'plans' / (plan['id'] + '.json'),plan)
        return dict(canInstall=True,planId=plan['id'],approvalDigest=plan['approvalDigest'],toolId=tool_id,
                    release=manifest['release'],scope=scope,scopeDir=str(scope_dir),destination=str(destination),
                    **installation_fields(manifest),
                    configurationFile=str(config_file) if config_file else None,command=plan.get('command'),arguments=plan.get('arguments'),
                    requiresConfirmation=True,notice=(
                        'ZIP의 스킬 이름을 바탕으로 설치 폴더를 제안했습니다. 사용자에게 위치와 범위를 확인한 뒤 install_item을 호출하세요. '
                        '파일을 받은 뒤 최상위 SKILL.md를 다시 확인하며 설치 명령은 실행하지 않습니다.'
                        if manifest.get('installProfile') is None else
                        '이 경로·범위·실행 인자를 사용자에게 보여주고 확인한 뒤 install_item을 호출하세요. 의존성은 자동 설치하지 않습니다.'),
                    installerScopeNotice='설치기가 선언한 범위를 따르는지는 설치기 구현에 달려 있습니다. 관리자 승격이나 범위를 강제로 바꾸지 않습니다.' if kind=='installer' else None)

    def install(self, plan_id, approval_digest, confirmed=False, *, project_roots=()):
        if not confirmed:
            raise SquareError('준비안의 설치 범위와 변경 내용을 사용자에게 확인받아야 합니다.')
        self._recover_before_write()
        if not isinstance(plan_id,str) or len(plan_id)!=32 or any(c not in '0123456789abcdef' for c in plan_id):
            raise SquareError('설치 준비안 ID를 확인하세요.')
        path = self.settings.state/'plans'/(plan_id+'.json')
        plan = read_json(path)
        stored_digest = plan.pop('approvalDigest',None)
        if digest(plan)!=stored_digest or approval_digest!=stored_digest or plan['origin']!=self.settings.url or time.time()-plan['created']>3600:
            raise SquareError('설치 준비안이 변경되었거나 만료되었습니다. 다시 준비하고 확인하세요.')
        if plan.get('completed'):
            raise SquareError('이미 사용한 설치 준비안입니다.')
        current = self.client.manifest(plan['toolId'])
        if digest(current) != digest(plan['manifest']):
            raise SquareError('버전 또는 설치 정보가 변경되었습니다. 다시 준비하고 확인하세요.')
        profile = validate_profile(plan['profile'])
        if profile != installation_profile(current):
            raise SquareError('설치 정보가 달라졌습니다. 다시 준비하고 확인하세요.')
        roots = [*self.settings.roots, *(no_links(root) for root in project_roots)]
        scope_dir = scoped_path(plan['scopeDir'],roots,existing=True) if plan['scope']=='project' else self.home
        if str(scope_dir)!=plan['scopeDir']:
            raise SquareError('설치 범위가 변경되었습니다.')
        check_directory_identity(scope_dir, plan.get('scopeIdentity'))
        target = no_links(plan['target'])
        expected_target = no_links(scope_dir/'.claude'/'skills'/profile['slug']) if profile['kind']=='skill' else no_links(scope_dir/'.pt-ai-square'/'tools'/profile['slug'])
        if target!=expected_target:
            raise SquareError('설치 위치가 변경되었습니다.')
        records = self.records()
        previous = records.get(plan['installId'])
        if (digest(previous) if previous else None)!=plan['existingRecordDigest']:
            raise SquareError('설치 상태가 변경되었습니다. 다시 준비하세요.')
        if (tree_digest(target) if target.exists() else None)!=plan['existingTreeHash']:
            raise SquareError('설치 대상 파일이 변경되었습니다. 다시 준비하세요.')
        config_file = no_links(plan['configFile']) if plan['configFile'] else None
        check_update_path(previous, target, config_file, profile['kind'])
        if config_file and (sha256(config_file) if config_file.exists() else None)!=plan['configHash']:
            raise SquareError('MCP 설정이 변경되었습니다. 다른 작업을 보존하기 위해 중단했습니다.')
        # An installation on this PC may have been made by a different employee.
        # Bind the record to the server-authenticated user, not the rotating KEY,
        # so a new account gets its own first-download accounting. Legacy records
        # without a binding are treated as an ordinary download; the server's
        # per-user deduplication prevents a second ranking point for existing users.
        identity = self.client.json('/api/integration/me').get('user')
        user_id = identity.get('id') if isinstance(identity, dict) else None
        if not isinstance(user_id, str) or not user_id:
            raise SquareError('연결된 사용자 정보를 확인할 수 없습니다. 다시 연결해 주세요.')
        account_binding = digest([self.settings.url, user_id])
        same_account = bool(previous and previous.get('accountBinding') == account_binding)
        artifact = self.client.download(current,installation_download_directory(self.settings,current),update=same_account)
        if current.get('installProfile') is None:
            check_inferred_skill(artifact, current, profile)
        staging = no_links(self.settings.state/'staging'/plan_id)
        staging.parent.mkdir(parents=True,exist_ok=True)
        if artifact.suffix.lower()=='.zip':
            extract(artifact,staging)
        else:
            staging.mkdir(exist_ok=False)
            shutil.copyfile(artifact,staging/('SKILL.md' if profile['kind']=='skill' else 'installer'+artifact.suffix))
        entry = staging/('SKILL.md' if profile['kind']=='skill' else profile['entrypoint'])
        if profile['kind'] in {'skill','mcp'} and not no_links(entry).is_file():
            shutil.rmtree(staging)
            raise SquareError('선언한 시작 파일이 없습니다. 설치하지 않았습니다.')
        if profile['kind']=='skill':
            text = entry.read_text(encoding='utf-8-sig')
            if not text.strip():
                shutil.rmtree(staging)
                raise SquareError('Skill 지침이 비어 있습니다.')
        # A download/extract may take time; preserve edits made while it was running.
        try:
            check_directory_identity(scope_dir, plan['scopeIdentity'])
        except SquareError:
            shutil.rmtree(staging)
            raise
        if (tree_digest(target) if target.exists() else None)!=plan['existingTreeHash']:
            shutil.rmtree(staging)
            raise SquareError('파일을 받는 동안 설치 대상이 변경되었습니다. 다시 준비하세요.')
        if config_file and (sha256(config_file) if config_file.exists() else None)!=plan['configHash']:
            shutil.rmtree(staging)
            raise SquareError('파일을 받는 동안 MCP 설정이 변경되었습니다. 다시 준비하세요.')
        backup_dir = no_links(self.settings.state/'backups'/plan_id)
        backup_dir.mkdir(parents=True,exist_ok=False)
        original_config = config_file.read_bytes() if config_file and config_file.exists() else None
        entry_data = None
        planned_config = None
        if profile['kind'] == 'mcp':
            planned_config = json.loads(original_config) if original_config is not None else {}
            entry_data = {'command':plan['command'][0],'args':plan['command'][1:]}
            planned_config.setdefault('mcpServers', {})[plan['serverName']] = entry_data
        planned_config_hash = (hashlib.sha256(transactions.json_bytes(planned_config)).hexdigest()
                               if planned_config is not None else None)
        record = dict(origin=self.settings.url,toolId=plan['toolId'],release=current['release'],sha256=current['sha256'],
                      accountBinding=account_binding,
                      host=profile['host'],scope=plan['scope'],scopeDir=str(scope_dir),scopeIdentity=plan['scopeIdentity'],target=str(target),treeHash=tree_digest(staging),
                      configFile=str(config_file) if config_file else None,configEntry=entry_data,configHash=planned_config_hash,
                      serverName=plan['serverName'],status='configured' if profile['kind']=='mcp' else 'installed' if profile['kind']=='skill' else 'ready-to-launch',
                      backup=str(backup_dir),previous=previous,verification=profile.get('verification'),created=time.time())
        journal = transactions.begin(self, transaction_id=plan_id, operation='install', install_id=plan['installId'],
                                     scope=plan['scope'], scope_dir=scope_dir, slug=profile['slug'], target=target,
                                     old_source=backup_dir/'files', new_source=staging, before_record=previous, after_record=record,
                                     config_file=config_file, config_before=original_config, config_after=planned_config)
        committed_record = False
        written_config_hash = None
        try:
            check_directory_identity(scope_dir, plan['scopeIdentity'])
            target.parent.mkdir(parents=True,exist_ok=True)
            no_links(target)
            if target.exists():
                shutil.move(str(target),str(backup_dir/'files'))
            shutil.move(str(staging),str(target))
            result = {'installed':False,'toolId':plan['toolId'],'release':current['release'],'scope':plan['scope'],'destination':str(target),
                      **installation_fields(current)}
            if profile['kind']=='mcp':
                conf = read_json(config_file) if config_file.exists() else {}
                if not isinstance(conf.get('mcpServers',{}),dict):
                    raise SquareError('기존 MCP 설정의 mcpServers 형식을 확인하세요.')
                entry_data = {'command':plan['command'][0],'args':plan['command'][1:]}
                conf.setdefault('mcpServers',{})[plan['serverName']] = entry_data
                if original_config is not None:
                    (backup_dir/'config.before.json').write_bytes(original_config)
                if (sha256(config_file) if config_file.exists() else None) != plan['configHash']:
                    raise SquareError('설치 중 연결 설정이 변경되었습니다. 사용자 설정은 덮어쓰지 않습니다.')
                atomic_json(config_file,conf)
                written_config_hash = sha256(config_file)
                if read_json(config_file).get('mcpServers',{}).get(plan['serverName'])!=entry_data:
                    raise SquareError('MCP 설정 저장을 확인하지 못했습니다.')
                result.update(installed=True,status='configured',connectionVerified=False,
                              notice='파일·연결 설정 저장을 확인했습니다. Claude 재시작 후 MCP 연결 상태를 확인하세요. 런타임 동작 검증은 별도입니다.')
            elif profile['kind']=='skill':
                result.update(installed=True,status='installed',notice='SKILL.md와 보조 파일의 배치를 확인했습니다. AI 호스트가 지침을 다시 읽으면 사용할 수 있습니다.')
            else:
                result.update(status='ready-to-launch',installed=False)
            if tree_digest(target) != record['treeHash'] or written_config_hash != record['configHash']:
                raise SquareError('설치 파일 또는 설정이 기록 전에 변경되었습니다.')
            if profile['kind'] in {'skill', 'mcp'}:
                self._rollback_files(record)
            records[plan['installId']] = record
            atomic_json(self.record_path,records)
            committed_record = True
            transactions.finish(journal)
            if profile['kind']=='installer':
                try:
                    result.update(self._launch_installer(plan,target,artifact.suffix,scope_dir))
                except OSError:
                    record['status']='launch-failed'
                    try:atomic_json(self.record_path,records)
                    except OSError:pass
                    raise SquareError('설치기 실행을 시작하지 못했습니다. 파일과 준비 기록은 보존했습니다. Windows 실행 정책과 설치기를 확인한 뒤 다시 준비하세요.') from None
                record['status']='launched'
                try:
                    atomic_json(self.record_path,records)
                except OSError:
                    result['notice']='설치기는 시작되었지만 로컬 실행 상태 저장을 확인하지 못했습니다. 자동 재실행하지 말고 열린 설치기를 먼저 확인하세요.'
            # Consume only after durable installation record. Reusing requires a fresh plan.
            plan['completed']=True
            plan['approvalDigest']=digest(plan)
            try:
                atomic_json(path,plan)
            except OSError:
                result['planCleanupPending']=True
            result.update(installationId=plan['installId'],rollbackAvailable=profile['kind'] in {'skill','mcp'})
            transactions.finish(journal)
            return result
        except Exception:
            if committed_record:
                # The durable record is the local commit point. Never remove installed
                # files after an unrelated plan-cleanup or installer follow-up failure.
                raise
            # Preserve edits made even during an exception path. The same WAL
            # reconciliation handles partial moves and checks every owned byte.
            transactions.recover(self, prefer_restore=True)
            raise

    def _launch_installer(self,plan,target,suffix,scope_dir):
        if os.name!='nt':
            raise SquareError('EXE·MSI·PS1 설치기 실행은 Windows에서 지원합니다.')
        file = target/('installer'+suffix)
        if suffix=='.exe':
            command=[str(file)]
        elif suffix=='.msi':
            command=[str(Path(os.environ.get('SystemRoot','C:/Windows'))/'System32'/'msiexec.exe'),'/i',str(file)]
        else:
            command=[str(Path(os.environ.get('SystemRoot','C:/Windows'))/'System32'/'WindowsPowerShell'/'v1.0'/'powershell.exe'),'-NoProfile','-File',str(file)]
        command+=plan['arguments']
        allowed_env={'SYSTEMROOT','WINDIR','SYSTEMDRIVE','COMSPEC','PATH','PATHEXT','TEMP','TMP','USERPROFILE','HOMEDRIVE','HOMEPATH',
                     'APPDATA','LOCALAPPDATA','PROGRAMDATA','PROGRAMFILES','PROGRAMFILES(X86)','COMMONPROGRAMFILES','COMMONPROGRAMFILES(X86)',
                     'USERNAME','USERDOMAIN','COMPUTERNAME','PROCESSOR_ARCHITECTURE','NUMBER_OF_PROCESSORS'}
        env={k:v for k,v in os.environ.items() if k.upper() in allowed_env}
        process=subprocess.Popen(command,cwd=str(scope_dir),env=env,shell=False,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        return {'status':'launched','installed':False,'processId':process.pid,
                'notice':'설치기를 시작했습니다. 설치 완료를 보장하지 않습니다. 설치 창을 완료한 뒤 verify_install로 선언한 결과 파일을 확인하세요. 외부 설치기 변경은 자동 복구할 수 없습니다.'}

    def _managed_files(self, record):
        """Check only the recorded tool and its own configuration entry."""
        scope = no_links(record['scopeDir'])
        if record.get('scopeIdentity') is not None:
            check_directory_identity(scope, record['scopeIdentity'])
        target = no_links(record['target'])
        configured = record['status'] == 'configured'
        parent = scope/'.pt-ai-square'/'tools' if configured else scope/'.claude'/'skills'
        if (record.get('origin') != self.settings.url or target.parent != parent
                or record.get('scope') not in {'project', 'user'}
                or record['scope'] == 'user' and scope != self.home):
            raise SquareError('기록된 설치 위치가 현재 연결 또는 사용자 범위와 일치하지 않습니다.')
        if not target.is_dir() or tree_digest(target) != record['treeHash']:
            raise SquareError('설치 후 수정되거나 누락된 파일이 있습니다. 기존 파일을 확인하세요.')
        if not configured:
            return target, None, None
        config_file = scope/('.mcp.json' if record['scope'] == 'project' else '.claude.json')
        if (record.get('configFile') != str(config_file) or not no_links(config_file).is_file()
                or record.get('serverName') != 'pt-square-' + target.name):
            raise SquareError('기존 MCP 연결 설정을 찾을 수 없습니다.')
        original = config_file.read_bytes() if config_file.stat().st_size <= 4 * 1024 * 1024 else None
        try:
            conf = json.loads(original) if original is not None else None
        except (ValueError, RecursionError):
            conf = None
        entries = conf.get('mcpServers') if isinstance(conf, dict) else None
        if (not isinstance(entries, dict) or not isinstance(record.get('configEntry'), dict)
                or entries.get(record['serverName']) != record['configEntry']):
            raise SquareError('이 도구의 MCP 설정이 바뀌었습니다. 기존 설정을 확인하세요.')
        return target, config_file, original

    def _rollback_files(self, record):
        backup = no_links(record['backup'])
        if backup.parent != no_links(self.settings.state/'backups'):
            raise SquareError('설치 백업 경로를 확인하세요.')
        files = no_links(backup/'files')
        previous = record.get('previous')
        if previous and (any(previous.get(k) != record.get(k) for k in ('target', 'configFile', 'serverName', 'status'))
                         or not files.is_dir() or tree_digest(files) != previous.get('treeHash')):
            raise SquareError('이전 버전 백업이 없거나 변경되었습니다. 현재 설치는 그대로 보존했습니다.')
        return files

    def verify(self, installation_id):
        recovery = self.recover()
        records=self.records();record=records.get(installation_id)
        if not record:
            raise SquareError('설치 기록을 찾을 수 없습니다.')
        if any(row.get('toolId') in {None, record['toolId']} for row in recovery['blocked']):
            return {'status':'recovery-required','installed':False,'recovery':recovery,
                    'notice':'중단된 설치의 파일과 보관본을 먼저 확인해 주세요.'}
        if record['status'] in {'installed', 'configured'}:
            try:
                self._managed_files(record)
            except (OSError, SquareError) as error:
                return dict(status='repair-required', installed=False, rollbackAvailable=False, connectionVerified=False,
                            notice=str(error) if isinstance(error, SquareError) else '설치 파일이나 설정을 읽을 수 없습니다.')
            result = dict(status=record['status'], installed=True, rollbackAvailable=True, connectionVerified=False)
            try:
                self._rollback_files(record)
            except (OSError, SquareError):
                result.update(rollbackAvailable=False, notice='설치 파일은 확인했지만 이전 버전 백업을 확인할 수 없습니다.')
            return result
        verification=record.get('verification')
        if record['status'] not in {'launched', 'verified-file'}:
            return {'status':record['status'],'installed':False,'connectionVerified':False}
        if not verification:
            return {'installed':False,'status':'launched','notice':'이 설치기는 자동 확인 경로를 선언하지 않았습니다. 실제 앱 실행 결과를 사용자가 확인해야 합니다.'}
        found=no_links(Path(record['scopeDir'])/verification['relativePath']).is_file()
        if found and record['status'] != 'verified-file':
            record['status']='verified-file';atomic_json(self.record_path,records)
        return {'installed':found,'status':'verified-file' if found else 'launched','notice':'선언한 결과 파일의 존재 여부를 확인했습니다. 실제 기능 동작·보안 검증과는 다릅니다.'}

    def rollback(self, installation_id, confirmed=False):
        if not confirmed:
            raise SquareError('설치 복구 범위를 확인한 뒤 실행하세요.')
        self._recover_before_write()
        records=self.records();record=records.get(installation_id)
        if not record or record['status'] not in {'installed','configured'}:
            raise SquareError('이 설치는 파일·설정 자동 복구 대상이 아닙니다.')
        target, config_file, original_config = self._managed_files(record)
        previous_files = self._rollback_files(record)
        previous=record.get('previous')
        transaction_id=uuid.uuid4().hex
        displaced=no_links(target.with_name('.pt-square-rollback-'+transaction_id))
        planned_config = json.loads(original_config) if original_config is not None else None
        if config_file:
            if previous and previous.get('configEntry'):
                planned_config['mcpServers'][record['serverName']] = previous['configEntry']
            else:
                planned_config['mcpServers'].pop(record['serverName'],None)
        journal=transactions.begin(self,transaction_id=transaction_id,operation='rollback',install_id=installation_id,
                                   scope=record['scope'],scope_dir=no_links(record['scopeDir']),slug=target.name,target=target,
                                   old_source=displaced,new_source=previous_files,before_record=record,after_record=previous,
                                   config_file=config_file,config_before=original_config,config_after=planned_config)
        written_hash=None
        # Keep the current installation intact under a temporary sibling name until
        # the previous files, config and state are all safely restored.
        target.rename(displaced)
        try:
            if previous:
                shutil.move(str(previous_files),str(target))
                records[installation_id]=previous
            else:
                records.pop(installation_id,None)
            if config_file:
                if sha256(config_file) != hashlib.sha256(original_config).hexdigest():
                    raise SquareError('복구 중 연결 설정이 변경되었습니다. 사용자 설정은 덮어쓰지 않습니다.')
                atomic_json(config_file,planned_config)
                written_hash=hashlib.sha256(transactions.json_bytes(planned_config)).hexdigest()
            expected_tree = previous.get('treeHash') if previous else None
            if (tree_digest(target) if target.exists() else None) != expected_tree:
                raise SquareError('복구 중 설치 파일이 변경되었습니다. 현재 파일을 보존했습니다.')
            if config_file and sha256(config_file) != written_hash:
                raise SquareError('복구 중 연결 설정이 변경되었습니다. 현재 설정을 보존했습니다.')
            atomic_json(self.record_path,records)
        except Exception:
            transactions.recover(self, prefer_restore=True)
            raise
        cleanup_pending=False
        try:
            if tree_digest(displaced) == record['treeHash']:
                shutil.rmtree(displaced)
            else:
                cleanup_pending=True
        except OSError:cleanup_pending=True
        transactions.finish(journal)
        return {'restored':True,'toolId':record['toolId'],'release':previous.get('release') if previous else None,
                'cleanupPending':cleanup_pending,'notice':'이 MCP가 관리한 파일·해당 MCP 설정 항목만 복구했습니다. 외부 설치기 변경은 대상이 아닙니다.'}
