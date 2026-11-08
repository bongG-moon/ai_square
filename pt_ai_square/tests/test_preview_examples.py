"""Preview packages carry the names shown by the installation identity UI."""
import json
import zipfile

import pytest

from pt_ai_square.scripts import seed_preview
from pt_ai_square.backend.skill_metadata import archive_skill_name


@pytest.mark.parametrize('row', seed_preview.EXAMPLES, ids=[row[-1] for row in seed_preview.EXAMPLES])
def test_each_example_declares_its_actual_installation_name(row):
    with zipfile.ZipFile(seed_preview.example_zip(row)) as archive:
        assert 'README.md' in archive.namelist()
        assert row[-1].encode() in archive.read('README.md')
        if row[1] == 'Skill':
            assert archive_skill_name(archive, {}) == row[-1]
        elif row[1] == 'MCP/Tool':
            assert list(json.loads(archive.read('.mcp.json'))['mcpServers']) == [row[-1]]
            assert 'example_server.py' in archive.namelist()
        else:
            assert json.loads(archive.read('.claude-plugin/plugin.json'))['name'] == row[-1]


def test_edited_or_non_seed_packages_are_not_eligible_for_automatic_repair(tmp_path, monkeypatch):
    monkeypatch.setattr(seed_preview, 'BASE', tmp_path)
    artifacts = tmp_path / '.preview/artifacts'
    artifacts.mkdir(parents=True)
    archive_path = artifacts / 'example.zip'
    title = seed_preview.EXAMPLES[0][0]
    original = f'# [예제] {title}\n화면 확인용 예제이며 실제 업무 기능은 포함하지 않습니다.\n'
    version = {'path': archive_path.name, 'name': 'preview.zip'}
    with zipfile.ZipFile(archive_path, 'w') as archive:
        archive.writestr('README.md', original)
    assert seed_preview.legacy_example(version, title)
    with zipfile.ZipFile(archive_path, 'w') as archive:
        archive.writestr('README.md', original + '등록자가 변경한 내용')
    assert not seed_preview.legacy_example(version, title)
    assert not seed_preview.legacy_example({'path': archive_path.name, 'name': 'user-file.zip'}, title)
