# AX Workspace 설치 및 업데이트 집계 API

기존 P&T AI SQUARE 웹 서버의 같은 Flask 앱과 같은 포트에 `POST /api/ax-workspace/registrations`를 추가합니다. HTTP 운영 주소를 그대로 사용합니다. 별도 웹 서버, 포트, 실행 명령과 백그라운드 감시는 추가하지 않습니다.

이번 구현 범위는 웹 API와 저장 없는 POST 점검입니다. AX Workspace 앱의 사번 입력창, 로컬 사번 보관과 설치/업데이트 완료 이벤트 연결은 이 API를 사용하는 후속 앱 작업입니다.

## 1. 웹 코드 반영

서버를 실행하는 담당자가 운영 폴더를 백업한 뒤 아래 파일을 반영합니다. 패치 ZIP의 `web-overlay` 내용은 기존 `index.py`와 `web_main.py`가 있는 웹 폴더를 기준으로 덮어씁니다.

- `__init__.py`
- `config.py`
- `backend/auth.py`
- `backend/app_registrations.py` (신규)
- `runtime_config.example.py` (참고용)
- `docs/APP_REGISTRATION_API.md` (운영 안내)

실제 **`runtime_config.py`, 업로드 폴더와 MongoDB 데이터는 보존**합니다. `index.py`, 회사 실행기, 기존 포트와 로그인 SDK는 변경하지 않습니다. 서버는 코드를 반영하고 설정을 저장한 뒤 기존 방식으로 재시작합니다.

API는 기본적으로 꺼져 있습니다. 코드를 올린 것만으로 설치/업데이트 자료를 자동 수집하지 않습니다.

## 2. 등록 전용 비밀키 설정

운영 담당자의 PC 또는 서버에서 아래 명령으로 무작위 키를 한 번 생성합니다.

```shell
python -c "import secrets; print(secrets.token_hex(32))"
```

생성한 값을 운영 서버의 **기존 `runtime_config.py`**에 아래처럼 설정합니다. 실제 키를 공개 ZIP, Git이나 대화에 올리지 않습니다. 예제의 설명 문장은 실제 키로 바꿔야 합니다.

```python
PTAI_AX_REGISTRATION_ENABLED = True
PTAI_AX_REGISTRATION_KEY = '여기에 직접 생성한 전용 키 입력'
PTAI_AX_REGISTRATION_COLLECTION = 'ax_workspace_version_users'
```

프로세스 환경변수에 동일한 이름으로 설정해도 됩니다. 환경변수가 파일보다 우선하며 `.env` 파일은 자동으로 읽지 않습니다.

기존 `MONGODB_URI`와 `MONGODB_DATABASE`를 그대로 재사용합니다. 컬렉션 이름만 집계용으로 지정합니다. 기존 사용자나 도구 컬렉션을 잘못 지정하지 않도록 이름은 `ax_workspace_`로 시작하고 뒤에는 영문, 숫자, `_`, `-` 1~80자를 사용합니다.

전용 키는 32~256자이며 서버와 점검 파일에 같은 값을 사용합니다. 기존 웹의 개인 KEY, 사번이나 MongoDB 비밀번호와 다른 값입니다. 키가 없거나 API가 꺼져 있으면 503을 반환하고 DB에는 접근하지 않습니다.

## 3. 사내 PC에서 DB 저장 없는 POST 시험

Python 3.8 이상과 `ai_square_connection_check.py` 파일 하나만 필요합니다. 추가 패키지는 설치하지 않습니다.

웹 저장소에는 같은 파일을 `scripts/ai_square_connection_check.py`로 포함합니다. 이 파일을 사내 점검 PC에 복사해 사용해도 됩니다. 별도 점검 도구 저장소의 원본은 `workspace_local/scripts/test-lab/square-connectivity-check/ai_square_connection_check.py`이며 이번 반영에서 두 파일의 바이트 일치를 확인합니다.

```shell
python ai_square_connection_check.py --post-test --report post_result.json
```

1. 평소 사용하는 P&T AI SQUARE 기본 웹 주소를 입력합니다. `http://`와 기존 포트, 하위 경로를 그대로 포함합니다.
2. 운영 서버에 설정한 집계 전용 키를 입력합니다. 키는 콘솔에 표시되지 않습니다.
3. 결과에서 **`post_test_ok`**, HTTP 200과 **DB 저장 없음**을 확인합니다.

주소를 명령에 직접 넣을 수도 있습니다.

