"""Organization correction follows SSO origin, never all old-target members."""
import copy

import pytest
from pymongo.errors import AutoReconnect

from .conftest import publish, ready
from .test_sso_taxonomy import use_profiles
from pt_ai_square.backend.storage import db, ensure_user
from pt_ai_square.backend import organization_mapping


def erase(admin, headers, source, target=None):
    return admin.post(f'/api/taxonomy/{source}/delete', headers=headers,
                      json={'confirmed': True, **({'targetId': target} if target else {})})


def change(admin, headers, key='organization-1', target='organization-3', revision=0, **extra):
    return admin.post(f'/api/taxonomy/{key}/organization-mapping', headers=headers,
                      json={'confirmed': True, 'targetId': target, 'expectedRevision': revision, **extra})


def merged(app):
    use_profiles(app, {'a': ('제조팀', 'CODE-A'), 'a2': ('제조팀', 'CODE-A'),
                       'b': ('장비팀', 'CODE-B'), 'c': ('기술팀', 'CODE-C'),
                       'future': ('제조팀', 'CODE-A')})
    first, fh = ready(app, 'a')
    ready(app, 'a2')
    second, _ = ready(app, 'b')
    ready(app, 'c')
    admin, ah = ready(app, 'admin')
    assert erase(admin, ah, 'organization-1', 'organization-2').status_code == 200
    return admin, ah, first, fh, second


def test_admin_csrf_and_personal_key_boundary(app):
    member, mh = ready(app)
    admin, ah = ready(app, 'admin')
    assert member.get('/api/taxonomy/organization-mappings').status_code == 403
    assert member.get('/api/taxonomy/organization-1/organization-mapping').status_code == 403
    assert change(member, mh).status_code == 403
    assert change(admin, {}).status_code == 403
    token = admin.post('/api/local-tokens', headers=ah, json={}).json['token']
    bearer = {'Authorization': 'Bearer ' + token}
    assert admin.get('/api/taxonomy/organization-mappings', headers=bearer).status_code == 403
    assert admin.get('/api/taxonomy/organization-1/organization-mapping', headers=bearer).status_code == 403
    assert change(admin, bearer).status_code == 403
    assert admin.get('/api/taxonomy/organization-1/organization-mapping').status_code == 404
    assert change(admin, ah, key='missing').status_code == 404
    assert change(admin, ah, key='organization-0').status_code == 400


def test_list_preview_change_existing_and_future_users_without_touching_tools(app):
    use_profiles(app, {'a': ('제조팀', 'CODE-A'), 'b': ('장비팀', 'CODE-B'),
                       'future': ('제조팀', 'CODE-A')})
    member, mh = ready(app, 'a')
    ready(app, 'b')
    admin, ah = ready(app, 'admin')
    assert publish(member, mh, org='제조팀').status_code == 201
    assert erase(admin, ah, 'organization-1', 'organization-2').status_code == 200
    with app.app_context():
        before = copy.deepcopy(db().users.find_one({'_id': 'a'}))
        tool = copy.deepcopy(db().tools.find_one({'_id': 1}))
        deletion = copy.deepcopy(db().taxonomy.find_one({'_id': 'organization-1'})['deletion'])
    listing = admin.get('/api/taxonomy/organization-mappings').json
    assert len(listing['mappings']) == 1
    row = listing['mappings'][0]
    assert row['id'] == 'organization-1' and row['ssoCode'] == 'CODE-A'
    assert row['targetId'] == 'organization-2' and row['effectiveTargetId'] == 'organization-2'
    assert row['revision'] == 0 and row['userCount'] == 1 and not row['blocked']
    preview = admin.get('/api/taxonomy/organization-1/organization-mapping').json
    assert preview['affectedUsers'] == 1
    assert 'organization-1' not in {r['id'] for r in preview['targets']}
    response = change(admin, ah)
    assert response.status_code == 200 and response.json['revision'] == 1
    assert response.json['movedUsers'] == 1 and not response.json['pending']
    assert member.get('/api/bootstrap').json['user']['orgId'] == 'organization-3'
    future, _ = ready(app, 'future')
    assert future.get('/api/bootstrap').json['user']['orgId'] == 'organization-3'
    with app.app_context():
        after = db().users.find_one({'_id': 'a'})
        assert after == {**before, 'orgId': 'organization-3'}
        assert db().users.find_one({'_id': 'b'})['orgId'] == 'organization-2'
        assert db().tools.find_one({'_id': 1}) == tool
        source = db().taxonomy.find_one({'_id': 'organization-1'})
        assert source['deletion'] == deletion and source['deleted'] and source['enabled'] is False
        assert db().taxonomy.count_documents({'name': '제조팀', 'kind': 'organization'}) == 1
    # Original delete retries retain their original target even after correction.
    replay = erase(admin, ah, 'organization-1', 'organization-2')
    assert replay.status_code == 200 and replay.json['replayed']
    assert member.get('/api/bootstrap').json['user']['orgId'] == 'organization-3'


