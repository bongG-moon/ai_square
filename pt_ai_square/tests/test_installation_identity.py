"""Installation identifiers are accurate, versioned, bounded and access scoped."""
import copy
import hashlib
import io
import json
from pathlib import Path
import uuid
import zipfile

from flask import Flask
import pytest

from pt_ai_square.backend import installation_identity as identities
from pt_ai_square.backend.storage import db
from .conftest import ready


def archive_bytes(files):
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, 'w') as archive:
        for name, content in files.items():
            archive.writestr(name, content)
    return stream.getvalue()


def skill(name):
    return f'---\nname: {name}\ndescription: 설명\n---\n# 안내\n'


@pytest.fixture
def file_app(tmp_path):
    app = Flask(__name__)
    app.config['DATA_DIR'] = str(tmp_path)
    (tmp_path / 'artifacts').mkdir()
    identities.artifact_name.cache_clear()
    yield app
    identities.artifact_name.cache_clear()


def stored_tool(app, kind, files, *, profile=None, filename='artifact.zip'):
    blob = archive_bytes(files)
    path = Path(app.config['DATA_DIR']) / 'artifacts' / filename
    path.write_bytes(blob)
    return {'_id': 1, 'active': 1, 'data': {'type': kind}, 'versions': [
        {'n': 1, 'path': path.name, 'name': filename, 'sha': hashlib.sha256(blob).hexdigest(),
         'data': {'installProfile': profile}}]}


@pytest.mark.parametrize('kind,files,expected_kind,expected_name', [
    ('Skill', {'SKILL.md': skill('meeting-notes')}, 'skill', 'meeting-notes'),
    ('MCP/Tool', {'.mcp.json': '{"mcpServers":{"manual-search":{"url":"http://intranet.example/mcp"}}}'}, 'mcp', 'manual-search'),
    ('플러그인/하네스', {'.claude-plugin/plugin.json': '{"name":"report-helper"}'}, 'plugin', 'report-helper'),
    ('플러그인/하네스', {'extension.json': '{"id":"pt-ai-square.store","name":"Readable title"}'}, 'plugin', 'pt-ai-square.store'),
])
def test_declared_identifier_is_read_for_supported_types(file_app, kind, files, expected_kind, expected_name):
    tool = stored_tool(file_app, kind, files)
    with file_app.app_context():
        identity = identities.active_identity(tool, readable=True)
    assert identity == {'kind': expected_kind, 'label': identities.LABELS[expected_kind],
                        'name': expected_name, 'release': 1}


def test_mcp_auto_install_reports_the_actual_generated_server_key(file_app, monkeypatch):
    profile = {'kind': 'mcp', 'host': 'claude', 'slug': 'actual-server', 'entrypoint': 'server.py'}
    tool = stored_tool(file_app, 'MCP/Tool', {'server.py': '# not executed'}, profile=profile)
    monkeypatch.setattr(identities, 'artifact_path', lambda *_: pytest.fail('No file read needed for validated install profile'))
    with file_app.app_context():
        assert identities.active_identity(tool, readable=True)['name'] == 'pt-square-actual-server'


def test_other_mcp_host_uses_explicit_configuration_instead_of_generated_slug(file_app):
    profile = {'kind': 'mcp', 'host': 'other', 'slug': 'not-the-server-name', 'entrypoint': 'server.py'}
    tool = stored_tool(file_app, 'MCP/Tool', {'.mcp.json': '{"mcpServers":{"declared-server":{}}}'}, profile=profile)
    with file_app.app_context():
        assert identities.active_identity(tool, readable=True)['name'] == 'declared-server'


def test_historical_response_uses_that_releases_type_instead_of_current_type(file_app):
    from pt_ai_square.backend.mongo_api import release_installation_fields
    tool=stored_tool(file_app,'Skill',{'SKILL.md':skill('original-skill')})
    release=tool['versions'][0]
    release['data']['type']='Skill'
    tool.update(active=2,data={'type':'플러그인/하네스'})
    with file_app.app_context():
        fields=release_installation_fields(tool,release)
        assert fields['installationIdentity']=={'kind':'skill','label':'스킬명','name':'original-skill','release':1}
        assert fields['installedSkillName']=='original-skill'


def test_persisted_identity_still_requires_matching_kind_and_valid_shape(file_app):
    tool = stored_tool(file_app, 'Skill', {'SKILL.md': skill('real-skill')})
    release = tool['versions'][0]
    release['installationIdentitySchema'] = identities.SCHEMA_VERSION
    with file_app.app_context():
        for saved in ['invalid', {'kind': 'plugin', 'name': 'not-a-skill'}, {'kind': 'skill', 'name': '<script>'}]:
            release['installationIdentity'] = saved
            assert identities.active_identity(tool, readable=True) is None


