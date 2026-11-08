"""Read the Skill name declared in the published file, without installing it."""
import re
import stat
import zipfile
import zlib
from pathlib import PurePosixPath

from werkzeug.exceptions import BadRequest

from .artifacts import artifact_path


# Match the installed Skill metadata reader in organization-store/worker.py.
MAX_SKILL_BYTES = 128 * 1024


def declared_name(source):
    raw = source.read(MAX_SKILL_BYTES + 1)
    if len(raw) > MAX_SKILL_BYTES:
        return ''
    text = raw.decode('utf-8-sig')
    header = re.match(r'\A---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|$)', text, re.S)
    if not header:
        return ''
    names = re.findall(r'^name[ \t]*:[ \t]*(.*?)[ \t]*\r?$', header.group(1), re.M)
    if len(names) != 1:
        return ''
    name = names[0]
    if len(name) >= 2 and name[0] == name[-1] and name[0] in {'"', "'"}:
        name = name[1:-1]
    return name if re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}', name) else ''


def archive_skill_name(archive, release):
    package = release.get('package') or {}
    profile = (release.get('data') or {}).get('installProfile') or {}
    # The automatic installer always places the root SKILL.md. A manually
    # installed package can explicitly declare a nested SKILL.md as its entry.
    entry = 'SKILL.md'
    if package and profile.get('kind') != 'skill':
        entry = package.get('entryPoint', '')
        if not isinstance(entry, str) or PurePosixPath(entry).name != 'SKILL.md':
            return ''
    candidates = [info for info in archive.infolist() if info.filename.casefold() == entry.casefold()]
    if len(candidates) != 1:
        return ''
    info = candidates[0]
    if (info.filename != entry or info.is_dir() or info.file_size > MAX_SKILL_BYTES
            or info.flag_bits & 1 or stat.S_ISLNK(info.external_attr >> 16)):
        return ''
    with archive.open(info) as source:
        return declared_name(source)


def active_skill_name(tool):
    if tool['data'].get('type') != 'Skill':
        return ''
    release = next((row for row in tool.get('versions', []) if row['n'] == tool['active']), None)
    if not release or release.get('withdrawn') or release.get('deleted') or not release.get('path'):
        return ''
    profile = (release.get('data') or {}).get('installProfile') or {}
    if profile.get('kind') in {'mcp', 'installer'}:
        return ''
    suffix = PurePosixPath(release.get('name', '')).suffix.lower()
    try:
        if suffix == '.md':
            with artifact_path(release['path']).open('rb') as source:
                return declared_name(source)
        if suffix == '.zip':
            with zipfile.ZipFile(artifact_path(release['path'])) as archive:
                return archive_skill_name(archive, release)
    except (OSError, UnicodeError, BadRequest, zipfile.BadZipFile, RuntimeError, zlib.error):
        # Missing or unreadable metadata must not prevent viewing the tool.
        pass
    return ''
