"""Regression tests for exact installation names and ordinary Korean requests."""
import pytest

from pt_ai_square.backend import catalog_search, installation_identity
from pt_ai_square.backend.storage import db
from .conftest import ready
from .test_catalog_recommendations import seed
from .test_installation_identity import publish, skill
from .test_personal_api_usage import issue


def search(client, q, headers=None, **params):
    response = client.get('/api/catalog', query_string={'q': q, 'facets': 'organizations', **params},
                          headers=headers or {})
    assert response.status_code == 200, response.json
    return response.json


def ids(data):
    return [r['id'] for r in data['items']]


def test_exact_declaration_beats_public_mentions_before_candidate_cap(app, monkeypatch):
    owner, csrf = ready(app)
    tid = publish(owner, csrf, 'Skill', {'SKILL.md': skill('workflow-review')})
    seed(app, 88, '다른 기능', data={'desc': '작업 효율 측정은 workflow-review가 담당합니다.'})
    seed(app, 89, 'workflow-review', data={'desc': '설치 이름과 같은 제목'})
    assert ids(search(owner, 'workflow-review')) == [tid, 89, 88]
    assert ids(search(owner, '/workflow-review')) == [tid]
    assert ids(search(owner, 'Workflow-Review'))[0] == tid
    assert ids(search(owner, '/WORKFLOW-REVIEW')) == [tid]
    assert ids(search(owner, 'workflow-review', type='MCP/Tool')) == [89, 88]
    assert ids(search(owner, 'workflow-review', sort='name')) != [tid, 89, 88]
    monkeypatch.setattr(catalog_search, 'CANDIDATE_LIMIT', 1)
    result = search(owner, 'workflow-review')
    assert result['total'] == result['facets']['total'] == 3
    assert not result['complete'] and ids(result) == [tid]
    assert '설치 이름' in result['items'][0]['reasons'][0]


@pytest.mark.parametrize('legacy', [True, False])
def test_readable_only_no_retired_names_or_db_backfill(app, monkeypatch, legacy):
    owner, csrf = ready(app)
    other, headers = ready(app, 'member')
    _, auth = issue(other, headers)
    tid = publish(owner, csrf, 'Skill', {'SKILL.md': skill('old-name')}, approval=True)
    publish(owner, csrf, 'Skill', {'SKILL.md': skill('new-name')}, approval=True, tid=tid, revision=1)
    with app.app_context():
        if legacy:
            db().tools.update_one({'_id': tid}, {'$unset': {
                'versions.1.installationIdentity': '', 'versions.1.installationIdentitySchema': ''}})
        original = db().tools.find_one({'_id': tid})
    installation_identity.artifact_name.cache_clear()
    with monkeypatch.context() as guard:
        guard.setattr(installation_identity, 'artifact_path', lambda *_: pytest.fail('Forbidden file read'))
        assert 'installationHint' not in search(other, '')['items'][0]
        for name in ('new-name', '/new-name', 'old-name', '/old-name'):
            result = search(app.test_client(), name, auth)
            assert result['total'] == result['facets']['total'] == result['evaluatedCount'] == 0
        assert not ids(search(owner, 'new-name', type='MCP/Tool'))
        assert not ids(search(owner, 'new-name', platform='ChatGPT'))
    for prefix in ('', '/'):
        assert ids(search(owner, prefix + 'new-name')) == [tid]
        assert not ids(search(owner, prefix + 'old-name'))
    assert search(owner, 'new-name')['items'][0]['installationHint'] == {
        'kind': 'skill', 'method': 'skill_candidate'}
    with app.app_context():
        assert db().tools.find_one({'_id': tid}) == original
        db().access.insert_one({'tool': tid, 'user': 'member', 'granted': True})
    assert ids(search(app.test_client(), 'new-name', auth)) == [tid]


