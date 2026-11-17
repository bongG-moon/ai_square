"""Read-only config diagnostic: no web initialization, database or networking."""
import ast
import importlib.util
import json
from pathlib import Path
import subprocess
import sys

import pytest


SOURCE = Path(__file__).resolve().parents[1] / 'scripts/check_app_registration_config.py'
spec = importlib.util.spec_from_file_location('registration_config_diagnostic', SOURCE)
diagnostic = importlib.util.module_from_spec(spec)
spec.loader.exec_module(diagnostic)
KEY = 'test-only-config-key-' + 'x' * 40


def config(tmp_path, extra=''):
    path = tmp_path / 'runtime_config.py'
    path.write_text("PTAI_AX_REGISTRATION_ENABLED = True\n"
                    "PTAI_AX_REGISTRATION_KEY = '" + KEY + "'\n"
                    "PTAI_AX_REGISTRATION_COLLECTION = 'ax_workspace_test'\n"
                    "MONGODB_URI = 'private-db-uri-must-not-print'\n"
                    "MONGODB_DATABASE = 'private-database'\n" + extra, encoding='utf-8')
    return path


def test_literal_valid_config_is_redacted_and_untouched(tmp_path):
    path = config(tmp_path)
    before = path.read_bytes()
    result = diagnostic.check_configuration(path, {})
    assert result['configuredApiReady'] is True
    assert result['keyLength'] == len(KEY) and result['keyValid'] is True
    assert result['collectionName'] == 'ax_workspace_test'
    assert result['environmentOverrides'] == []
    assert path.read_bytes() == before
    rendered = json.dumps(result) + diagnostic.report_text(result)
    for value in (KEY, 'private-db-uri-must-not-print', 'private-database'):
        assert value not in rendered
    assert {p.name for p in tmp_path.iterdir()} == {'runtime_config.py'}


def test_nonempty_environment_wins_but_empty_does_not(tmp_path):
    path = config(tmp_path)
    name = 'PTAI_AX_REGISTRATION_ENABLED'
    result = diagnostic.check_configuration(path, {name: 'False', 'PTAI_AX_REGISTRATION_KEY': ''})
    assert result['enabled'] is False and result['configuredApiReady'] is False
    assert result['environmentOverrides'] == [name]
    assert result['keyValid'] is True
    assert result['valueSources'][name] == 'environment'


def test_key_value_is_never_echoed_even_if_reused_as_collection(tmp_path):
    key = 'ax_workspace_' + 'x' * 40
    path = config(tmp_path, "PTAI_AX_REGISTRATION_KEY = '" + key + "'\n"
                  "PTAI_AX_REGISTRATION_COLLECTION = '" + key + "'\n")
    result = diagnostic.check_configuration(path, {})
    assert result['collectionValid'] is True and result['collectionName'] is None
    assert key not in json.dumps(result) + diagnostic.report_text(result)


def test_literal_unencodable_key_is_invalid_without_echo(tmp_path):
    path = config(tmp_path, "PTAI_AX_REGISTRATION_KEY = '" + r'\ud800' * 32 + "'\n")
    result = diagnostic.check_configuration(path, {})
    assert result['keyLength'] == 32 and result['keyValid'] is False
    assert result['configuredApiReady'] is False


def test_settings_mapping_and_final_uppercase_precedence(tmp_path):
    path = tmp_path / 'runtime_config.py'
    path.write_text("PTAI_AX_REGISTRATION_KEY = '" + KEY + "'\n"
                    "SETTINGS = {'PTAI_AX_REGISTRATION_KEY': 'short', "
                    "'PTAI_AX_REGISTRATION_ENABLED': ' true ', "
                    "'PTAI_AX_REGISTRATION_COLLECTION': 'ax_workspace_mapping'}\n", encoding='utf-8')
    result = diagnostic.check_configuration(path, {})
    assert result['configuredApiReady'] is True
    assert result['keyLength'] == len(KEY)
    assert result['collectionName'] == 'ax_workspace_mapping'


def test_absent_file_uses_defaults_and_can_be_configured_by_environment(tmp_path):
    path = tmp_path / 'missing.py'
    result = diagnostic.check_configuration(path, {})
    assert result['parsingStatus'] == 'missing' and result['configuredApiReady'] is False
    result = diagnostic.check_configuration(path, {'PTAI_AX_REGISTRATION_ENABLED': 'true',
                                                   'PTAI_AX_REGISTRATION_KEY': KEY})
    assert result['configuredApiReady'] is True
    assert not path.exists()