def test_chain_correction_moves_upstream_members_but_not_target_originals(app):
    admin, ah, first, _, second = merged(app)
    assert erase(admin, ah, 'organization-2', 'organization-3').status_code == 200
    rows = {r['id']: r for r in admin.get('/api/taxonomy/organization-mappings').json['mappings']}
    assert rows['organization-1']['targetId'] == 'organization-2'
    assert rows['organization-1']['effectiveTargetId'] == 'organization-3'
    assert rows['organization-2']['userCount'] == 3
    response = change(admin, ah, key='organization-2', target='organization-0')
    assert response.status_code == 200 and response.json['movedUsers'] == 3
    assert first.get('/api/bootstrap').json['user']['orgId'] == 'organization-0'
    assert second.get('/api/bootstrap').json['user']['orgId'] == 'organization-0'
    with app.app_context():
        assert db().users.find_one({'_id': 'c'})['orgId'] == 'organization-3'
        ensure_user('new-a', '새 제조 구성원', '제조팀', org_code='CODE-A')
        ensure_user('new-b', '새 장비 구성원', '장비팀', org_code='CODE-B')
        assert db().users.find_one({'_id': 'new-a'})['orgId'] == 'organization-0'
        assert db().users.find_one({'_id': 'new-b'})['orgId'] == 'organization-0'
    # A descendant may later be redirected without changing the upstream source.
    assert change(admin, ah, target='organization-3').status_code == 200
    assert first.get('/api/bootstrap').json['user']['orgId'] == 'organization-3'
    assert second.get('/api/bootstrap').json['user']['orgId'] == 'organization-0'


def test_legacy_code_first_name_fallback_and_missing_identity_provenance(app):
    admin, ah, *_ = merged(app)
    with app.app_context():
        db().users.update_many({'_id': {'$in': ['a', 'a2', 'b']}}, {'$unset': {'ssoOrgId': ''}})
        db().users.update_one({'_id': 'a'}, {'$set': {'dept': '부서 이름 변경'}})
        db().users.update_one({'_id': 'a2'}, {'$set': {'dept_cd': ''}})
        db().users.insert_one({'_id': 'old-direct', 'name': '이전 사용자', 'orgId': 'organization-1'})
        db().users.insert_one({'_id': 'ambiguous', 'name': '불명 사용자', 'orgId': 'organization-2', 'dept': '알 수 없음', 'dept_cd': 'UNKNOWN'})
    assert change(admin, ah).status_code == 200
    with app.app_context():
        for uid in ('a', 'a2', 'old-direct'):
            assert db().users.find_one({'_id': uid})['orgId'] == 'organization-3'
            assert db().users.find_one({'_id': uid})['ssoOrgId'] == 'organization-1'
        assert db().users.find_one({'_id': 'b'})['orgId'] == 'organization-2'
        assert db().users.find_one({'_id': 'ambiguous'})['orgId'] == 'organization-2'
        assert db().users.find_one({'_id': 'a'})['dept'] == '부서 이름 변경'
        assert db().users.find_one({'_id': 'a2'})['dept_cd'] == ''
    assert change(admin, ah, target='organization-0', revision=1).status_code == 200
    with app.app_context():
        assert db().users.find_one({'_id': 'old-direct'})['orgId'] == 'organization-0'


@pytest.mark.parametrize('target', ['', None, 2, {}, 'x'*201, 'missing', 'organization-1', 'category-1', 'organization-3'])
def test_invalid_targets_do_not_start_a_change(app, target):
    admin, ah, *_ = merged(app)
    with app.app_context():
        db().taxonomy.update_one({'_id': 'organization-3'}, {'$set': {'enabled': False}})
    result = change(admin, ah, target=target)
    assert result.status_code == 400
    with app.app_context():
        assert not db().taxonomy.find_one({'_id': 'organization-1'}).get('organizationMapping')


@pytest.mark.parametrize('revision', [None, True, -1, '0', {}, 0.0])
def test_invalid_revision(app, revision):
    admin, ah, *_ = merged(app)
    assert change(admin, ah, revision=revision).status_code == 400


