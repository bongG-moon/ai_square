"""Environment > private Python file > defaults, matching the reference Portal."""
import os
import runpy
from pathlib import Path
from urllib.parse import urlsplit

BASE = Path(__file__).resolve().parent

def employee_photo_base_url(value):
    """Validate the operator-owned image directory, never a browser input."""
    value = str(value or '').strip()
    if not value:
        return ''
    try:
        parsed = urlsplit(value)
        valid = (parsed.scheme in {'http', 'https'} and bool(parsed.hostname)
                 and parsed.username is None and parsed.password is None
                 and not parsed.query and not parsed.fragment
                 and not any(character.isspace() or ord(character) < 32 for character in value)
                 and '\\' not in value)
        parsed.port  # Also reject malformed or out-of-range port numbers.
    except ValueError:
        valid = False
    if not valid:
        raise ValueError('PTAI_EMPLOYEE_PHOTO_BASE_URL에는 계정·쿼리·조각이 없는 HTTP(S) 사진 폴더 주소를 입력하세요.')
    return value.rstrip('/') + '/'

def settings():
    path = BASE / 'runtime_config.py'
    try: private = runpy.run_path(str(path)) if path.exists() else {}
    except Exception: raise ValueError('runtime_config.py의 Python 문법과 설정값을 확인하세요.') from None
    mapping=private.get('SETTINGS',{})
    if not isinstance(mapping,dict): raise ValueError('runtime_config.py의 SETTINGS는 dict 형식이어야 합니다.')
    private={**mapping,**{k:v for k,v in private.items() if k.isupper()}}
    def get(name, default=''):
        return os.environ.get('PTAI_' + name) or private.get('PTAI_' + name, default)
    mode = str(get('AUTH_MODE', 'mock')).lower()
    if mode not in {'sso', 'mock'}:
        raise ValueError('PTAI_AUTH_MODE는 sso 또는 mock만 지원합니다. local 로그인 모드는 제거되었습니다.')
    def named(name, default=''):
        return os.environ.get(name) or private.get(name, default)
    def boolean(name, default=False):
        value=get(name, default)
        if isinstance(value,bool): return value
        if isinstance(value,str) and value.strip().lower() in {'true','false'}:
            return value.strip().lower()=='true'
        raise ValueError('PTAI_'+name+'는 True 또는 False로 설정하세요.')
    backend='mongodb'
    return dict(HOST=str(get('HOST','127.0.0.1')),PORT=int(get('PORT',5080)),ACTIVITY_BACKEND=backend,
                PUBLIC_URL=str(get('PUBLIC_URL','')).strip(),
                EMPLOYEE_PHOTO_BASE_URL=employee_photo_base_url(get('EMPLOYEE_PHOTO_BASE_URL','')),
                DATA_MODE=str(get('DATA_MODE','mongodb')).strip().lower(),
                MONGODB_URI=str(named('MONGODB_URI','')).strip(),
                MONGODB_DATABASE=str(named('MONGODB_DATABASE','pt_ai_square')),
                ACTIVITY_COLLECTION=str(get('ACTIVITY_COLLECTION','square_activity_events')),
                MONGODB_TIMEOUT_MS=int(get('MONGODB_TIMEOUT_MS',3000)),
                MONGODB_RETRY_WRITES=boolean('MONGODB_RETRY_WRITES',False),
                AX_REGISTRATION_ENABLED=boolean('AX_REGISTRATION_ENABLED',False),
                AX_REGISTRATION_KEY=str(get('AX_REGISTRATION_KEY','')),
                AX_REGISTRATION_COLLECTION=str(get('AX_REGISTRATION_COLLECTION','ax_workspace_version_users')).strip(),
                AUTH_MODE=mode, DATA_DIR=str(get('DATA_DIR', BASE / 'instance')),
                SECRET_KEY=str(get('SECRET_KEY')), ADMIN_IDS=str(get('ADMIN_IDS', '')),
                SESSION_COOKIE_NAME=str(get('SESSION_COOKIE_NAME','pt_ai_square_session')),
                MOCK_USER=str(get('MOCK_USER','1000001')), MOCK_NAME=str(get('MOCK_NAME','개발 사용자')),
                MOCK_ADMIN=str(get('MOCK_ADMIN','false')).lower()=='true',
                SESSION_COOKIE_SECURE=str(get('COOKIE_SECURE','true' if mode=='sso' else 'false')).lower()=='true',
                MAX_CONTENT_LENGTH=int(get('MAX_UPLOAD_MB',128))*1024*1024,
                STORAGE_QUOTA=int(get('STORAGE_QUOTA_MB',5120))*1024*1024,
                STORAGE_RESERVE=int(get('STORAGE_RESERVE_MB',1024))*1024*1024)