```shell
python ai_square_connection_check.py --post-test --url "http://웹주소:기존포트" --report post_result.json
```

이 시험은 합성 사번 `TEST`, 버전 `0.0.0`, `dryRun=true`인 POST 한 번만 전송합니다. 실제 사번은 묻지 않고 실제 저장으로 전환하는 옵션도 없습니다. 기본 GET 점검을 먼저 보내거나 로그인 화면을 따라가지 않습니다.

서버는 이 요청의 서명과 형식만 확인하고 응답합니다. MongoDB 연결 함수, 사용자 조회, 데이터 이전 조회, 컬렉션 생성, 인덱스 생성과 문서 쓰기는 호출하지 않습니다. 브라우저 로그인, 개인 KEY와 CSRF 토큰으로 대체 인증하지 않습니다. 웹/회사 앞단의 일반 접속 로그는 남을 수 있습니다.

`post_result.json`은 점검 PC에 저장하는 로컬 결과 파일입니다. 키 원문, 서명, 전송 본문과 사번은 결과에 포함하지 않습니다. `--report`를 생략하면 콘솔에만 결과를 표시합니다.

자동화 환경은 점검 프로세스의 `AX_REGISTRATION_KEY` 환경변수로 키를 전달할 수 있습니다. 명령줄에 키를 넣는 옵션은 없습니다. 키를 숨길 수 없는 입력 환경에서는 평문 입력으로 전환하지 않고 종료합니다.

기존 GET 점검은 `python ai_square_connection_check.py`로 그대로 실행합니다. GET은 기본 접근과 웹의 MongoDB ping만 확인하며 집계 POST 인증을 검사하지 않습니다.

## 4. 응답 해석

| 결과 | 의미와 조치 |
|---|---|
| `post_test_ok`, HTTP 200 | 웹 경로 도달, 등록 전용 인증과 저장 없는 POST 처리가 확인됨 |
| 401 | 서버와 점검 키가 같은지, PC/서버 시간이 5분 이상 차이 나지 않는지 확인 |
| 403 또는 로그인 화면/이동 응답 | 회사 앞단 또는 웹 접근 제한 확인. 코드만으로 차단 위치를 단정하지 않음 |
| 404 | 패치 반영, 웹 재시작, 기본 주소와 하위 경로 확인 |
| 409 | 같은 인증 요청 재사용. 새 점검은 새 nonce로 요청함 |
| 429 | 서버의 제한된 인증 요청 메모리가 찬 상태. 잠시 후 새 점검 |
| 503 | API 활성화, 전용 키, 컬렉션 설정과 데이터 모드 확인 |
| HTML 또는 예상 밖 JSON | HTTP 200이어도 성공 판정하지 않음. 실제 새 API가 응답하는지 확인 |

성공 응답에는 `service=P&T AI SQUARE`, `protocol=ax-registration-v1`, `status=ok`, `authenticated=true`, `dryRun=true`, `persisted=false`가 모두 있어야 합니다. 이 시험은 실제 DB 쓰기 권한과 앱 업데이트 이벤트까지 확인하는 시험이 아닙니다.

### 재시작 후에도 503인 경우

점검 도구 1.1.1 이상은 서버 JSON의 서비스명, 프로토콜, 오류 상태가 일치할 때만 허용된 `serverErrorCode`를 결과에 표시합니다. `registration_unavailable`이면 이 집계 API가 설정을 유효하게 읽지 못한 상태입니다. 오류 코드가 없거나 `server_error`이면 앞단 응답, 다른 서비스 또는 불명확한 응답일 수 있으므로 설정 오류로 단정하지 않습니다. 서버 오류 전문이나 비밀키는 결과에 복사하지 않습니다.

웹 서버의 실제 운영 폴더에서 다음 명령을 실행하면 비밀값을 출력하지 않고 설정을 확인할 수 있습니다. `check_app_registration_config.py`는 웹 저장소의 `scripts` 폴더에 있습니다.

```shell
python scripts/check_app_registration_config.py --config runtime_config.py --json
```

다른 곳에 점검 파일을 저장했다면 `python check_app_registration_config.py --config "실제웹폴더/runtime_config.py" --json`처럼 실제 설정 파일을 지정합니다. 파일의 리터럴 값과 현재 프로세스 환경변수만 확인하며 웹을 시작하거나 DB에 연결하지 않습니다.