def test_missing_or_ambiguous_names_do_not_fall_back_to_titles_package_ids_or_filenames(file_app):
    cases = [
        ('Skill', {'SKILL.md': '# No name'}),
        ('MCP/Tool', {'.mcp.json': '{"mcpServers":{"first":{},"second":{}}}'}),
        ('MCP/Tool', {'package.json': '{"name":"npm-package-name"}'}),
        ('플러그인/하네스', {'README.md': '# Plugin title'}),
        ('플러그인/하네스', {'.claude-plugin/plugin.json': '{"name":"first","name":"second"}'}),
    ]
    with file_app.app_context():
        for index, (kind, files) in enumerate(cases):
            tool = stored_tool(file_app, kind, files, filename=f'example-{index}.zip')
            tool['data'].update(name='Display title', packageId='initial.package-id')
            assert identities.active_identity(tool, readable=True) is None


def test_cache_is_per_original_artifact_and_reuses_rollback_names(file_app, monkeypatch):
    tool = stored_tool(file_app, 'Skill', {'SKILL.md': skill('first-name')})
    other = stored_tool(file_app, 'Skill', {'SKILL.md': skill('new-name')}, filename='second.zip')
    second = copy.deepcopy(other['versions'][0])
    second['n'] = 2
    tool['versions'].append(second)
    original = identities.artifact_path
    reads = []
    def path(name):
        reads.append(name)
        return original(name)
    monkeypatch.setattr(identities, 'artifact_path', path)
    with file_app.app_context():
        for _ in range(20):
            assert identities.active_identity(tool, readable=True)['name'] == 'first-name'
        assert len(reads) == 1
        tool['active'] = 2
        assert identities.active_identity(tool, readable=True)['name'] == 'new-name'
        tool['active'] = 1
        assert identities.active_identity(tool, readable=True)['name'] == 'first-name'
    assert len(reads) == 2


@pytest.mark.parametrize('changes', [
    {'deleted': True}, {'purge': {}}, {'active': 99},
    {'versions': [{'n': 1, 'withdrawn': True}]}, {'versions': [{'n': 1, 'deleted': True}]},
])
def test_inactive_or_removed_release_never_reads_identity(file_app, monkeypatch, changes):
    tool = stored_tool(file_app, 'Skill', {'SKILL.md': skill('private-name')})
    tool.update(changes)
    monkeypatch.setattr(identities, 'artifact_path', lambda *_: pytest.fail('Inactive release file read'))
    with file_app.app_context():
        assert identities.active_identity(tool, readable=True) is None


def publish(client, csrf, kind, files, *, approval=False, tid=None, revision=None):
    metadata = dict(name='쉬운 도구 제목', desc='업무에 필요한 설명입니다.', owner='담당자',
                    org='공통', category='공통 업무', platform='Claude', type=kind,
                    guide='설치 안내', mode='file', approval=approval,
                    installationIdentity={'kind': 'skill', 'name': 'forged-name'})
    if revision is not None:
        metadata['expectedRevision'] = revision
    endpoint = f'/api/tools/{tid}/versions' if tid else '/api/tools'
    response = client.post(endpoint, headers=csrf, data={
        'metadata': json.dumps(metadata), 'artifact': (io.BytesIO(archive_bytes(files)), '배포 자료.zip')})
    assert response.status_code == 201, response.json
    return response.json['id']


def test_api_persists_names_and_shares_the_contract_across_lists_detail_and_new_releases(app, monkeypatch):
    owner, csrf = ready(app)
    tid = publish(owner, csrf, 'Skill', {'SKILL.md': skill('declared-name')})
    with app.app_context():
        release = db().tools.find_one({'_id': tid})['versions'][0]
        assert release['installationIdentity']['name'] == 'declared-name'
        assert release['installationIdentitySchema'] == identities.SCHEMA_VERSION
    with monkeypatch.context() as guarded:
        guarded.setattr(identities, 'artifact_path', lambda *_: pytest.fail('Persisted identity must not read artifact'))
        for route in ['/api/bootstrap', '/api/catalog']:
            item = owner.get(route).json['items'][0]
            assert item['active'] == 1 and item['installedSkillName'] == 'declared-name'
            assert item['installationIdentity']['release'] == 1
        assert owner.get(f'/api/tools/{tid}').json['installationIdentity']['name'] == 'declared-name'
    publish(owner, csrf, 'Skill', {'SKILL.md': skill('second-name')}, tid=tid, revision=1)
    assert owner.get('/api/catalog').json['items'][0]['installationIdentity']['name'] == 'second-name'
    assert owner.post(f'/api/tools/{tid}/rollback', headers=csrf,
                      json={'version': 1, 'expectedRevision': 2}).status_code == 200
    assert owner.get('/api/bootstrap').json['items'][0]['installationIdentity']['name'] == 'declared-name'


