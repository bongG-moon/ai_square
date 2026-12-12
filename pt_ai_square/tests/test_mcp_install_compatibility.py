"""Existing releases and local receipts stay valid without rewriting stored data."""
import copy
import hashlib
import json
from pathlib import Path

import pytest

from .test_local_mcp import FakeClient, Installer, SquareError, atomic_json, profile, read_json, settings, zipped


SKILL = "---\nname: 'memo-summary'\n---\n# Notes\n"
PACKAGE = dict(schemaVersion=1, packageId='team.notes', type='Skill', platform='Claude',
               name='Notes', desc='Summarize notes.', entryPoint='SKILL.md', guideFile='guide.md')


def unsigned_client(files, **manifest):
    client = FakeClient(zipped(files), '.zip')
    client.value.update(installProfile=None, installedSkillName='memo-summary')
    client.value.update(manifest)
    return client


def install(installer):
    prepared = installer.prepare(1, 'user')
    assert prepared['canInstall'] and prepared['requiresConfirmation']
    return installer.install(prepared['planId'], prepared['approvalDigest'], True)


@pytest.mark.parametrize('packaged', [False, True])
def test_web_skills_without_install_profile_preserve_manifest_and_require_confirmation(settings, packaged):
    # Existing package manifests have no top-level type/platform. Legacy plain
    # ZIPs on updated servers have them and can omit ai-square.json entirely.
    source = {'SKILL.md': SKILL, 'scripts/never.py': 'raise RuntimeError()'}
    if packaged:
        source.update({'ai-square.json': json.dumps(PACKAGE), 'guide.md': 'Guide'})
        client = unsigned_client(source, package=PACKAGE)
    else:
        client = unsigned_client(source, type='Skill', platform='Claude',
                                 installationIdentity=dict(kind='skill', name='memo-summary', label='스킬명', release=1))
    installer = Installer(settings, client)
    original = copy.deepcopy(client.value)
    plan = installer.prepare(1, 'project', str(settings.roots[0]))
    assert plan['canInstall'] and plan['requiresConfirmation'] and not client.downloads
    assert read_json(settings.state/'plans'/(plan['planId']+'.json'))['manifest'] == original
    target = settings.roots[0]/'.claude'/'skills'/'memo-summary'
    with pytest.raises(SquareError):
        installer.install(plan['planId'], plan['approvalDigest'])
    assert not client.downloads and not target.exists()
    result = installer.install(plan['planId'], plan['approvalDigest'], True)
    assert client.value == original and client.downloads == [False]
    assert (target/'SKILL.md').read_bytes() == SKILL.encode()
    assert installer.verify(result['installationId'])['installed']
    installer.rollback(result['installationId'], True)
    assert not target.exists()


@pytest.mark.parametrize('changes', [
    {'platform': 'ChatGPT'}, {'type': 'MCP/Tool'}, {'package': dict(PACKAGE, entryPoint='nested/SKILL.md')},
    {'packageWarning': 'invalid'}, {'installationIdentity': None}, {'installedSkillName': 'synced'},
    {'installedSkillName': 'con'}, {'installedSkillName': ''}, {'installProfile': profile('manual')},
    {'filename': 'skill.md'}, {'filename': 'skill.exe'}, {'downloadUrl': None},
])
def test_fallback_never_overrides_manual_profile_or_unknown_unsafe_metadata(settings, changes):
    client = unsigned_client({'SKILL.md': SKILL}, type='Skill', platform='Claude')
    client.value.update(changes)
    assert not Installer(settings, client).prepare(1, 'user')['canInstall']
    assert not client.downloads


