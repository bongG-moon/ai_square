"""The AI usage example is editable tool text, independent of the uploaded file."""
import io
import uuid

from .conftest import ready
from .test_package_declaration import bundle, declaration, post
from .test_personal_api_usage import issue
from .test_publish_drafts import confirm_commit


EXAMPLE = '첨부한 표에서 지난달과 이번 달 실적을 비교해 줘.\n차이가 큰 세 항목을 표로 보여 줘.'


def test_usage_example_preview_edit_and_clear_keep_package_and_access_rules(app):
    owner, csrf = ready(app)
    member, member_csrf = ready(app, 'member')
    admin, _ = ready(app, 'admin')
    blob = bundle(declaration(usageExample='  ' + EXAMPLE + '  '))
    preview = owner.post('/api/packages/inspect', headers=csrf,
                         data={'artifact': (io.BytesIO(blob), 'example.zip')})
    assert preview.status_code == 200 and preview.json['recognized']
    assert preview.json['metadata']['usageExample'] == EXAMPLE
    published = post(owner, csrf, blob, approval=True)
    assert published.status_code == 201
    url = f'/api/tools/{published.json["id"]}'
    assert owner.get(url).json['usageExample'] == EXAMPLE
    assert member.get(url).status_code == 403
    assert 'usageExample' not in member.get('/api/bootstrap').json['items'][0]
    assert 'usageExample' not in owner.get('/api/bootstrap', headers={'X-Square-View': 'cards'}).json['items'][0]
    assert 'usageExample' not in owner.get('/api/catalog?q=분석').json['items'][0]

    edit = {'expectedRevision': 1, 'usageExample': ' 표에서 매출을 합산해 줘. '}
    assert member.patch(url, headers=member_csrf, json=edit).status_code == 403
    assert owner.patch(url, headers=csrf, json=edit).status_code == 200
    assert owner.patch(url, headers=csrf, json=edit).status_code == 409
    for reader in (owner, admin):
        assert reader.get('/api/bootstrap').json['items'][0]['usageExample'] == edit['usageExample'].strip()
    assert owner.patch(url, headers=csrf, json={'expectedRevision': 2, 'usageExample': '  '}).status_code == 200
    detail = owner.get(url).json
    assert detail['usageExample'] == ''
    assert detail['active'] == 1 and len(detail['versions']) == 1
    assert detail['versions'][0]['package']['usageExample'] == EXAMPLE
    with owner.get(f'/download/{published.json["id"]}/1') as downloaded:
        assert downloaded.data == blob


def test_example_omission_preserves_existing_text_and_override_survives_rollback(app):
    owner, csrf = ready(app)
    plain = bundle()
    request_id = str(uuid.uuid4())
    published = post(owner, csrf, plain, clientRequestId=request_id)
    assert post(owner, csrf, plain, clientRequestId=request_id, usageExample='').json['replayed']
    url = f'/api/tools/{published.json["id"]}'
    assert 'usageExample' not in owner.get(url).json
    assert owner.patch(url, headers=csrf, json={'expectedRevision': 1, 'usageExample': EXAMPLE}).status_code == 200
    assert post(owner, csrf, plain, url + '/versions', expectedRevision=2).status_code == 201
    assert owner.get(url).json['usageExample'] == EXAMPLE

    newer = bundle(declaration(usageExample='월별 합계를 구해 줘.'))
    assert post(owner, csrf, newer, url + '/versions', expectedRevision=3).status_code == 201
    assert owner.get(url).json['usageExample'] == '월별 합계를 구해 줘.'
    request = dict(expectedRevision=4, usageExample='변동 폭을 계산해 줘.', clientRequestId=str(uuid.uuid4()))
    assert post(owner, csrf, newer, url + '/versions', **request).status_code == 201
    assert post(owner, csrf, newer, url + '/versions', **request).json['replayed']
    request['usageExample'] = '다른 요청'
    assert post(owner, csrf, newer, url + '/versions', **request).status_code == 409
    assert owner.post(url + '/rollback', headers=csrf, json={'expectedRevision': 5, 'version': 1}).status_code == 200
    assert owner.get(url).json['usageExample'] == '변동 폭을 계산해 줘.'


def test_usage_example_validation_web_and_key(app):
    owner, csrf = ready(app)
    _, auth = issue(owner, csrf)
    api = app.test_client()
    blob = bundle()
    accepted = post(owner, csrf, blob, usageExample='가' * 500)
    assert accepted.status_code == 201
    url = f'/api/tools/{accepted.json["id"]}'
    for invalid in ('가' * 501, 'prompt\x00text', '\ud800', None, ['분석해 줘'], 12):
        edit = owner.patch(url, headers=csrf, json={'expectedRevision': 1, 'usageExample': invalid})
        assert edit.status_code == 400
        assert post(api, auth, blob, '/api/publish-drafts', usageExample=invalid).status_code == 400
    assert owner.get(url).json['usageExample'] == '가' * 500


def test_api_draft_uses_zip_example_unless_explicitly_replaced_or_cleared(app):
    owner, csrf = ready(app)
    _, auth = issue(owner, csrf)
    api = app.test_client()
    blob = bundle(declaration(usageExample=EXAMPLE))
    for fields, expected in (({}, EXAMPLE), ({'usageExample': ' 직접 입력 '}, '직접 입력'), ({'usageExample': ''}, '')):
        draft = post(api, auth, blob, '/api/publish-drafts', **fields)
        assert draft.status_code == 201
        assert draft.json['metadata']['usageExample'] == expected
        result = confirm_commit(api, auth, draft.json)
        assert result.status_code == 201
        url = f'/api/tools/{result.json["id"]}'
        assert api.get(url, headers=auth).json['usageExample'] == expected
        assert owner.get(url).json['usageExample'] == expected


def test_legacy_api_version_retains_web_edit_and_rechecks_revision(app):
    owner, csrf = ready(app)
    _, auth = issue(owner, csrf)
    api = app.test_client()
    tid = post(owner, csrf, bundle(declaration(usageExample='기존 예시'))).json['id']
    url = f'/api/tools/{tid}'
    assert owner.patch(url, headers=csrf, json={'expectedRevision': 1, 'usageExample': EXAMPLE}).status_code == 200
    draft = post(api, auth, bundle(), '/api/publish-drafts', toolId=tid, expectedRevision=2).json
    assert draft['metadata']['usageExample'] == EXAMPLE
    assert confirm_commit(api, auth, draft).status_code == 201
    assert owner.get(url).json['usageExample'] == EXAMPLE
    stale = post(api, auth, bundle(), '/api/publish-drafts', toolId=tid, expectedRevision=3).json
    assert owner.patch(url, headers=csrf, json={'expectedRevision': 3, 'usageExample': ''}).status_code == 200
    assert confirm_commit(api, auth, stale).status_code == 409
    assert owner.get(url).json['usageExample'] == ''
