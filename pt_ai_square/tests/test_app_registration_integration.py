"""Registration integration with the real Flask auth/guards and no MongoDB."""
import hashlib
import hmac
import json
import secrets
import threading
import time
from types import SimpleNamespace

import pytest

import pt_ai_square as platform
from pt_ai_square import config
from pt_ai_square.backend import app_registrations as registration
from pt_ai_square.backend import auth


PATH = '/api/ax-workspace/registrations'
KEY = 'registration-test-only-' + 'x' * 48


class FakeCollection:
    def __init__(self, calls, name):
        self.calls, self.name = calls, name
        self.rows = {}
        self.lock = threading.Lock()

    def find_one(self, query, *args, **kwargs):
        self.calls.append(('find_one', self.name))
        return None

    def update_one(self, query, update, *, upsert=False, **kwargs):
        self.calls.append(('update_one', self.name))
        assert upsert
        with self.lock:
            key = query['_id']
            inserted = key not in self.rows
            self.rows.setdefault(key, {'_id': key, **update['$setOnInsert']})
        return SimpleNamespace(upserted_id=key if inserted else None, matched_count=0 if inserted else 1)


class FakeDatabase:
    def __init__(self):
        self.calls = []
        self.collections = {}

    def __getitem__(self, name):
        self.calls.append(('collection', name))
        return self.collections.setdefault(name, FakeCollection(self.calls, name))

    def __getattr__(self, name):
        return self[name]

    def command(self, name):
        self.calls.append(('command', name))
        return {'ok': 1}


@pytest.fixture
def registration_app(monkeypatch, tmp_path):
    # Do not load private runtime settings and do not initialize a Mongo client.
    monkeypatch.setattr(config, 'BASE', tmp_path)
    monkeypatch.setattr(platform, 'settings', lambda: {
        'AUTH_MODE': 'sso', 'DATA_MODE': 'mongodb', 'MOCK_USER': 'fixture',
        'MONGODB_URI': 'mongodb://127.0.0.1:1/', 'MONGODB_DATABASE': 'unused_fixture',
        'DATA_DIR': str(tmp_path), 'SECRET_KEY': 'fixture-session-secret',
        'SESSION_COOKIE_SECURE': False, 'SESSION_COOKIE_NAME': 'fixture_session',
        'MAX_CONTENT_LENGTH': 1024 * 1024,
        'AX_REGISTRATION_ENABLED': True, 'AX_REGISTRATION_KEY': KEY,
        'AX_REGISTRATION_COLLECTION': 'ax_workspace_version_users',
    })
    monkeypatch.setattr(platform, 'init_db', lambda app: None)
    monkeypatch.setattr(platform, 'init_activity', lambda app: None)
    database = FakeDatabase()
    monkeypatch.setattr(platform, 'db', lambda: database)
    monkeypatch.setattr(auth, 'db', lambda: database)
    monkeypatch.setattr(registration, 'db', lambda: database)
    app = platform.create_app({'TESTING': True})
    return app, database


def signed(payload=None, *, body=None, extra=None, key=KEY):
    if body is None:
        body = json.dumps(payload or {'schema': 1, 'dryRun': True, 'employeeId': 'TEST',
                                     'version': '0.0.0', 'event': 'initial_install'},
                          separators=(',', ':'), ensure_ascii=False).encode()
    stamp, nonce = str(int(time.time())), secrets.token_hex(16)
    canonical = '\n'.join(('AX-REGISTRATION-V1', 'POST', PATH, stamp, nonce,
                           hashlib.sha256(body).hexdigest()))
    headers = {'Content-Type': 'application/json', 'X-AX-Timestamp': stamp,
               'X-AX-Nonce': nonce,
               'X-AX-Signature': hmac.new(key.encode(), canonical.encode(), hashlib.sha256).hexdigest()}
    headers.update(extra or {})
    return body, headers


def test_full_app_dry_run_has_zero_database_access_and_no_session(registration_app):
    app, database = registration_app
    body, headers = signed()
    result = app.test_client().post(PATH, data=body, headers=headers)
    assert result.status_code == 200
    assert result.json['protocol'] == 'ax-registration-v1'
    assert result.json['authenticated'] is True
    assert result.json['dryRun'] is True and result.json['persisted'] is False
    assert database.calls == []
    assert not result.headers.get('Set-Cookie')