@pytest.mark.parametrize('kind,files,name', [
    ('MCP/Tool', {'.mcp.json': '{"mcpServers":{"extranet-tool":{}}}'}, 'extranet-tool'),
    ('플러그인/하네스', {'extension.json': '{"id":"example.add-on"}'}, 'example.add-on'),
])
def test_full_installation_name_for_other_declared_types(app, kind, files, name):
    owner, csrf = ready(app)
    tid = publish(owner, csrf, kind, files)
    assert ids(search(owner, name)) == [tid]
    assert search(owner, name)['items'][0]['installationHint']['method'] == 'manual'
    assert not ids(search(owner, '/' + name))


def test_catalog_returns_only_public_installation_hints_to_readers(app):
    owner, csrf = ready(app)
    tid = publish(owner, csrf, 'Skill', {'SKILL.md': skill('my-skill')})
    with app.app_context():
        db().tools.update_one({'_id': tid}, {'$set': {'versions.0.data.installProfile': {
            'kind': 'skill', 'host': 'claude', 'slug': 'private-path', 'entrypoint': 'SKILL.md'}}})
    item = search(owner, 'my-skill')['items'][0]
    assert item['installationHint'] == {'kind': 'skill', 'method': 'declared'}
    assert 'private-path' not in repr(item)
    assert 'installProfile' not in item and 'canInstall' not in item


def test_mcp_organization_name_and_id_do_not_override_peer_identity(app):
    seed(app, 1, '보고서 A', data={'orgId': 'organization-3', 'org': '이전 이름'})
    seed(app, 2, '보고서 B', data={'orgId': 'organization-2', 'org': '기술팀'})
    seed(app, 3, '보고서 C', data={'orgId': '', 'org': '기술팀'})
    member, headers = ready(app, 'member')
    _, auth = issue(member, headers)
    for client, h in [(member, {}), (app.test_client(), auth)]:
        result = search(client, '보고서', h, orgId=' 기술팀 ')
        assert set(ids(result)) == {1, 3}
        assert result['facets']['total'] == 3
        assert result['recommendation']['identitySource'] is None
        assert ids(search(client, '보고서', h, orgId='organization-3')) == [1]
        assert not ids(search(client, '보고서', h, orgId='기술'))


def test_natural_queries_match_tasks_not_generic_document_verbs(app):
    member, _ = ready(app, 'member')
    def tool(tid, name, desc):
        seed(app, tid, name, data={'desc': desc, 'workTags': []})
    tool(1, 'HTML 발표자료', '장별 파일을 모아 원하는 양식으로 만듭니다.')
    tool(2, '엑셀 분석', '수식과 매크로를 검사합니다.')
    tool(3, '내 업무 지도 만들기', 'Claude Code 사용 기록을 분류합니다.')
    tool(4, '웹 자동화', '화면 내용을 분석합니다.')
    tool(5, '반복 업무를 스킬로 만들기', '업무 자동화')
    tool(6, '개발 지침', '스킬 제작과 검토에 사용합니다.')
    assert ids(search(member, '지난달 Claude로 어떤 일을 많이 했는지 보고 싶어')) == [3]
    assert ids(search(member, '지난번에 하던 업무를 이어가고 싶어')) == [3]
    assert ids(search(member, '자주 하는 업무를 스킬로 만들고 싶어'))[0] == 5
    assert ids(search(member, '내가 반복해서 하는 일을 자동화하고 싶어'))[0] == 5
    result = search(member, '엑셀 파일을 부서별로 취합해줘')
    assert ids(result) == [2] and '취합' in result['queryInterpretation']['hint']
    tool(7, '엑셀 취합', '팀별 자료를 합칩니다.')
    result = search(member, '엑셀 파일을 부서별로 취합해줘')
    assert ids(result)[0] == 7 and 'hint' not in result['queryInterpretation']
    for q in ('출장비 영수증을 자동 정산해줘', '회의 내용을 듣고 녹취록을 작성해줘'):
        data = search(member, q)
        assert data['total'] == data['facets']['total'] == 0
        assert data['queryInterpretation']['hint']
    tool(8, '출장비 정산', '영수증으로 경비를 처리합니다.')
    assert ids(search(member, '출장비 영수증을 자동 정산해줘')) == [8]