`enabled`, `keyLength`, `keyValid`, `collectionValid`, `environmentOverrides`, `configuredApiReady`, `deployment`를 확인합니다. 환경변수에 집계 값이 있으면 파일 값보다 우선합니다. 설정이 정상인데 `deployment.settingsLoaderSupportsRegistration`이 False이면 운영 폴더의 `config.py`에 새 설정 읽기가 반영됐는지 확인합니다. `registrationModuleExists`도 함께 확인합니다.

설정 파일에 함수 호출이나 실행 코드가 있으면 실행하지 않고 확인 불가로 표시할 수 있습니다. 이 결과는 현재 점검 프로세스 기준이며, 회사 실행기나 다른 worker의 환경변수까지 같다고 보장하지 않습니다. 실제 키, DB URI와 전체 설정 파일을 공유할 필요는 없습니다.

## 5. 실제 집계 계약

실제 앱이 향후 같은 경로로 서명 요청을 보내되 `dryRun=false`를 명시하면 집계 컬렉션에 기록합니다.

```json
{
  "schema": 1,
  "dryRun": false,
  "employeeId": "12345678",
  "version": "0.23.46",
  "previousVersion": "0.23.45",
  "event": "app_update"
}
```

사번은 문자열의 앞뒤 공백을 제거한 뒤 1~8자인지만 확인합니다. 고정 자리수나 숫자 전용 제한은 없습니다. 최초 설치의 `event`는 `initial_install`이고 `previousVersion`은 생략합니다. 버전은 숫자 세 부분으로 구성합니다. JSON 본문은 최대 4KB이고 알 수 없는 필드, 중복 키와 잘못된 타입은 거부합니다.

서버 UTC 시각을 `registeredAt`으로 저장합니다. 사번과 버전으로 만든 결정적 `_id`와 `$setOnInsert`를 사용해 같은 사람이 같은 버전을 여러 번 설치해도 문서는 한 건입니다. 다른 버전이면 별도 문서가 생성됩니다. 별도의 인덱스 생성 작업은 없습니다.

실제 저장 직전에 데이터 이전 상태를 확인합니다. 기존 MongoClient를 재사용하고 데이터 이전 조회와 upsert를 합쳐 이 요청의 MongoDB 작업에만 3초 제한을 둡니다. 자동 쓰기 재시도나 서버 전체 연결 설정 변경은 하지 않습니다. 저장 확인 응답을 잃으면 `persisted=null`로 미확정을 표시합니다. 첫 기록은 201, 이미 기록된 버전은 200과 `duplicate=true`를 반환합니다.

## 6. 요청 서명

전용 키는 HTTP 요청에 포함하지 않습니다. `X-AX-Timestamp`(Unix 초), `X-AX-Nonce`(무작위 소문자 hex 32자), `X-AX-Signature`(HMAC-SHA256 소문자 hex 64자)를 보냅니다. 서명 입력은 아래 여섯 줄을 LF로 연결하며 마지막 줄 뒤에는 LF가 없습니다.

```text
AX-REGISTRATION-V1
POST
/api/ax-workspace/registrations
<timestamp>
<nonce>
<실제 전송 JSON 바이트의 SHA-256 hex>
```

서명 경로는 위 고정 경로입니다. 외부 프록시에 하위 배포 경로가 있더라도 서명에는 추가하지 않습니다. 타임스탬프는 서버 기준 앞뒤 5분을 허용합니다. 서버 프로세스마다 최대 4,096개의 nonce를 10분 보관하며 만료되지 않은 값을 밀어내지 않습니다. 주기 작업 없이 요청 시 만료분을 정리합니다. 여러 worker 사이의 전역 재전송 차단을 보장하지 않으므로 DB의 사번+버전 중복 방지도 함께 사용합니다.

서명은 전용 키를 가진 요청인지와 내용 변경 여부를 확인합니다. HTTP 내용 암호화나 입력한 사번의 본인 인증을 제공하는 것은 아닙니다. 원본 키와 서명은 서버 응답/결과 파일에 기록하지 않습니다.

## 7. 운영 중지와 설정 변경

`PTAI_AX_REGISTRATION_ENABLED = False`로 바꾸고 기존 방식으로 웹을 재시작하면 집계 경로만 중지됩니다. 기존 웹 로그인과 개인 KEY는 유지합니다. 키를 바꾸면 새 키를 사용하는 요청부터 허용하며 기존 집계 자료는 보존합니다.

운영 반영과 실제 사내 경로의 POST 시험은 운영 담당자가 수행합니다. 개발 검증에는 격리된 localhost 가짜 HTTP 서버와 임시 MongoDB만 사용합니다.