def test_confirmation_stale_revision_and_response_retry(app):
    admin, ah, *_ = merged(app)
    for value in (None, False, 1, 'true'):
        assert change(admin, ah, confirmed=value).status_code == 400
    assert change(admin, ah, target='organization-2').json['unchanged']
    first = change(admin, ah)
    assert first.status_code == 200 and first.json['revision'] == 1
    replay = change(admin, ah)
    assert replay.status_code == 200 and replay.json['replayed'] and replay.json['revision'] == 1
    assert change(admin, ah, target='organization-0', revision=1).json['revision'] == 2
    assert change(admin, ah).status_code == 409
    with app.app_context():
        assert db().audit.count_documents({'action': '조직 제조팀 매핑 변경 / 기술팀으로 연결'}) == 1


def test_partial_failure_locks_target_and_resumes_without_duplicate_audit(app, monkeypatch):
    admin, ah, *_ = merged(app)
    original = organization_mapping._move_users
    def partial(rows, key):
        db().users.update_one({'_id': 'a'}, {'$set': {'orgId': 'organization-3'}})
        raise AutoReconnect('isolated partial update')
    monkeypatch.setattr(organization_mapping, '_move_users', partial)
    assert change(admin, ah).status_code == 503
    preview = admin.get('/api/taxonomy/organization-1/organization-mapping').json
    assert preview['pending'] and preview['lockedTargetId'] == 'organization-3' and preview['revision'] == 0
    assert change(admin, ah, target='organization-0').status_code == 409
    assert admin.post('/api/taxonomy', headers=ah, json={'id': 'organization-3', 'kind': 'organization', 'name': '기술팀', 'enabled': False}).status_code == 409
    assert erase(admin, ah, 'organization-3', 'organization-0').status_code == 409
    assert change(admin, ah, key='organization-2', target='organization-0').status_code == 404
    with app.app_context():
        ensure_user('during', '진행 중 로그인', '제조팀', org_code='CODE-A')
        assert db().users.find_one({'_id': 'during'})['orgId'] == 'organization-3'
    monkeypatch.setattr(organization_mapping, '_move_users', original)
    retry = change(admin, ah)
    assert retry.status_code == 200 and retry.json['revision'] == 1
    assert not admin.get('/api/taxonomy/organization-1/organization-mapping').json['pending']
    with app.app_context():
        assert db().users.find_one({'_id': 'a2'})['orgId'] == 'organization-3'
        assert db().users.find_one({'_id': 'b'})['orgId'] == 'organization-2'
        assert db().audit.count_documents({'action': '조직 제조팀 매핑 변경 / 기술팀으로 연결'}) == 1


def test_empty_organization_default_mapping_is_visible_and_can_be_corrected(app):
    admin, ah = ready(app, 'admin')
    assert erase(admin, ah, 'organization-1').status_code == 200
    row = admin.get('/api/taxonomy/organization-1/organization-mapping').json
    assert row['targetId'] == 'organization-0' and row['affectedUsers'] == 0
    assert change(admin, ah).status_code == 200
    with app.app_context():
        ensure_user('later', '새 구성원', '제조팀', org_code='LATER-CODE')
        assert db().users.find_one({'_id': 'later'})['orgId'] == 'organization-3'


def test_pending_deletion_blocks_mapping_until_reference_transfer_finishes(app):
    admin, ah, *_ = merged(app)
    with app.app_context():
        db().taxonomy.update_one({'_id': 'organization-3'}, {'$set': {'deletion': {'state': 'pending', 'targetId': 'organization-0'}}})
    preview = admin.get('/api/taxonomy/organization-1/organization-mapping').json
    assert preview['blocked'] and preview['reason']
    assert change(admin, ah, target='organization-0').status_code == 409


def test_audit_delivery_failure_is_complete_and_retry_drains_one_event(app, monkeypatch):
    admin, ah, first, *_ = merged(app)
    original = organization_mapping.deliver_notifications
    def unavailable(*args, **kwargs):
        raise AutoReconnect('isolated audit outage')
    monkeypatch.setattr(organization_mapping, 'deliver_notifications', unavailable)
    saved = change(admin, ah)
    assert saved.status_code == 200 and saved.json['pending'] and saved.json['revision'] == 1
    assert first.get('/api/bootstrap').json['user']['orgId'] == 'organization-3'
    assert not admin.get('/api/taxonomy/organization-1/organization-mapping').json['pending']
    monkeypatch.setattr(organization_mapping, 'deliver_notifications', original)
    replay = change(admin, ah)
    assert replay.status_code == 200 and replay.json['replayed'] and not replay.json['pending']
    with app.app_context():
        assert db().audit.count_documents({'action': '조직 제조팀 매핑 변경 / 기술팀으로 연결'}) == 1
