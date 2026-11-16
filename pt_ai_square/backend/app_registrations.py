"""Narrow, machine-authenticated Workspace version registration on this app.

The diagnostic POST never opens a database collection. Authentication and replay
admission are process-local and bounded; no scheduler, listeners or workers are
started here. A signed request is not proof of the employee's real identity.
"""
import hashlib
import hmac
import json
import re
import threading
import time
from collections import OrderedDict
from datetime import datetime, timezone

from flask import Blueprint, current_app, jsonify, request
from pymongo import timeout as mongo_timeout
from pymongo.errors import DuplicateKeyError, PyMongoError

from .storage import db


app_registrations = Blueprint('app_registrations', __name__)
PATH = '/api/ax-workspace/registrations'
PROTOCOL = 'ax-registration-v1'
MAX_BODY = 4096
WINDOW_SECONDS = 300
MAX_NONCES = 4096
LIVE_TIMEOUT_SECONDS = 3.0
VERSION = re.compile(r'(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})\.(?:0|[1-9][0-9]{0,5})\Z')
COLLECTION = re.compile(r'ax_workspace_[A-Za-z0-9_-]{1,80}\Z')


class ReplayWindow:
    """Reject replays without evicting still-live entries when at capacity."""
    def __init__(self):
        self.lock = threading.Lock()
        self.entries = OrderedDict()

    def admit(self, key_id, nonce):
        now = time.monotonic()
        with self.lock:
            while self.entries and next(iter(self.entries.values())) <= now:
                self.entries.popitem(last=False)
            item = (key_id, nonce)
            if item in self.entries:
                return 'replayed'
            if len(self.entries) >= MAX_NONCES:
                return 'capacity'
            # A timestamp up to five minutes in the future is accepted, and can
            # remain within the clock window for ten minutes from admission.
            self.entries[item] = now + WINDOW_SECONDS * 2
            return 'accepted'


def _reply(payload, status=200):
    response = jsonify(service='P&T AI SQUARE', protocol=PROTOCOL, **payload)
    response.status_code = status
    response.headers['Cache-Control'] = 'no-store'
    return response


def _error(code, message, status, *, persisted=False):
    return _reply(dict(status='error', errorCode=code, error=message,
                       persisted=persisted), status)


def _configuration():
    enabled = current_app.config.get('AX_REGISTRATION_ENABLED') is True
    key = current_app.config.get('AX_REGISTRATION_KEY', '')
    collection = current_app.config.get('AX_REGISTRATION_COLLECTION',
                                        'ax_workspace_version_users')
    valid = (current_app.config.get('DATA_MODE') == 'mongodb'
             and isinstance(key, str) and 32 <= len(key) <= 256
             and isinstance(collection, str) and COLLECTION.fullmatch(collection))
    try:
        encoded = key.encode('utf-8') if isinstance(key, str) else b''
    except UnicodeError:
        valid, encoded = False, b''
    return bool(enabled and valid), encoded, collection


def _body():
    if request.mimetype != 'application/json' or request.content_encoding not in (None, '', 'identity'):
        return None, _error('invalid_content_type', 'JSON 형식으로 요청해 주세요.', 415)
    if request.content_length is not None and request.content_length > MAX_BODY:
        return None, _error('body_too_large', '요청 정보는 4KB 이내여야 합니다.', 413)
    # Do not use get_data() here: the browser upload limit is intentionally much
    # larger, whereas a chunked machine request must remain independently bounded.
    raw = request.stream.read(MAX_BODY + 1)
    if len(raw) > MAX_BODY:
        return None, _error('body_too_large', '요청 정보는 4KB 이내여야 합니다.', 413)
    return raw, None


def _authenticate(raw, key):
    timestamp = request.headers.get('X-AX-Timestamp', '')
    nonce = request.headers.get('X-AX-Nonce', '')
    signature = request.headers.get('X-AX-Signature', '')
    if (not re.fullmatch(r'(?:0|[1-9][0-9]{0,11})', timestamp)
            or not re.fullmatch(r'[0-9a-f]{32}', nonce)
            or not re.fullmatch(r'[0-9a-f]{64}', signature)):
        return _error('invalid_authentication', '집계 전용 요청 인증을 확인해 주세요.', 401)
    if abs(time.time() - int(timestamp)) > WINDOW_SECONDS:
        return _error('expired_authentication', 'PC와 서버 시간을 확인한 뒤 새 요청으로 점검해 주세요.', 401)
    canonical = '\n'.join(('AX-REGISTRATION-V1', 'POST', PATH,
                           timestamp, nonce, hashlib.sha256(raw).hexdigest()))
    expected = hmac.new(key, canonical.encode('ascii'), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, signature):
        return _error('invalid_authentication', '집계 전용 요청 인증을 확인해 주세요.', 401)
    replay = current_app.extensions.setdefault('ax_registration_replay', ReplayWindow())
    admitted = replay.admit(hashlib.sha256(key).hexdigest(), nonce)
    if admitted == 'replayed':
        return _error('replayed_request', '이미 처리한 인증 요청입니다. 새 요청으로 점검해 주세요.', 409)
    if admitted == 'capacity':
        return _error('request_capacity', '집계 요청이 많습니다. 잠시 후 새 요청으로 점검해 주세요.', 429)
    return None