@pytest.mark.parametrize('change,issue', [
    ("PTAI_AX_REGISTRATION_KEY = 'short'\n", 'key_invalid'),
    ("PTAI_AX_REGISTRATION_KEY = '" + 'x' * 257 + "'\n", 'key_invalid'),
    ("PTAI_AX_REGISTRATION_KEY = '\\ud800' * 32\n", 'configuration_not_safely_evaluated'),
    ("PTAI_AX_REGISTRATION_COLLECTION = 'users'\n", 'collection_invalid'),
    ("PTAI_AX_REGISTRATION_COLLECTION = 'ax_workspace_$bad'\n", 'collection_invalid'),
    ("PTAI_DATA_MODE = 'dummy'\n", 'data_mode_not_mongodb'),
    ("PTAI_AX_REGISTRATION_ENABLED = 1\n", 'enabled_unverifiable'),
])
def test_invalid_settings_are_safe(tmp_path, change, issue):
    result = diagnostic.check_configuration(config(tmp_path, change), {})
    assert result['configuredApiReady'] is not True
    assert issue in result['issues']


@pytest.mark.parametrize('extra', [
    "import os\nPTAI_AX_REGISTRATION_KEY = os.environ.get('SOME_KEY')\n",
    "SETTINGS.update({'PTAI_AX_REGISTRATION_ENABLED': False})\n",
    "if True:\n    PTAI_AX_REGISTRATION_ENABLED = False\n",
])
def test_dynamic_configuration_is_not_executed_or_claimed_valid(tmp_path, extra):
    result = diagnostic.check_configuration(config(tmp_path, extra), {})
    assert result['parsingStatus'] == 'partial'
    assert result['configuredApiReady'] is None


def test_malicious_call_and_syntax_error_never_execute_or_expose_source(tmp_path):
    marker = tmp_path / 'do-not-create'
    path = config(tmp_path, "open(" + repr(str(marker)) + ", 'w').write('secret')\n")
    assert diagnostic.check_configuration(path, {})['configuredApiReady'] is None
    assert not marker.exists()
    path.write_text("PTAI_AX_REGISTRATION_KEY = 'secret-that-must-not-appear\n", encoding='utf-8')
    result = diagnostic.check_configuration(path, {})
    assert result['parsingStatus'] == 'unreadable'
    assert 'secret-that-must-not-appear' not in json.dumps(result)


def test_invalid_settings_dictionary_and_oversize_are_not_evaluated(tmp_path):
    result = diagnostic.check_configuration(config(tmp_path, 'SETTINGS = []\n'), {})
    assert result['parsingStatus'] == 'invalid_settings'
    path = tmp_path / 'oversized.py'
    path.write_bytes(b'#' * (diagnostic.MAX_CONFIG + 1))
    assert diagnostic.check_configuration(path, {})['parsingStatus'] == 'too_large'


def test_static_deployment_check_detects_old_loader_and_missing_module(tmp_path):
    path = config(tmp_path)
    result = diagnostic.check_configuration(path, {})
    assert result['configuredApiReady'] is True
    assert result['deployment'] == dict(settingsLoaderExists=False,
                                         settingsLoaderSupportsRegistration=False,
                                         registrationModuleExists=False, deploymentReady=False)
    (tmp_path / 'config.py').write_text("def settings():\n    return {'AUTH_MODE': 'sso'}\n", encoding='utf-8')
    (tmp_path / 'backend').mkdir()
    (tmp_path / 'backend/app_registrations.py').write_text("raise RuntimeError('must not execute')\n", encoding='utf-8')
    assert diagnostic.check_configuration(path, {})['deployment']['deploymentReady'] is False
    (tmp_path / 'config.py').write_text(
        "raise RuntimeError('must not execute')\n"
        "def settings():\n    return dict(AX_REGISTRATION_ENABLED=True, "
        "AX_REGISTRATION_KEY='', AX_REGISTRATION_COLLECTION='')\n", encoding='utf-8')
    assert diagnostic.check_configuration(path, {})['deployment']['deploymentReady'] is True
    (tmp_path / 'config.py').write_text('syntax error secret-key !', encoding='utf-8')
    result = diagnostic.check_configuration(path, {})
    assert result['deployment']['deploymentReady'] is None
    assert 'secret-key' not in json.dumps(result)


def test_cli_outputs_json_without_writing_files_or_loading_platform(tmp_path):
    path = config(tmp_path)
    completed = subprocess.run([sys.executable, '-X', 'utf8', '-B', str(SOURCE),
                                '--config', str(path), '--json'],
                               cwd=tmp_path, env={}, capture_output=True, timeout=5)
    assert completed.returncode == 0, completed.stderr.decode(errors='replace')
    assert json.loads(completed.stdout)['configuredApiReady'] is True
    assert KEY.encode() not in completed.stdout + completed.stderr
    assert {p.name for p in tmp_path.iterdir()} == {'runtime_config.py'}
    tree = ast.parse(SOURCE.read_text(encoding='utf-8'), feature_version=(3, 8))
    imported = {alias.name.split('.')[0] for node in ast.walk(tree)
                if isinstance(node, ast.Import) for alias in node.names}
    imported |= {node.module.split('.')[0] for node in ast.walk(tree)
                 if isinstance(node, ast.ImportFrom) and node.module}
    assert imported <= set(sys.stdlib_module_names)
