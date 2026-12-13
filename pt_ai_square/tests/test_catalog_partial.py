"""Search fragments and Korean initials across web and personal KEY clients."""
import pytest

from pt_ai_square.backend import catalog_search, installation_identity
from pt_ai_square.backend.storage import db
from .conftest import ready
from .test_catalog_intent import ids, search
from .test_catalog_recommendations import seed
from .test_installation_identity import publish, skill
from .test_personal_api_usage import issue


def test_partial_installation_names_rank_exact_first_including_slash_and_cap(app, monkeypatch):
    owner, csrf = ready(app)
    weekly = publish(owner, csrf, 'Skill', {'SKILL.md': skill('weekly-report')})
    exact = publish(owner, csrf, 'Skill', {'SKILL.md': skill('week')})
    mcp = publish(owner, csrf, 'MCP/Tool', {'.mcp.json': '{"mcpServers":{"weekday":{}}}'})
    plugin = publish(owner, csrf, '플러그인/하네스', {'extension.json': '{"id":"example.weekly"}'})
    seed(app, 99, 'week')
    assert ids(search(owner, '/wEeK')) == [exact, weekly]
    assert ids(search(owner, '/kly-re')) == [weekly]
    assert ids(search(owner, 'eEkLy', type='Skill')) == [weekly]
    assert ids(search(owner, 'eEkLy', platform='ChatGPT')) == []
    result = search(owner, 'week')
    assert ids(result)[:2] == [exact, 99]
    assert set(ids(result)[2:]) == {weekly, mcp, plugin}
    assert '정확히' in result['items'][0]['reasons'][0]
    assert '포함' in result['items'][2]['reasons'][0]
    assert ids(search(owner, '.wee', type='플러그인/하네스')) == [plugin]
    assert not ids(search(owner, '.*'))
    first = search(owner, '/week', limit=1)
    assert ids(first) == [exact] and first['nextOffset'] == 1
    assert ids(search(owner, '/week', limit=1, offset=1)) == [weekly]
    monkeypatch.setattr(catalog_search, 'CANDIDATE_LIMIT', 1)
    for q, total in [('/week', 2), ('week', 5)]:
        result = search(owner, q)
        assert ids(result) == [exact]
        assert result['facets']['total'] == result['total'] == total
        assert not result['complete'] and result['nextOffset'] is None


@pytest.mark.parametrize('legacy', [False, True])
def test_partial_matches_respect_current_release_grants_and_facets_before_paging(app, monkeypatch, legacy):
    owner, csrf = ready(app)
    member, headers = ready(app, 'member')
    _, auth = issue(member, headers)
    api = app.test_client()
    tid = publish(owner, csrf, 'Skill', {'SKILL.md': skill('retired-name')}, approval=True)
    publish(owner, csrf, 'Skill', {'SKILL.md': skill('secured-skill')}, approval=True,
            tid=tid, revision=1)
    with app.app_context():
        if legacy:
            db().tools.update_one({'_id': tid}, {'$unset': {
                'versions.1.installationIdentity': '', 'versions.1.installationIdentitySchema': ''}})
        original = db().tools.find_one({'_id': tid})
    installation_identity.artifact_name.cache_clear()
    with monkeypatch.context() as guard:
        guard.setattr(installation_identity, 'artifact_path', lambda *_: pytest.fail('Forbidden file read'))
        for q in ('secu', '/secu'):
            result = search(api, q, auth)
            assert result['facets']['total'] == result['total'] == 0
    with app.app_context():
        db().access.insert_one({'tool': tid, 'user': 'member', 'granted': True})
    for caller, h in [(member, {}), (api, auth)]:
        assert ids(search(caller, '/cure', h)) == ids(search(caller, 'cure', h)) == [tid]
        assert not ids(search(caller, 'retir', h))
        filtered = search(caller, '/secu', h, orgId='another')
        assert filtered['total'] == 0 and filtered['facets']['total'] == 1
    with app.app_context():
        assert db().tools.find_one({'_id': tid}) == original
        db().access.update_one({'tool': tid}, {'$set': {'granted': False}})
        db().tools.update_one({'_id': tid}, {'$set': {'versions.1.withdrawn': True}})
    assert not ids(search(owner, '/secu'))
    with app.app_context():
        db().tools.update_one({'_id': tid}, {'$set': {'versions.1.withdrawn': False}})
    assert not ids(search(member, 'secu'))


def test_korean_initials_fully_or_partially_typed_share_ranking_and_facets(app, monkeypatch):
    seed(app, 1, '주간 집계')
    seed(app, 2, '연간 보고서')
    seed(app, 3, '주간 보고서 만들기', data={'type': 'Skill'})
    seed(app, 4, '주간 보고서', data={'type': 'Skill', 'orgId': 'engineering', 'org': '기술팀'})
    seed(app, 5, '주간 보고서', deleted=True)
    client, headers = ready(app, 'member')
    _, auth = issue(client, headers)
    for q in ('ㅈㄱㅂㄱㅅ', 'ㅈㄱ ㅂㄱㅅ', 'ᄌᄀᄇᄀᄉ', '주간ㅂㄱㅅ'):
        data = search(client, q)
        assert ids(data) == [4, 3]
        assert '초성' in data['items'][0]['reasons'][0]
        assert ids(search(app.test_client(), q, auth)) == [4, 3]
    assert set(ids(search(client, 'ㅂㄱㅅ'))) == {2, 3, 4}
    filtered = search(client, 'ㅂㄱㅅ', orgId='organization-0', type='Skill')
    assert ids(filtered) == [3] and filtered['facets']['total'] == 2
    monkeypatch.setattr(catalog_search, 'CANDIDATE_LIMIT', 1)
    assert ids(search(client, 'ㅈㄱㅂㄱㅅ')) == [4]


def test_initials_include_contacts_registrants_tags_and_categories(app, monkeypatch):
    seed(app, 1, '회의 정리', owner='other', data={'owner': '배성주', 'workTags': ['김하늘'],
                                              'category': '장비 점검', 'desc': '엑셀 자료'})
    seed(app, 2, '다른 기능', data={'approval': True})
    with app.app_context():
        db().users.update_one({'_id': 'owner'}, {'$set': {'name': '김 하늘'}})
    member, _ = ready(app, 'member')
    for q in ('ㅂㅅㅈ', 'ㅈㅂㅈㄱ', 'ㅇㅅㅈㄹ', 'ㅎㅇㅈㄹ'):
        assert ids(search(member, q)) == [1]
    registered = search(member, 'ㄱㅎㄴ')
    assert ids(registered) == [1, 2]
    assert '업무 태그' in registered['items'][0]['reasons'][0]
    assert '등록자 이름' in registered['items'][1]['reasons'][0]
    assert registered['items'][1]['access'] == 'permission_required'
    assert not registered['items'][1]['installationIdentity']
    monkeypatch.setattr(catalog_search, 'CANDIDATE_LIMIT', 1)
    assert ids(search(member, 'ㄱㅎㄴ')) == [1]
