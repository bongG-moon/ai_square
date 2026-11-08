"""Show the active Skill file's name without guessing or accessing restricted files."""
import io
import json
import zipfile

import pytest

from pt_ai_square.backend import skill_metadata
from .conftest import ready


def document(name):
    return f'\ufeff---\r\nname: "{name}"\r\ndescription: A tool\r\n---\r\nInstructions'.encode()


def zip_file(*members):
    data = io.BytesIO()
    with zipfile.ZipFile(data, 'w') as archive:
        for name, content in members:
            archive.writestr(name, content)
    data.seek(0)
    return data


def upload(client, headers, content, filename, *, tid=None, revision=None, **overrides):
    metadata = dict(name='회의록 정리', desc='회의에서 할 일을 추립니다.', owner='담당자',
                    org='공통', category='공통 업무', platform='Claude', type='Skill',
                    guide='설치한 뒤 실행하세요.', mode='file', **overrides)
    if revision is not None:
        metadata['expectedRevision'] = revision
    endpoint = f'/api/tools/{tid}/versions' if tid else '/api/tools'
    result = client.post(endpoint, data={'metadata': json.dumps(metadata), 'artifact': (content, filename)}, headers=headers)
    assert result.status_code == 201, result.json
    return result.json['id']


def test_actual_frontmatter_and_active_version_are_authoritative(app):
    client, headers = ready(app)
    profile = dict(schemaVersion=1, kind='skill', host='claude', slug='different-folder-name',
                   scopes=['user'], entrypoint='SKILL.md')
    data = zip_file(('SKILL.md', document('actual-name')), ('references/SKILL.md', document('example-name')))
    tid = upload(client, headers, data, '새 도구.zip', installProfile=profile)
    url = f'/api/tools/{tid}'
    assert client.get(url).json['installedSkillName'] == 'actual-name'
    upload(client, headers, io.BytesIO(document('new-name')), '파일명.md', tid=tid, revision=1)
    assert client.get(url).json['installedSkillName'] == 'new-name'
    assert client.post(url + '/rollback', headers=headers, json={'expectedRevision': 2, 'version': 1}).status_code == 200
    assert client.get(url).json['installedSkillName'] == 'actual-name'


def test_restricted_tool_and_catalog_list_do_not_open_or_disclose_skill_file(app, monkeypatch):
    owner, headers = ready(app)
    member, _ = ready(app, 'member')
    tid = upload(owner, headers, io.BytesIO(document('private-skill-name')), 'file.md', approval=True)
    with monkeypatch.context() as guarded:
        guarded.setattr(skill_metadata, 'artifact_path', lambda *_: pytest.fail('Unexpected file read'))
        assert member.get(f'/api/tools/{tid}').status_code == 403
        for route in ['/api/catalog', '/api/bootstrap']:
            assert 'private-skill-name' not in json.dumps(member.get(route).json)
        assert owner.get('/api/bootstrap').status_code == 200
    assert owner.get(f'/api/tools/{tid}').json['installedSkillName'] == 'private-skill-name'


def test_only_declared_skill_entry_is_read_from_nested_package():
    data = zip_file(('example/SKILL.md', document('example')), ('original/SKILL.md', document('packaged-name')))
    with zipfile.ZipFile(data) as archive:
        assert skill_metadata.archive_skill_name(archive, {}) == ''
        assert skill_metadata.archive_skill_name(archive, {'package': {'entryPoint': 'original/SKILL.md'}}) == 'packaged-name'


@pytest.mark.parametrize('content', [b'ordinary Markdown', b'---\nname: first\nname: second\n---',
                                     b'---\nname: <script>\n---', b'x' * (skill_metadata.MAX_SKILL_BYTES + 1)],
                         ids=['no-header', 'duplicate-name', 'invalid-name', 'oversized'])
def test_bounded_unambiguous_name_only(content):
    assert skill_metadata.declared_name(io.BytesIO(content)) == ''
