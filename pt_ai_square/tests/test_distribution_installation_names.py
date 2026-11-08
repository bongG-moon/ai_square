"""Offline distribution reports actual identifiers while preserving source bytes."""
import importlib.util
import io
import json
from pathlib import Path
import subprocess
import sys
from zipfile import ZipFile

import pytest


SKILL = Path(__file__).resolve().parents[1] / 'static/guides/pt-file-distribution'


@pytest.fixture
def prepare_module(monkeypatch):
    scripts = SKILL / 'scripts'
    monkeypatch.syspath_prepend(str(scripts))
    spec = importlib.util.spec_from_file_location('distribution_prepare_names', scripts / 'prepare_package.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def prepared_directory(tmp_path, kind, files, entrypoint):
    source = tmp_path / 'prepared'
    source.mkdir()
    metadata = json.loads((SKILL / 'assets/ai-square.example.json').read_text(encoding='utf-8'))
    metadata.update(packageId='original.package-id', name='동료에게 보여줄 제목', type=kind,
                    entryPoint=entrypoint, guideFile='INSTALL.md', requiredFiles=[], requirements=[])
    files = {**files, 'ai-square.json': json.dumps(metadata, ensure_ascii=False).encode(),
             'INSTALL.md': '설치 위치와 실제 이름을 확인하세요.'.encode()}
    for relative, raw in files.items():
        target = source / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(raw)
    return source, files


@pytest.mark.parametrize('kind,files,entrypoint,expected_kind,expected_name,declared_source', [
    ('Skill', {'SKILL.md': b'---\nname: actual-skill\ndescription: Test\n---\n# Actual\n'},
     'SKILL.md', 'skill', 'actual-skill', 'SKILL.md'),
    ('MCP/Tool', {'.mcp.json': b'{"mcpServers":{"actual-mcp":{"command":"python","args":["server.py"]}}}',
                  'server.py': b'raise AssertionError("Do not execute")\n'},
     'server.py', 'mcp', 'actual-mcp', '.mcp.json'),
    ('플러그인/하네스', {'.claude-plugin/plugin.json': b'{"name":"actual-plugin"}'},
     '.claude-plugin/plugin.json', 'plugin', 'actual-plugin', '.claude-plugin/plugin.json'),
    ('플러그인/하네스', {'extension.json': b'{"id":"actual.extension","name":"Display title"}'},
     'extension.json', 'plugin', 'actual.extension', 'extension.json'),
])
def test_packaging_reports_original_identifier_and_keeps_every_byte(
        tmp_path, prepare_module, kind, files, entrypoint, expected_kind, expected_name, declared_source):
    source, original = prepared_directory(tmp_path, kind, files, entrypoint)
    output = tmp_path / 'release.zip'
    result = prepare_module.prepare(source, output)
    assert result['packageId'] == 'original.package-id'
    label = {'skill': '스킬명', 'mcp': 'MCP 선언 이름', 'plugin': '플러그인명'}[expected_kind]
    assert result['installationName'] == dict(kind=expected_kind,
        label=label, name=expected_name, source=declared_source)
    assert result['installationNameNotice'] == ''
    with ZipFile(output) as archive:
        assert {name: archive.read(name) for name in archive.namelist()} == original
        assert 'installationName' not in json.loads(archive.read('ai-square.json'))
    assert {p.relative_to(source).as_posix(): p.read_bytes() for p in source.rglob('*') if p.is_file()} == original


def test_single_markdown_uses_frontmatter_name_and_preserves_legacy_markdown(tmp_path, prepare_module):
    for stem, raw, expected in [('file-label', b'---\nname: actual-name\n---\n# Skill\n', 'actual-name'),
                                ('legacy-file', b'# Original without frontmatter\r\n', None)]:
        source = tmp_path / (stem + '.md')
        source.write_bytes(raw)
        target = tmp_path / (stem + '-copy.md')
        result = prepare_module.prepare(source, target)
        assert source.read_bytes() == target.read_bytes() == raw
        if expected:
            assert result['installationName']['name'] == expected
        else:
            assert result['installationName'] is None
        assert bool(result['installationNameNotice']) is (expected is None)


@pytest.mark.parametrize('kind,files,entrypoint', [
    ('Skill', {'SKILL.md': b'# Existing instructions without a name'}, 'SKILL.md'),
    ('MCP/Tool', {'.mcp.json': b'{"mcpServers":{"first":{},"second":{}}}', 'server.py': b'# main'}, 'server.py'),
    ('플러그인/하네스', {'.claude-plugin/plugin.json': b'{"name":"first","name":"second"}'}, '.claude-plugin/plugin.json'),
])
def test_missing_and_ambiguous_names_warn_without_blocking_legacy_packages(tmp_path, prepare_module, kind, files, entrypoint):
    source, _ = prepared_directory(tmp_path, kind, files, entrypoint)
    result = prepare_module.prepare(source, tmp_path / 'legacy.zip')
    assert result['installationName'] is None
    assert '설치 이름을 확인하지 못했습니다' in result['installationNameNotice']


def test_cli_reports_actual_name_with_no_account_or_source_execution(tmp_path):
    source, _ = prepared_directory(tmp_path, 'Skill', {'SKILL.md': b'---\nname: actual-name\n---\n# Test'}, 'SKILL.md')
    script = SKILL / 'scripts/prepare_package.py'
    bootstrap = '''
import runpy, socket, sys
def forbidden(*args, **kwargs):
    raise AssertionError('Offline distribution only')
socket.create_connection = socket.socket.connect = socket.socket.connect_ex = forbidden
sys.path.insert(0, sys.argv[1])
sys.argv = sys.argv[2:]
runpy.run_path(sys.argv[0], run_name='__main__')
'''
    result = subprocess.run([sys.executable, '-X', 'utf8', '-B', '-c', bootstrap,
        str(script.parent), str(script), str(source), str(tmp_path / 'release.zip')],
        input='', capture_output=True, text=True, encoding='utf-8', timeout=20)
    assert result.returncode == 0, result.stderr
    assert 'actual-name' in result.stdout and '스킬명' in result.stdout


def test_name_reader_matches_platform_for_declared_skill_name(tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(SKILL / 'scripts'))
    import installation_names
    from pt_ai_square.backend.skill_metadata import declared_name
    for raw in [b'---\nname: simple-name\n---\n', b'---\nname: "Other_name"\n---\n',
                b'---\nname: first\nname: second\n---\n', b'# no-name', b'x' * (128 * 1024 + 1)]:
        assert installation_names.skill_name(raw) == declared_name(io.BytesIO(raw))
