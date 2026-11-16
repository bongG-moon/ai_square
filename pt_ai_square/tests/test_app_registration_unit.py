"""Self-contained registration route checks: no real server or database."""
import hashlib
import hmac
import json
import time
import uuid
from contextlib import contextmanager
from types import SimpleNamespace

import pytest
from flask import Flask
from pymongo.errors import DuplicateKeyError, OperationFailure

from pt_ai_square.backend import app_registrations as registrations


KEY = 'unit-test-only-registration-key-do-not-deploy'


@pytest.fixture
def isolated(monkeypatch):
    app = Flask(__name__)
    app.config.update(TESTING=True, DATA_MODE='mongodb', AX_REGISTRATION_ENABLED=True,
                      AX_REGISTRATION_KEY=KEY,
                      AX_REGISTRATION_COLLECTION='ax_workspace_version_users')
    app.register_blueprint(registrations.app_registrations)
    calls = []

    def no_database():
        calls.append('database')
        raise AssertionError('Dry-run/authentication may not access a database')

    monkeypatch.setattr(registrations, 'db', no_database)
    return app, app.test_client(), calls


def body(**changes):
    value = dict(schema=1, dryRun=True, employeeId=' 00123 ',
                 version='0.23.45', event='initial_install')
    value.update(changes)
    return json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode('utf-8')


def headers(raw, *, stamp=None, nonce=None, key=KEY):
    stamp = str(int(time.time()) if stamp is None else stamp)
    nonce = nonce or uuid.uuid4().hex
    canonical = '\n'.join(('AX-REGISTRATION-V1', 'POST', registrations.PATH,
                            stamp, nonce, hashlib.sha256(raw).hexdigest()))
    signature = hmac.new(key.encode(), canonical.encode('ascii'), hashlib.sha256).hexdigest()
    return {'Content-Type': 'application/json', 'X-AX-Timestamp': stamp,
            'X-AX-Nonce': nonce, 'X-AX-Signature': signature}


def send(client, raw=None, **changes):
    raw = body(**changes) if raw is None else raw
    return client.post(registrations.PATH, data=raw, headers=headers(raw))


def test_dry_run_authenticates_without_touching_database(isolated):
    _, client, calls = isolated
    response = send(client)
    assert response.status_code == 200
    assert response.json == dict(service='P&T AI SQUARE', protocol='ax-registration-v1',
                                 status='ok', dryRun=True, persisted=False,
                                 authenticated=True, version='0.23.45')
    assert response.headers['Cache-Control'] == 'no-store'
    assert 'Set-Cookie' not in response.headers
    assert not calls


def test_dry_run_does_not_enter_database_timeout_context(isolated, monkeypatch):
    _, client, calls = isolated

    def no_context(*args):
        raise AssertionError('Dry-run must not enter a DB timeout context')

    monkeypatch.setattr(registrations, 'mongo_timeout', no_context)
    assert send(client).status_code == 200
    assert not calls


@pytest.mark.parametrize('settings', [
    {'AX_REGISTRATION_ENABLED': False}, {'AX_REGISTRATION_ENABLED': 'true'},
    {'AX_REGISTRATION_KEY': ''}, {'AX_REGISTRATION_KEY': 'short'},
    {'AX_REGISTRATION_KEY': 'x' * 257}, {'DATA_MODE': 'dummy'},
    {'AX_REGISTRATION_COLLECTION': 'users'},
    {'AX_REGISTRATION_COLLECTION': 'ax_workspace_$unsafe'},
])
def test_fail_closed_configuration(isolated, settings):
    app, client, calls = isolated
    app.config.update(settings)
    response = send(client)
    assert response.status_code == 503
    assert response.json['errorCode'] == 'registration_unavailable'
    assert not calls


def test_cookie_and_personal_bearer_do_not_authenticate(isolated):
    _, client, calls = isolated
    client.set_cookie('pt_ai_square_session', 'not-a-machine-credential')
    response = client.post(registrations.PATH, data=body(),
                           headers={'Content-Type': 'application/json',
                                    'Authorization': 'Bearer ptsq_' + 'A' * 43})
    assert response.status_code == 401
    assert not calls


@pytest.mark.parametrize('offset', [-301, 301])
def test_timestamp_window(isolated, offset):
    _, client, calls = isolated
    raw = body()
    response = client.post(registrations.PATH, data=raw,
                           headers=headers(raw, stamp=int(time.time()) + offset))
    assert response.status_code == 401
    assert response.json['errorCode'] == 'expired_authentication'
    assert not calls


