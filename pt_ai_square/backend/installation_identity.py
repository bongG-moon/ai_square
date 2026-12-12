"""Names declared by the active installation artifact, shared by all clients."""
from functools import lru_cache
import json
from pathlib import PurePosixPath
import re
import stat
import zipfile
import zlib

from flask import current_app
from werkzeug.exceptions import BadRequest

from .artifacts import artifact_path
from .skill_metadata import archive_skill_name, declared_name


SCHEMA_VERSION = 1
MAX_DECLARATION_BYTES = 128 * 1024
LABELS = {'skill': '스킬명', 'mcp': 'MCP 이름', 'plugin': '플러그인명'}


def identifier(value):
    if not isinstance(value, str) or not 1 <= len(value) <= 100:
        return ''
    return value if re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9._-]*', value) else ''


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('Duplicate declaration key')
        result[key] = value
    return result


def archive_json(archive, filename):
    matches = [entry for entry in archive.infolist() if entry.filename.casefold() == filename.casefold()]
    if len(matches) != 1:
        return None
    entry = matches[0]
    if (entry.filename != filename or entry.is_dir() or entry.file_size > MAX_DECLARATION_BYTES
            or entry.flag_bits & 1 or stat.S_ISLNK(entry.external_attr >> 16)):
        return None
    try:
        with archive.open(entry) as stream:
            raw = stream.read(MAX_DECLARATION_BYTES + 1)
        if len(raw) > MAX_DECLARATION_BYTES:
            return None
        value = json.loads(raw.decode('utf-8-sig'), object_pairs_hook=unique_object)
        return value if isinstance(value, dict) else None
    except (UnicodeError, ValueError, RecursionError):
        return None


def archive_name(archive, kind, profile_kind, entrypoint):
    if kind == 'skill':
        release = {'data': {'installProfile': {'kind': profile_kind}}}
        if entrypoint:
            release['package'] = {'entryPoint': entrypoint}
        return archive_skill_name(archive, release)
    if kind == 'mcp':
        declaration = archive_json(archive, '.mcp.json')
        servers = declaration.get('mcpServers') if declaration else None
        if isinstance(servers, dict) and len(servers) == 1:
            name, configuration = next(iter(servers.items()))
            return identifier(name) if isinstance(configuration, dict) else ''
        return ''
    # The extension ID is the installed identifier of an AX extension bundle.
    extension = archive_json(archive, 'extension.json')
    if extension and identifier(extension.get('id')):
        return extension['id']
    plugin = archive_json(archive, '.claude-plugin/plugin.json')
    return identifier(plugin.get('name')) if plugin else ''


@lru_cache(maxsize=8192)
def artifact_name(data_directory, path, sha256, suffix, kind, profile_kind, entrypoint):
    """Immutable artifact identity prevents repeated archive reads on list polls."""
    source = artifact_path(path)
    if suffix == '.md' and kind == 'skill':
        with source.open('rb') as stream:
            return declared_name(stream)
    if suffix in {'.zip', '.axextension'}:
        with zipfile.ZipFile(source) as archive:
            return archive_name(archive, kind, profile_kind, entrypoint)
    return ''


def active_identity(tool, *, readable=False):
    if not readable or tool.get('deleted') or 'purge' in tool:
        return None
    version = tool.get('active')
    release = next((row for row in tool.get('versions', []) if row.get('n') == version), None)
    if not release or release.get('deleted') or release.get('withdrawn'):
        return None
    profile = (release.get('data') or {}).get('installProfile') or {}
    kind = {'Skill': 'skill', 'MCP/Tool': 'mcp', 'MCP': 'mcp', 'Tool': 'mcp',
            '플러그인/하네스': 'plugin', '플러그인': 'plugin', '하네스': 'plugin'}.get(tool.get('data', {}).get('type'))
    if profile.get('kind') == 'mcp':
        kind = 'mcp'
    if not kind or profile.get('kind') == 'installer':
        return None
    if release.get('installationIdentitySchema') == SCHEMA_VERSION:
        saved = release.get('installationIdentity')
        if isinstance(saved, dict) and saved.get('kind') == kind and identifier(saved.get('name')):
            return dict(kind=saved['kind'], label=LABELS[saved['kind']], name=saved['name'], release=version)
        return None
    suffix = PurePosixPath(release.get('name', '')).suffix.lower()
    if profile.get('kind') == 'mcp' and profile.get('host') == 'claude' and release.get('path') and suffix == '.zip':
        slug = profile.get('slug', '')
        if isinstance(slug, str) and re.fullmatch(r'[a-z][a-z0-9-]{1,63}', slug):
            return dict(kind='mcp', label=LABELS['mcp'], name='pt-square-' + slug, release=version)
    if not release.get('path') or suffix not in {'.md', '.zip', '.axextension'}:
        return None
    entrypoint = (release.get('package') or {}).get('entryPoint', '')
    try:
        name = artifact_name(str(current_app.config['DATA_DIR']), release['path'], release.get('sha', ''),
                             suffix, kind, profile.get('kind', ''), entrypoint)
    except (OSError, UnicodeError, BadRequest, zipfile.BadZipFile, RuntimeError, zlib.error):
        return None
    return dict(kind=kind, label=LABELS[kind], name=name, release=version) if name else None


def installation_hint(tool, item):
    """Give readers a planning hint. Only the local installer can confirm readiness."""
    release = next((v for v in tool.get('versions', []) if v.get('n') == item['active']), None)
    if not release or release.get('deleted') or release.get('withdrawn'):
        return None
    profile = (release.get('data') or {}).get('installProfile')
    if profile:
        kind = profile.get('kind')
        if release.get('path') and (kind == 'installer' or kind in {'skill', 'mcp'} and profile.get('host') == 'claude'):
            return {'kind': kind, 'method': 'declared'}
    elif (item['type'] == 'Skill' and item['platform'] == 'Claude' and release.get('path')
          and release.get('name', '').lower().endswith('.zip') and not release.get('packageWarning')
          and (release.get('package') is None or release['package'].get('entryPoint') == 'SKILL.md')
          and re.fullmatch(r'[a-z][a-z0-9-]{1,63}', item['installedSkillName'])
          and item['installedSkillName'] not in {'synced', 'anthropic-skills'}):
        return {'kind': 'skill', 'method': 'skill_candidate'}
    return {'kind': 'manual', 'method': 'manual'}
