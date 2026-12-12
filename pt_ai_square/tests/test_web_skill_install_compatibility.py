"""Web preview and update compatibility without backfilling existing releases."""
import io
import json
from pathlib import Path

import pytest

from .conftest import ready
from .test_installation_identity import archive_bytes, skill
from .test_package_declaration import post
from .test_personal_api_usage import issue
from .test_publish_drafts import confirm_commit, fields
from pt_ai_square.backend.storage import db

PROFILE = dict(schemaVersion=1, kind='skill', host='claude', slug='memo-folder',
               scopes=['project'], entrypoint='SKILL.md')
MANUAL = dict(PROFILE, kind='manual')
MCP = dict(PROFILE, kind='mcp', entrypoint='main.py', command={'executable': 'python', 'args': ['{entrypoint}']})
INSTALLER = dict(PROFILE, kind='installer', entrypoint='setup.exe', installerArgs={'project': ['--help']})


def archive(name='memo-summary', **changes):
    package = dict(schemaVersion=1, packageId='team.memo', type='Skill', platform='Claude',
                   name='Notes', desc='Summarize notes', guideFile='guide.md', entryPoint='SKILL.md')
    package.update(changes)
    return archive_bytes({package['entryPoint']: skill(name), 'guide.md': 'guide', 'ai-square.json': json.dumps(package)})


def test_install_preview_requires_unambiguous_claude_skill_zip(app):
    client, headers = ready(app)
    folder = Path(app.config['DATA_DIR'])/'artifacts'
    before = list(folder.iterdir())
    def preview(blob, filename='skill.zip'):
        result = client.post('/api/packages/inspect', headers=headers,
                             data={'artifact': (io.BytesIO(blob), filename)})
        assert result.status_code == 200
        assert 'installProfile' not in result.json['metadata']
        assert list(folder.iterdir()) == before
        return result.json.get('skillInstallPreview')
    assert preview(archive()) == {'name': 'memo-summary'}
    assert preview(archive_bytes({'SKILL.md': skill('memo-summary')})) == {'name': 'memo-summary'}
    assert preview(archive(), 'skill.axextension') is None
    assert preview(skill('memo-summary').encode(), 'skill.md') is None
    for blob in (archive('synced'), archive('con'), archive('Not-Allowed'), archive(platform='ChatGPT'),
                 archive(type='MCP/Tool'), archive(entryPoint='foo/SKILL.md'),
                 archive_bytes({'SKILL.md': '---\nname: empty-body\n---\n'}),
                 archive_bytes({'SKILL.md': skill('notes'), 'skill.md': skill('notes')}),
                 archive_bytes({'SKILL.md': skill('notes'), 'ai-square.json': '{}'}),
                 archive_bytes({'SKILL.md': skill('notes'), 'aux.txt': 'reserved'}),
                 archive_bytes({'SKILL.md': skill('notes'), 'nested//test.py': 'ambiguous'}),
                 archive_bytes({'SKILL.md': b'\xff'})):
        assert preview(blob) is None
    with app.app_context():
        assert db().tools.count_documents({}) == 0


@pytest.mark.parametrize('first,second,values,expected', [
    (PROFILE, archive(changes='Updated'), {}, PROFILE),
    (PROFILE, archive(packageId='other.memo'), {}, PROFILE),
    (PROFILE, archive(), {'installProfile': None}, None),
    (PROFILE, archive(), {'installProfile': MANUAL}, MANUAL),
    (PROFILE, archive('different'), {}, None),
    (PROFILE, archive(platform='ChatGPT'), {}, None),
    (PROFILE, archive(entryPoint='nested/SKILL.md'), {}, None),
    (MANUAL, archive(), {}, MANUAL),
    (MANUAL, archive(), {'installProfile': None}, None),
    (MCP, archive(), {}, None),
    (INSTALLER, archive(), {}, None),
    (None, archive(), {}, None),
])
def test_web_update_only_inherits_compatible_profile(app, first, second, values, expected):
    client, headers = ready(app)
    initial = archive()
    created = post(client, headers, initial, installProfile=first)
    assert created.status_code == 201
    tid = created.json['id']
    base = f'/api/tools/{tid}'
    with app.app_context():
        original = db().tools.find_one({'_id': tid})['versions'][0]
    updated = post(client, headers, second, base+'/versions', expectedRevision=1, **values)
    assert updated.status_code == 201
    manifest = client.get(base+'/manifest').json
    assert manifest['installProfile'] == expected and manifest['packageId'] == 'team.memo'
    with app.app_context():
        stored = db().tools.find_one({'_id': tid})
        assert stored['versions'][0] == original
        assert stored['versions'][1]['data']['installProfile'] == expected
    for n, blob in enumerate((initial, second), 1):
        with client.get(f'/download/{tid}/{n}') as response:
            assert response.data == blob


def test_draft_reviews_existing_profile_before_commit_on_plain_skill_zip(app):
    client, headers = ready(app)
    blob = archive_bytes({'SKILL.md': skill('memo-summary')})
    first = post(client, headers, blob, **fields(installProfile=PROFILE))
    tid = first.json['id']
    _, auth = issue(client, headers)
    api = app.test_client()
    metadata = fields(toolId=tid, expectedRevision=1)
    draft = api.post('/api/publish-drafts', headers=auth,
                     data={'metadata': json.dumps(metadata), 'artifact': (io.BytesIO(blob), 'skill.zip')})
    assert draft.status_code == 201 and draft.json['metadata']['installProfile'] == PROFILE
    assert confirm_commit(api, auth, draft.json).status_code == 201
    assert client.get(f'/api/tools/{tid}/manifest').json['installProfile'] == PROFILE
