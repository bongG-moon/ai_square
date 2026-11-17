"""Real HTTP between the shipped stdlib Python probe and this Flask app.

Only a disposable loopback listener and an in-memory database spy are used.
"""
import json
import os
from pathlib import Path
import subprocess
import sys
import threading

from werkzeug.serving import make_server

from .test_app_registration_integration import KEY, registration_app  # noqa: F401


PROBE = Path(__file__).resolve().parents[1] / 'scripts/ai_square_connection_check.py'


def exercise(app, tmp_path, key):
    server = make_server('127.0.0.1', 0, app, threaded=True)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        target = tmp_path / 'diagnostic.json'
        environment = dict(os.environ, AX_REGISTRATION_KEY=key)
        result = subprocess.run(
            [sys.executable, '-X', 'utf8', '-B', str(PROBE), '--post-test', '--report', str(target)],
            input='http://127.0.0.1:%d\n' % server.server_port,
            text=True, encoding='utf-8', capture_output=True, timeout=15,
            env=environment, cwd=tmp_path)
        assert result.returncode == 0, result.stderr
        report = json.loads(target.read_text(encoding='utf-8'))
        return result, report
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=3)


def test_console_prompt_to_existing_http_app_has_zero_database_calls(registration_app, tmp_path):
    app, database = registration_app
    result, report = exercise(app, tmp_path, KEY)
    assert report['category'] == 'post_test_ok'
    assert report['httpStatus'] == 200
    assert report['collectionReadiness'] == 'dry_run_verified'
    assert report['mongoPingConfirmed'] is False
    assert report['requestCount'] == 1
    assert database.calls == []
    assert KEY not in result.stdout and KEY not in json.dumps(report)
    assert set(path.name for path in tmp_path.iterdir()) == {'artifacts', 'diagnostic.json'}


def test_wrong_registration_key_rejected_without_database(registration_app, tmp_path):
    app, database = registration_app
    result, report = exercise(app, tmp_path, KEY + '-wrong')
    assert report['httpStatus'] == 401
    assert report['category'] != 'post_test_ok'
    assert database.calls == []
    assert KEY not in result.stdout


def test_disabled_api_response_is_distinguished_from_upstream_503(registration_app, tmp_path):
    app, database = registration_app
    app.config['AX_REGISTRATION_ENABLED'] = False
    result, report = exercise(app, tmp_path, KEY)
    assert report['httpStatus'] == 503
    assert report['serverErrorCode'] == 'registration_unavailable'
    assert report['platformConfirmed'] is True
    assert report['collectionReadiness'] == 'not_tested'
    assert database.calls == []
    assert KEY not in result.stdout