def test_disabled_endpoint_never_touches_database(registration_app):
    app, database = registration_app
    app.config['AX_REGISTRATION_ENABLED'] = False
    body, headers = signed()
    assert app.test_client().post(PATH, data=body, headers=headers).status_code == 503
    assert database.calls == []


@pytest.mark.parametrize('headers', [{}, {'Authorization': 'Bearer ptsq_' + 'a' * 43},
                                      {'X-CSRF-Token': 'browser-token'}])
def test_no_browser_or_personal_key_fallback(registration_app, headers):
    app, database = registration_app
    response = app.test_client().post(PATH, json={'dryRun': True}, headers=headers)
    assert response.status_code == 401
    assert database.calls == []


def test_signed_dry_run_cannot_be_changed_into_write(registration_app):
    app, database = registration_app
    body, headers = signed()
    changed = body.replace(b'"dryRun":true', b'"dryRun":false')
    assert app.test_client().post(PATH, data=changed, headers=headers).status_code == 401
    assert database.calls == []


def test_registration_credentials_do_not_authorize_existing_api(registration_app):
    app, database = registration_app
    body, headers = signed()
    client = app.test_client()
    for path in ('/api/tools', '/api/local-tokens', '/api/ax-workspace/registrations-extra'):
        response = client.post(path, data=body, headers=headers)
        assert response.status_code in (401, 403, 404)
    assert all(call[0] != 'update_one' for call in database.calls)


def test_anonymous_existing_api_and_health_unchanged(registration_app):
    app, database = registration_app
    client = app.test_client()
    response = client.get('/api/bootstrap')
    assert response.status_code == 401 and 'login' in response.json
    assert client.get('/health').json['status'] == 'ok'
    assert all(call[0] != 'update_one' for call in database.calls)


@pytest.mark.parametrize('method', ['GET', 'HEAD', 'OPTIONS', 'DELETE', 'PUT'])
def test_other_methods_do_not_bypass_auth(registration_app, method):
    app, database = registration_app
    body, headers = signed()
    response = app.test_client().open(PATH, method=method, data=body, headers=headers)
    assert response.status_code in (401, 403, 405)
    assert all(call[0] != 'update_one' for call in database.calls)


def test_mongo_write_is_scoped_and_idempotent_per_employee_version(registration_app):
    app, database = registration_app
    client = app.test_client()
    for employee in (' 123 ', '123'):
        body, headers = signed({'schema': 1, 'dryRun': False, 'employeeId': employee,
                                'version': '0.23.45', 'event': 'initial_install'})
        assert client.post(PATH, data=body, headers=headers).status_code in (200, 201)
    collection = database.collections['ax_workspace_version_users']
    assert len(collection.rows) == 1
    row = next(iter(collection.rows.values()))
    assert row['employeeId'] == '123' and row['version'] == '0.23.45'
    assert all(name in ('migrations', 'ax_workspace_version_users') for _, name in database.calls)


def test_config_uses_private_file_environment_and_disabled_default(monkeypatch, tmp_path):
    monkeypatch.setattr(config, 'BASE', tmp_path)
    for name in ('PTAI_AX_REGISTRATION_ENABLED', 'PTAI_AX_REGISTRATION_KEY', 'PTAI_AX_REGISTRATION_COLLECTION'):
        monkeypatch.delenv(name, raising=False)
    default = config.settings()
    assert default['AX_REGISTRATION_ENABLED'] is False and default['AX_REGISTRATION_KEY'] == ''
    (tmp_path / 'runtime_config.py').write_text(
        "PTAI_AX_REGISTRATION_ENABLED = True\nPTAI_AX_REGISTRATION_KEY = '" + KEY + "'\n"
        "PTAI_AX_REGISTRATION_COLLECTION = 'ax_workspace_fixture'\n", encoding='utf-8')
    assert config.settings()['AX_REGISTRATION_ENABLED'] is True
    assert config.settings()['AX_REGISTRATION_KEY'] == KEY
    monkeypatch.setenv('PTAI_AX_REGISTRATION_KEY', KEY + 'override')
    assert config.settings()['AX_REGISTRATION_KEY'] == KEY + 'override'