def test_signature_covers_exact_body_and_rejects_wrong_key(isolated):
    _, client, calls = isolated
    raw = body()
    wrong = client.post(registrations.PATH, data=raw,
                        headers=headers(raw, key='different-test-only-key-never-deploy'))
    changed = client.post(registrations.PATH, data=raw + b' ', headers=headers(raw))
    assert wrong.status_code == changed.status_code == 401
    assert not calls


def test_replayed_nonce_rejected_without_database(isolated):
    _, client, calls = isolated
    raw = body()
    signed = headers(raw)
    assert client.post(registrations.PATH, data=raw, headers=signed).status_code == 200
    duplicate = client.post(registrations.PATH, data=raw, headers=signed)
    assert duplicate.status_code == 409
    assert duplicate.json['errorCode'] == 'replayed_request'
    assert not calls


def test_bounded_cache_does_not_evict_live_nonces(isolated, monkeypatch):
    _, client, calls = isolated
    monkeypatch.setattr(registrations, 'MAX_NONCES', 1)
    raw = body()
    first = headers(raw)
    assert client.post(registrations.PATH, data=raw, headers=first).status_code == 200
    assert send(client).status_code == 429
    assert client.post(registrations.PATH, data=raw, headers=first).status_code == 409
    assert not calls


def test_expired_nonce_entries_are_removed(monkeypatch):
    clock = [1.0]
    monkeypatch.setattr(registrations.time, 'monotonic', lambda: clock[0])
    cache = registrations.ReplayWindow()
    assert cache.admit('key', 'nonce') == 'accepted'
    assert cache.admit('key', 'nonce') == 'replayed'
    clock[0] += registrations.WINDOW_SECONDS * 2 + 1
    assert cache.admit('key', 'nonce') == 'accepted'
    assert len(cache.entries) == 1


@pytest.mark.parametrize('changes', [
    {'schema': True}, {'schema': 2}, {'dryRun': 'true'},
    {'employeeId': ''}, {'employeeId': '   '}, {'employeeId': 12345},
    {'employeeId': '123456789'}, {'version': '01.23.45'},
    {'version': '0.23'}, {'version': '0.23.45-beta'},
    {'event': 'copied_portable'}, {'previousVersion': '0.23.44'},
    {'event': 'app_update', 'previousVersion': 'unknown'}, {'extra': 'not accepted'},
])
def test_invalid_payloads_are_not_recorded(isolated, changes):
    _, client, calls = isolated
    response = send(client, **changes)
    assert response.status_code == 400
    assert response.json['persisted'] is False
    assert not calls


@pytest.mark.parametrize('raw', [
    b'{"schema":1,"schema":1}', b'{"schema":NaN}', b'[1,2,3]', b'{bad',
    b'\xff', b'{"schema":1,"dryRun":true,"employeeId":"1","version":"0.23.45","event":"initial_install","x":{"a":1,"a":2}}',
])
def test_duplicate_or_invalid_json_fails_without_database(isolated, raw):
    _, client, calls = isolated
    assert send(client, raw).status_code == 400
    assert not calls


def test_independent_body_and_media_limits(isolated):
    _, client, calls = isolated
    raw = b' ' * (registrations.MAX_BODY + 1)
    assert send(client, raw).status_code == 413
    assert client.post(registrations.PATH, data=body(), content_type='text/plain').status_code == 415
    signed = headers(body())
    signed['Content-Encoding'] = 'gzip'
    assert client.post(registrations.PATH, data=body(), headers=signed).status_code == 415
    assert not calls


def test_only_explicit_post_is_supported(isolated):
    _, client, calls = isolated
    assert client.get(registrations.PATH).status_code == 405
    assert client.options(registrations.PATH).status_code == 405
    assert not calls


class MemoryCollection:
    def __init__(self):
        self.rows = {}
        self.calls = []

    def update_one(self, query, update, *, upsert):
        self.calls.append((query, update, upsert))
        assert upsert is True and set(update) == {'$setOnInsert'}
        key = query['_id']
        if key in self.rows:
            return SimpleNamespace(upserted_id=None)
        self.rows[key] = dict(update['$setOnInsert'])
        return SimpleNamespace(upserted_id=key)

    def find_one(self, query, projection=None):
        return {'_id': query['_id']} if query['_id'] in self.rows else None


