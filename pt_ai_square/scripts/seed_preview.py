"""Create or repair labeled examples only in the dedicated local preview database."""
import argparse
import io
import json
import shutil
import uuid
import zipfile
from pathlib import Path

from bson import json_util

from .. import create_app
from ..backend.storage import db


BASE = Path(__file__).resolve().parents[1]
EXAMPLE_DESCRIPTION = '화면 확인용 자료입니다. 실제 업무 기능을 포함하지 않습니다.'
EXAMPLES = [
    ('주간 보고서 작성', 'Skill', '제조팀', '주간 보고,실적 정리', 'example-weekly-report'),
    ('문서 검색 연결', 'MCP/Tool', '기술팀', '문서 검색,매뉴얼', 'example-document-search'),
    ('장비 점검 요약', 'Skill', '장비팀', '장비 점검,이력 정리', 'example-equipment-check'),
    ('회의록 정리', 'Skill', '공통', '회의록,할 일', 'example-meeting-notes'),
    ('품질 데이터 정리', 'MCP/Tool', '제조팀', '품질 분석,수율 검토', 'example-quality-data'),
    ('업무 실행 하네스', '플러그인/하네스', '기술팀', '업무 자동화,테스트', 'example-task-harness'),
    ('코드 검토 플러그인', '플러그인/하네스', '기술팀', '코드 검토,개발', 'example-code-review'),
    ('Excel 활용 안내', 'Skill', '공통', 'Excel,보고서', 'example-excel-guide'),
    ('설비 매뉴얼 안내', 'MCP/Tool', '장비팀', '설비,매뉴얼', 'example-equipment-manual'),
]
TYPE_ALIASES = {'MCP': 'MCP/Tool', 'Tool': 'MCP/Tool', '플러그인': '플러그인/하네스', '하네스': '플러그인/하네스'}


def example_files(title, kind, name):
    files = {'README.md': f'# {title}\n{EXAMPLE_DESCRIPTION}\n설치되는 이름: {name}\n'}
    if kind == 'Skill':
        files['SKILL.md'] = (
            f'---\nname: {name}\ndescription: 플랫폼에서 이름 표시를 확인하는 예제입니다.\n---\n'
            f'# {title}\n{EXAMPLE_DESCRIPTION}\n이 예제의 업무 실행을 요청받으면 화면 확인용 예제임을 안내하세요.\n'
        )
    elif kind == 'MCP/Tool':
        files['.mcp.json'] = json.dumps({'mcpServers': {name: {
            'command': 'python', 'args': ['example_server.py']}}}, ensure_ascii=False, indent=2) + '\n'
        files['example_server.py'] = 'raise SystemExit("This package is a platform UI example only.")\n'
    else:
        files['.claude-plugin/plugin.json'] = json.dumps({
            'name': name, 'version': '1.0.0', 'description': EXAMPLE_DESCRIPTION},
            ensure_ascii=False, indent=2) + '\n'
    return files