def test_command_search_requires_readable_current_skill_before_counts_and_facets(app, monkeypatch):
    owner, csrf = ready(app)
    member, _ = ready(app, 'member')
    tid = publish(owner, csrf, 'Skill', {'SKILL.md': skill('declared-name')}, approval=True)

    def lookup(client, name):
        result = client.get('/api/catalog', query_string={'q': '/' + name, 'facets': 'organizations'})
        assert result.status_code == 200
        data = result.json
        assert data['total'] == data['facets']['total'] == data['evaluatedCount'] == len(data['items'])
        return [item['id'] for item in data['items']]

    with monkeypatch.context() as guarded:
        guarded.setattr(identities, 'artifact_path', lambda *_: pytest.fail('No archive scan for commands'))
        assert lookup(owner, 'declared-name') == [tid]
        assert lookup(member, 'declared-name') == []
        assert lookup(owner, 'declared') == [tid]
        assert lookup(member, 'declared') == []
        assert lookup(owner, 'forged-name') == []
    publish(owner, csrf, 'Skill', {'SKILL.md': skill('new-name')}, tid=tid, revision=1, approval=True)
    assert lookup(owner, 'declared-name') == []
    assert lookup(owner, 'declared') == []
    assert lookup(owner, 'new-name') == [tid]
    assert lookup(owner, 'new') == [tid]
    assert lookup(member, 'new') == []
    assert lookup(member, 'new-name') == []


def test_restricted_identity_is_redacted_even_when_other_viewer_warmed_cache(app, monkeypatch):
    owner, csrf = ready(app)
    member, _ = ready(app, 'member')
    tid = publish(owner, csrf, 'MCP/Tool', {'.mcp.json': '{"mcpServers":{"private-server":{}}}'}, approval=True)
    assert owner.get(f'/api/tools/{tid}').json['installationIdentity']['name'] == 'private-server'
    with monkeypatch.context() as guarded:
        guarded.setattr(identities, 'artifact_path', lambda *_: pytest.fail('Restricted artifact read'))
        assert member.get(f'/api/tools/{tid}').status_code == 403
        for route in ['/api/bootstrap', '/api/catalog']:
            result = member.get(route).json
            assert result['items'][0]['installationIdentity'] is None
            assert result['items'][0]['installedSkillName'] == ''
            assert 'private-server' not in json.dumps(result)


def test_active_type_edits_keep_responses_consistent_and_preserve_old_release_names(app):
    owner, csrf = ready(app)
    request_id = str(uuid.uuid4())
    original = skill('original-skill').encode('utf-8')
    metadata = dict(name='표시 제목', desc='업무 설명입니다.', owner='담당자', org='공통',
                    category='공통 업무', platform='Claude', type='Skill', guide='설치 안내',
                    mode='file', clientRequestId=request_id)
    created = owner.post('/api/tools', headers=csrf, data={
        'metadata': json.dumps(metadata), 'artifact': (io.BytesIO(original), 'source.md')})
    assert created.status_code == 201, created.json
    tid = created.json['id']
    original_identity = {'kind': 'skill', 'label': '스킬명', 'name': 'original-skill', 'release': 1}
    assert created.json['installationIdentity'] == original_identity
    edited = owner.patch(f'/api/tools/{tid}', headers=csrf,
                         json={'expectedRevision': 1, 'type': 'MCP/Tool'})
    assert edited.status_code == 200, edited.json
    current = [owner.get(f'/api/tools/{tid}').json, owner.get(f'/api/tools/{tid}/manifest').json,
               owner.get('/api/bootstrap').json['items'][0], owner.get('/api/catalog').json['items'][0]]
    for result in current:
        assert result['installationIdentity'] is None and result['installedSkillName'] == ''
    assert len(current[0]['versions']) == 1 and current[0]['active'] == 1
    assert owner.get(f'/download/{tid}/1').data == original
    restored = owner.patch(f'/api/tools/{tid}', headers=csrf,
                           json={'expectedRevision': 2, 'type': 'Skill'})
    assert restored.status_code == 200, restored.json
    assert owner.get(f'/api/tools/{tid}/manifest').json['installationIdentity'] == original_identity
    publish(owner, csrf, '플러그인/하네스', {'.claude-plugin/plugin.json': '{"name":"later-plugin"}'},
            tid=tid, revision=3)
    receipt = owner.get('/api/publish-requests/' + request_id).json
    assert receipt['installationIdentity'] == original_identity and receipt['installedSkillName'] == 'original-skill'
    assert owner.get(f'/download/{tid}/1').data == original


def test_legacy_search_reads_only_the_final_page_identity(app, monkeypatch):
    owner, csrf = ready(app)
    for index in range(4):
        publish(owner, csrf, 'Skill', {'SKILL.md': skill(f'skill-{index}')})
    with app.app_context():
        db().tools.update_many({}, {'$unset': {'versions.0.installationIdentity': '', 'versions.0.installationIdentitySchema': ''}})
    identities.artifact_name.cache_clear()
    original = identities.artifact_path
    reads = []
    def path(name):
        reads.append(name)
        return original(name)
    monkeypatch.setattr(identities, 'artifact_path', path)
    first = owner.get('/api/catalog?limit=1').json
    assert len(first['items']) == 1 and first['items'][0]['installationIdentity']
    assert len(reads) == 1
    assert owner.get('/api/catalog?limit=1').json['items'][0]['installationIdentity'] == first['items'][0]['installationIdentity']
    assert len(reads) == 1