class MemoryDatabase:
    def __init__(self, *, migration=False):
        self.collection = MemoryCollection()
        self.migrations = SimpleNamespace(find_one=lambda *a: {'_id': 1} if migration else None)

    def __getitem__(self, name):
        assert name == 'ax_workspace_version_users'
        return self.collection


def test_live_registration_deduplicates_employee_and_version(isolated, monkeypatch):
    _, client, _ = isolated
    database = MemoryDatabase()
    monkeypatch.setattr(registrations, 'db', lambda: database)
    first = send(client, dryRun=False)
    second = send(client, dryRun=False, employeeId='00123')
    later = send(client, dryRun=False, event='app_update', version='0.23.46', previousVersion='0.23.45')
    assert first.status_code == later.status_code == 201
    assert first.json['persisted'] is True and first.json['duplicate'] is False
    assert second.status_code == 200 and second.json['duplicate'] is True
    assert len(database.collection.rows) == 2
    original = next(row for row in database.collection.rows.values() if row['version'] == '0.23.45')
    assert original['employeeId'] == '00123'
    assert original['event'] == 'initial_install'
    assert original['registeredAt'].tzinfo is not None


def test_live_operations_have_one_bounded_request_deadline(isolated, monkeypatch):
    _, client, _ = isolated
    database = MemoryDatabase()
    entered = []
    active = []

    @contextmanager
    def limited(seconds):
        entered.append(seconds)
        active.append(True)
        try:
            yield
        finally:
            active.pop()

    def bounded_db():
        assert active == [True]
        return database

    monkeypatch.setattr(registrations, 'mongo_timeout', limited)
    monkeypatch.setattr(registrations, 'db', bounded_db)
    assert send(client, dryRun=False).status_code == 201
    assert entered == [3.0]
    assert not active


@pytest.mark.parametrize('employee', ['A B', '가나다라마바 사', 'a\nb', '00000000'])
def test_employee_trim_only_no_numeric_or_internal_normalization(isolated, monkeypatch, employee):
    _, client, _ = isolated
    database = MemoryDatabase()
    monkeypatch.setattr(registrations, 'db', lambda: database)
    response = send(client, dryRun=False, employeeId=' ' + employee + ' ')
    assert response.status_code == 201
    assert next(iter(database.collection.rows.values()))['employeeId'] == employee


def test_live_write_honors_existing_migration_guard(isolated, monkeypatch):
    _, client, _ = isolated
    database = MemoryDatabase(migration=True)
    monkeypatch.setattr(registrations, 'db', lambda: database)
    response = send(client, dryRun=False)
    assert response.status_code == 503 and response.json['errorCode'] == 'migration_in_progress'
    assert not database.collection.calls


def test_database_error_does_not_expose_document_or_claim_no_write(isolated, monkeypatch):
    _, client, _ = isolated
    database = MemoryDatabase()

    def failed(*args, **kwargs):
        raise OperationFailure('do-not-expose MongoDB-secret-and-employee', 101)

    database.collection.update_one = failed
    monkeypatch.setattr(registrations, 'db', lambda: database)
    response = send(client, dryRun=False)
    assert response.status_code == 503 and response.json['persisted'] is None
    assert 'do-not-expose' not in response.get_data(as_text=True)


def test_unacknowledged_write_never_claims_persisted(isolated, monkeypatch):
    _, client, _ = isolated
    database = MemoryDatabase()
    database.collection.update_one = lambda *a, **k: SimpleNamespace(acknowledged=False)
    monkeypatch.setattr(registrations, 'db', lambda: database)
    response = send(client, dryRun=False)
    assert response.status_code == 503
    assert response.json['errorCode'] == 'database_unacknowledged'
    assert response.json['persisted'] is None


def test_duplicate_key_race_requires_matching_id(isolated, monkeypatch):
    _, client, _ = isolated
    database = MemoryDatabase()
    monkeypatch.setattr(registrations, 'db', lambda: database)
    assert send(client, dryRun=False).status_code == 201

    def race(*args, **kwargs):
        raise DuplicateKeyError('unit-test-only duplicate')

    database.collection.update_one = race
    response = send(client, dryRun=False)
    assert response.status_code == 200 and response.json['duplicate'] is True
    response = send(client, dryRun=False, employeeId='another')
    assert response.status_code == 503 and response.json['persisted'] is None