@pytest.mark.parametrize('files', [
    {'SKILL.md': SKILL.replace('memo-summary', 'different')},
    {'SKILL.md': SKILL.replace('---\n#', 'name: memo-summary\n---\n#')},
    {'SKILL.md': '---\nname: memo-summary\n---\n'},
    {'nested/SKILL.md': SKILL}, {'skill.md': SKILL},
    {'SKILL.md': SKILL, 'ai-square.json': json.dumps(dict(PACKAGE, type='MCP/Tool')), 'guide.md': 'text'},
    {'SKILL.md': SKILL, 'ai-square.json': 'bad JSON'},
])
def test_inferred_profile_checks_downloaded_content_before_mutation(settings, files):
    installer = Installer(settings, unsigned_client(files, type='Skill', platform='Claude'))
    with pytest.raises(SquareError):
        install(installer)
    assert not installer.records() and not (Path.home()/'.claude').exists()


@pytest.mark.parametrize('kind', ['skill', 'mcp'])
def test_renamed_installation_or_missing_original_never_overwrites_previous_receipt(settings, kind):
    entry = 'SKILL.md' if kind == 'skill' else 'server.py'
    client = FakeClient(zipped({entry: '# one'}), '.zip', profile(kind))
    installer = Installer(settings, client)
    first = install(installer)
    record = installer.record_path.read_bytes()
    path = Path(first['destination'])
    client.value['release'] = 2
    client.value['installProfile']['slug'] += '-new'
    with pytest.raises(SquareError, match='설치 위치'):
        installer.prepare(1, 'user')
    assert installer.record_path.read_bytes() == record and client.downloads == [False]
    assert not path.with_name('memo-summary-new').exists()
    if kind == 'mcp':
        assert list(read_json(Path.home()/'.claude.json')['mcpServers']) == ['pt-square-memo-summary']
    assert installer.verify(first['installationId'])['installed']
    client.value['installProfile']['slug'] = 'memo-summary'
    path.rename(path.with_name('user-backup'))
    with pytest.raises(SquareError, match='폴더'):
        installer.prepare(1, 'user')
    assert installer.record_path.read_bytes() == record and client.downloads == [False]


@pytest.mark.parametrize('kind', ['skill', 'mcp'])
def test_verify_rechecks_legacy_files_and_rollback_backup_without_network(settings, kind):
    entry = 'SKILL.md' if kind == 'skill' else 'server.py'
    client = FakeClient(zipped({entry: '# one'}), '.zip', profile(kind))
    installer = Installer(settings, client)
    first = install(installer)
    key = first['installationId']
    receipts = installer.records()
    for field in ('scopeIdentity', 'accountBinding'):
        receipts[key].pop(field)
    atomic_json(installer.record_path, receipts)
    assert installer.verify(key)['installed'] and installer.records() == receipts
    client.raw = zipped({entry: '# two'})
    client.value.update(release=2, sha256=hashlib.sha256(client.raw).hexdigest(), bytes=len(client.raw))
    second = install(installer)
    assert second['rollbackAvailable'] and second['installationId'] == key
    client.manifest = lambda *_: pytest.fail('No network when verifying')
    saved = installer.record_path.read_bytes()
    assert installer.verify(key)['rollbackAvailable']
    backup = Path(installer.records()[key]['backup'])/'files'/entry
    backup.rename(backup.with_suffix('.moved'))
    checked = installer.verify(key)
    assert checked['installed'] and not checked['rollbackAvailable']
    current = Path(first['destination'])/entry
    current.rename(current.with_suffix('.moved'))
    checked = installer.verify(key)
    assert not checked['installed'] and not checked['connectionVerified'] and not checked['rollbackAvailable']
    assert installer.record_path.read_bytes() == saved


def test_verify_only_checks_owned_mcp_configuration(settings):
    installer = Installer(settings, FakeClient(zipped({'server.py': '# one'}), '.zip', profile('mcp')))
    key = install(installer)['installationId']
    config = Path.home()/'.claude.json'
    original = read_json(config)
    original['mcpServers']['other'] = {'command': 'keep'}
    atomic_json(config, original)
    assert installer.verify(key)['installed']
    original['mcpServers'].pop('pt-square-memo-summary')
    atomic_json(config, original)
    assert not installer.verify(key)['installed']
    with pytest.raises(SquareError, match='설정'):
        installer.prepare(1, 'user')
    with pytest.raises(SquareError, match='설정'):
        installer.rollback(key, True)
    assert read_json(config) == original