def example_zip(row):
    title, kind, _, _, name = row
    content = io.BytesIO()
    with zipfile.ZipFile(content, 'w', zipfile.ZIP_DEFLATED) as archive:
        for relative, text in example_files(title, kind, name).items():
            info = zipfile.ZipInfo(relative, (2026, 11, 8, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(info, text.encode('utf-8'))
    content.seek(0)
    return content


def legacy_example(version, title):
    """Only the original README-only seed payload qualifies for local repair."""
    path = BASE / '.preview/artifacts' / (version.get('path') or '')
    if not path.is_file() or version.get('name') != 'preview.zip':
        return False
    with zipfile.ZipFile(path) as archive:
        expected = f'# [예제] {title}\n화면 확인용 예제이며 실제 업무 기능은 포함하지 않습니다.\n'
        return archive.namelist() == ['README.md'] and archive.read('README.md').decode('utf-8') == expected


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repair-existing', action='store_true', help='기존 로컬 예제를 새 배포 버전으로 보완')
    args = parser.parse_args(argv)
    app = create_app({'AUTH_MODE': 'mock', 'MOCK_ADMIN': True,
                      'MOCK_USER': '1000001', 'MONGODB_URI': 'mongodb://127.0.0.1:27018/',
                      'MONGODB_DATABASE': 'pt_ai_square_preview', 'DATA_DIR': str(BASE / '.preview'),
                      'SESSION_COOKIE_SECURE': False})
    assert app.config['MONGODB_URI'] == 'mongodb://127.0.0.1:27018/'
    assert app.config['MONGODB_DATABASE'] == 'pt_ai_square_preview'
    assert Path(app.config['DATA_DIR']).resolve() == (BASE / '.preview').resolve()
    client = app.test_client()
    bootstrap = client.get('/api/bootstrap')
    assert bootstrap.status_code == 200, bootstrap.status_code
    headers = {'X-CSRF-Token': bootstrap.json['csrf']}
    by_name = {item['name']: item for item in bootstrap.json['items']}
    backup = BASE.parent / 'outputs' / ('preview-name-repair-' + uuid.uuid4().hex[:10])
    report = []
    rows = [('[예제] ' + row[0], *row[1:]) for row in EXAMPLES]
    if args.repair_existing:
        rows.append(('화면 검증용 연결 도구', 'Skill', '공통', '', 'preview-connection-check'))
    for row in rows:
        title, kind, organization, tags, name = row
        existing = by_name.get(title)
        if title == '화면 검증용 연결 도구' and not existing:
            continue
        metadata = dict(name=title, desc=EXAMPLE_DESCRIPTION, owner='개발 사용자',
                        org=organization, platform='Claude', type=kind, category='공통 업무',
                        visibility='전체 공개', guide='ZIP의 README.md에서 예제 이름과 형식을 확인하세요. 화면 확인용 예제입니다.',
                        workTags=tags, approval=False, audience=[], mode='file')
        endpoint = '/api/tools'
        before = None
        if existing:
            if not args.repair_existing:
                continue
            with app.app_context():
                stored = db().tools.find_one({'_id': existing['id']})
            if (not stored or stored['owner'] != '1000001' or stored.get('deleted') or stored.get('purge')
                    or TYPE_ALIASES.get(stored['data']['type'], stored['data']['type']) != kind):
                raise RuntimeError(f'예제 {existing["id"]}의 등록자나 유형을 확인해 주세요.')
            version = next(item for item in stored['versions'] if item['n'] == stored['active'])
            if title == '화면 검증용 연결 도구':
                if version.get('path'):
                    continue
                if (stored['data'].get('desc') != '실제 등록 흐름을 확인하는 로컬 시험 자료입니다.'
                        or version.get('url') != 'https://example.com'):
                    raise RuntimeError('화면 검증용 연결 도구의 예제 원본을 확인해 주세요.')
            elif not legacy_example(version, title.removeprefix('[예제] ')):
                continue
            backup.mkdir(parents=True, exist_ok=True)
            (backup / f'tool-{stored["_id"]}.json').write_text(json_util.dumps(stored, ensure_ascii=False, indent=2), encoding='utf-8')
            if version.get('path'):
                shutil.copyfile(BASE / '.preview/artifacts' / version['path'], backup / f'tool-{stored["_id"]}-v{version["n"]}.zip')
            # Retain all user-facing metadata and access choices from the existing example.
            metadata = {**stored['data'], **(version.get('data') or {}), 'mode': 'file',
                        'type': kind, 'expectedRevision': stored['revision']}
            metadata['changes'] = '예제 파일에 실제 설치 이름 선언을 추가했습니다.'
            if title == '화면 검증용 연결 도구':
                metadata['guide'] = 'ZIP의 README.md에서 예제 이름과 형식을 확인하세요. 화면 확인용 예제입니다.'
            endpoint = f'/api/tools/{stored["_id"]}/versions'
            before = {'active': stored['active'], 'revision': stored['revision'], 'versions': len(stored['versions'])}
        response = client.post(endpoint, data={'metadata': json.dumps(metadata, ensure_ascii=False),
                                              'artifact': (example_zip(row), name + '.zip')}, headers=headers)
        assert response.status_code == 201, (title, response.status_code, response.json)
        report.append({'id': response.json['id'], 'title': title, 'declaredName': name,
                       'before': before, 'newVersion': response.json['version']})
    if report:
        backup.mkdir(parents=True, exist_ok=True)
        (backup / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps({'changed': len(report), 'backup': str(backup) if report else None, 'items': report}, ensure_ascii=False))


if __name__ == '__main__':
    main()