def _decode(raw):
    def unique(pairs):
        value = {}
        for key, item in pairs:
            if key in value:
                raise ValueError()
            value[key] = item
        return value

    def invalid_constant(_):
        raise ValueError()

    try:
        value = json.loads(raw.decode('utf-8'), object_pairs_hook=unique,
                           parse_constant=invalid_constant)
    except (ValueError, UnicodeError, RecursionError):
        return None, _error('invalid_json', '요청 JSON 형식을 확인해 주세요.', 400)
    if (not isinstance(value, dict)
            or set(value) - {'schema', 'dryRun', 'employeeId', 'version', 'previousVersion', 'event'}
            or type(value.get('schema')) is not int or value['schema'] != 1
            or type(value.get('dryRun')) is not bool):
        return None, _error('invalid_schema', '요청 규격과 dryRun 값을 확인해 주세요.', 400)
    employee = value.get('employeeId')
    version = value.get('version')
    event = value.get('event')
    previous = value.get('previousVersion')
    if not isinstance(employee, str) or not 1 <= len(employee.strip()) <= 8:
        return None, _error('invalid_employee', '사번은 앞뒤 공백을 제외하고 1~8자로 입력해 주세요.', 400)
    if not isinstance(version, str) or not VERSION.fullmatch(version):
        return None, _error('invalid_version', '버전은 0.23.45처럼 숫자 세 부분으로 입력해 주세요.', 400)
    if event not in ('initial_install', 'app_update'):
        return None, _error('invalid_event', '최초 설치 또는 앱 내 업데이트 구분을 확인해 주세요.', 400)
    if 'previousVersion' in value and (event != 'app_update' or not isinstance(previous, str)
                                      or not VERSION.fullmatch(previous)):
        return None, _error('invalid_previous_version', '이전 버전은 앱 내 업데이트 요청에서만 입력해 주세요.', 400)
    return dict(employeeId=employee.strip(), version=version, previousVersion=previous,
                event=event, dryRun=value['dryRun']), None


@app_registrations.route(PATH, methods=['POST'], provide_automatic_options=False)
def register():
    configured, key, collection_name = _configuration()
    if not configured:
        return _error('registration_unavailable', '집계 API가 설정되지 않았습니다. 운영자 설정을 확인해 주세요.', 503)
    raw, failure = _body()
    if failure is not None:
        return failure
    failure = _authenticate(raw, key)
    if failure is not None:
        return failure
    value, failure = _decode(raw)
    if failure is not None:
        return failure
    if value['dryRun']:
        # Deliberately before db(), migration checks, collection access, writes,
        # index creation, audit hooks or personal-token/user lookups.
        return _reply(dict(status='ok', dryRun=True, persisted=False,
                           authenticated=True, version=value['version']))
    try:
        # Restrict only this short request's Mongo operations, including pool
        # checkout and migration read. Do not change shared client settings.
        with mongo_timeout(LIVE_TIMEOUT_SECONDS):
            database = db()
            if database.migrations.find_one({'state': 'running'}, {'_id': 1}):
                return _error('migration_in_progress', '데이터 이전 중입니다. 이전 완료 후 다시 요청해 주세요.', 503)
            identity = hashlib.sha256(json.dumps([value['employeeId'], value['version']],
                                                 ensure_ascii=True, separators=(',', ':')).encode('ascii')).hexdigest()
            collection = database[collection_name]
            document = {key: value[key] for key in ('employeeId', 'version', 'previousVersion', 'event')}
            document['registeredAt'] = datetime.now(timezone.utc)
            try:
                result = collection.update_one({'_id': identity}, {'$setOnInsert': document}, upsert=True)
                if not getattr(result, 'acknowledged', True):
                    return _error('database_unacknowledged', '집계 저장 확인을 받지 못했습니다. DB 쓰기 확인 설정을 점검해 주세요.',
                                  503, persisted=None)
                created = result.upserted_id is not None
            except DuplicateKeyError:
                # Concurrent first registration may race on _id. Do not mask an
                # unrelated operator-added unique constraint as a valid duplicate.
                if not collection.find_one({'_id': identity}, {'_id': 1}):
                    raise
                created = False
        return _reply(dict(status='ok', dryRun=False, persisted=True,
                           authenticated=True, duplicate=not created,
                           version=value['version']), 201 if created else 200)
    except (PyMongoError, ValueError, UnicodeError):
        # An ACK can be lost after a successful write. Do not claim the row is
        # absent, expose exception/document text, or retry automatically.
        return _error('database_unavailable', '집계 저장 결과를 확인하지 못했습니다. 서버 상태를 확인해 주세요.',
                      503, persisted=None)
