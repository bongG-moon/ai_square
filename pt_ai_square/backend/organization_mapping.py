"""Editable SSO organization aliases, separate from the original deletion job.

Only employee catalog membership changes here. Original SSO fields, department
access grants, and tool classifications are deliberately not inferred or moved.
"""
import time

from flask import g
from pymongo.errors import PyMongoError
from werkzeug.exceptions import BadRequest, Conflict, NotFound

from .storage import db, audit_event, deliver_notifications
from .post_commit import log_deferred
from .taxonomy_delete import serialized


def _rows():
    return {r['_id']: r for r in db().taxonomy.find({'kind': 'organization'})}


def _target_id(row):
    overlay = row.get('organizationMapping') or {}
    return overlay.get('targetId') or (row.get('deletion') or {}).get('targetId') or 'organization-0'


def _path(rows, source_id):
    visited = []
    row = rows.get(source_id)
    while row:
        if row['_id'] in visited:
            return visited, None
        visited.append(row['_id'])
        if not (row.get('deleted') or row.get('deletion')):
            return visited, row
        row = rows.get(_target_id(row))
    return visited, None


def _identity_source(user, rows):
    # New profiles retain the exact source taxonomy row before alias resolution.
    # Legacy profiles follow the same code-first/name-second rule as ensure_user.
    source_id = user.get('ssoOrgId')
    if source_id in rows:
        return source_id
    code, name = user.get('dept_cd'), user.get('dept')
    if code:
        match = next((r for r in rows.values() if r.get('ssoCode') == code), None)
        if match:
            return match['_id']
    if name:
        match = next((r for r in rows.values() if r['name'] == name), None)
        if match:
            return match['_id']
    # Without raw SSO data we can use only an exact source reference, never
    # guess that everyone in the previous destination belonged to the source.
    return user.get('orgId') if not code and not name else None


def _affected(rows, key):
    for user in db().users.find({}, {'orgId': 1, 'ssoOrgId': 1, 'dept': 1, 'dept_cd': 1}):
        source = _identity_source(user, rows)
        path, target = _path(rows, source)
        if key in path:
            yield user, source, target


def _source(key):
    if key == 'organization-0':
        raise BadRequest('공통 조직은 기본 항목이므로 매핑을 변경할 수 없습니다.')
    row = db().taxonomy.find_one({'_id': key, 'kind': 'organization', 'deleted': True})
    if not row:
        raise NotFound('통합된 조직 매핑을 찾을 수 없습니다.')
    return row


def _targets(rows):
    return [dict(id=r['_id'], name=r['name']) for r in sorted(rows.values(), key=lambda r: (r.get('order', 0), r['name']))
            if r.get('enabled') is True and not r.get('deleted') and not r.get('deletion')]


def _blocked(rows, source):
    if (source.get('deletion') or {}).get('state') != 'complete':
        return '조직 삭제가 아직 완료되지 않았습니다. 삭제를 먼저 마무리해 주세요.'
    if any((r.get('deletion') or {}).get('state') == 'pending' for r in rows.values()):
        return '진행 중인 조직 이관을 먼저 마무리해 주세요.'
    if any(r['_id'] != source['_id'] and (r.get('organizationMapping') or {}).get('state') == 'pending'
           for r in rows.values()):
        return '다른 조직 매핑 변경을 먼저 마무리해 주세요.'
    return ''


def _describe(source, rows, affected=None):
    target_id = _target_id(source)
    direct = rows.get(target_id)
    _, effective = _path(rows, source['_id'])
    mapping = source.get('organizationMapping') or {}
    reason = _blocked(rows, source)
    count = len(list(_affected(rows, source['_id']))) if affected is None else affected
    return dict(id=source['_id'], name=source['name'], ssoCode=source.get('ssoCode', ''),
                targetId=target_id, targetName=direct['name'] if direct else '',
                effectiveTargetId=effective['_id'] if effective else None,
                effectiveTargetName=effective['name'] if effective else '',
                revision=mapping.get('revision', 0), pending=mapping.get('state') == 'pending',
                lockedTargetId=target_id if mapping.get('state') == 'pending' else None,
                blocked=bool(reason), reason=reason, userCount=count,
                updated=mapping.get('completed') or mapping.get('started') or (source.get('deletion') or {}).get('completed'))


def listing():
    rows = _rows()
    sources = sorted((r for r in rows.values() if r.get('deleted')), key=lambda r: r['name'])
    # Resolve each employee once for list counts, even with many old aliases.
    counts = {r['_id']: 0 for r in sources}
    for user in db().users.find({}, {'orgId': 1, 'ssoOrgId': 1, 'dept': 1, 'dept_cd': 1}):
        path, _ = _path(rows, _identity_source(user, rows))
        for key in path:
            if key in counts:
                counts[key] += 1
    return dict(mappings=[_describe(r, rows, counts[r['_id']]) for r in sources], targets=_targets(rows))


def preview(key):
    source = _source(key)
    rows = _rows()
    result = _describe(source, rows)
    result.update(targets=_targets(rows), affectedUsers=result['userCount'])
    return result


def _move_users(rows, key):
    changed = 0
    for user, source_id, target in _affected(rows, key):
        if target is None:
            raise Conflict('조직 매핑 경로를 확인해 주세요.')
        if user.get('orgId') != target['_id']:
            changed += db().users.update_one({'_id': user['_id'], 'orgId': user.get('orgId')},
                {'$set': {'orgId': target['_id'], 'ssoOrgId': source_id}}).modified_count
    return changed


def _audit_pending(key):
    try:
        return deliver_notifications('taxonomy', key).pending
    except PyMongoError as error:
        log_deferred('organization-mapping-audit', error)
        return True


@serialized
def update(key, raw):
    if raw.get('confirmed') is not True:
        raise BadRequest('조직 매핑 변경 여부를 확인해 주세요.')
    target_id, expected = raw.get('targetId'), raw.get('expectedRevision')
    if not isinstance(target_id, str) or not target_id or len(target_id) > 200:
        raise BadRequest('연결할 조직을 선택해 주세요.')
    if type(expected) is not int or expected < 0:
        raise BadRequest('최신 매핑 정보를 다시 확인해 주세요.')
    source = _source(key)
    rows = _rows()
    mapping = source.get('organizationMapping') or {}
    revision = mapping.get('revision', 0)
    # A lost completion response may be retried with the same old revision.
    if mapping.get('state') == 'complete' and mapping.get('baseRevision') == expected and mapping.get('targetId') == target_id:
        return dict(ok=True, id=key, targetId=target_id, revision=revision,
                    movedUsers=mapping.get('movedUsers', 0), replayed=True, pending=_audit_pending(key))
    if revision != expected:
        raise Conflict('다른 관리자가 매핑을 변경했습니다. 최신 정보를 확인한 뒤 다시 선택해 주세요.')
    reason = _blocked(rows, source)
    if reason:
        raise Conflict(reason)
    if mapping.get('state') == 'pending' and target_id != mapping.get('targetId'):
        raise Conflict('진행 중인 변경은 같은 조직으로 마무리해 주세요.')
    target = rows.get(target_id)
    if target_id == key or not target or not target.get('enabled') or target.get('deleted') or target.get('deletion'):
        raise BadRequest('사용 가능한 다른 조직을 선택해 주세요.')
    if mapping.get('state') != 'pending':
        if _target_id(source) == target_id:
            return dict(ok=True, id=key, targetId=target_id, revision=revision, movedUsers=0, unchanged=True, pending=False)
        previous = _target_id(source)
        mapping = dict(state='pending', targetId=target_id, revision=revision, baseRevision=revision,
                       previousTargetId=previous, actor=g.user['id'], started=time.time(),
                       affectedUsers=len(list(_affected(rows, key))),
                       audit=audit_event(f'조직 {source["name"]} 매핑 변경 / {target["name"]}으로 연결'))
        db().taxonomy.update_one({'_id': key}, {'$set': {'organizationMapping': mapping}})
        source['organizationMapping'] = mapping
        rows[key] = source
    _move_users(rows, key)
    # Verify durable completion after a partial retry rather than reporting the
    # number changed by only the last request.
    if any(user.get('orgId') != target['_id'] for user, _, target in _affected(rows, key)):
        raise Conflict('사용자 조직 반영이 아직 완료되지 않았습니다. 같은 내용으로 다시 시도해 주세요.')
    moved = mapping.get('affectedUsers', 0)
    db().taxonomy.update_one({'_id': key, 'organizationMapping.state': 'pending', 'organizationMapping.revision': revision},
        {'$set': {'organizationMapping.state': 'complete', 'organizationMapping.revision': revision + 1,
                  'organizationMapping.completed': time.time(), 'organizationMapping.movedUsers': moved},
         '$unset': {'organizationMapping.audit': ''}, '$push': {'outbox': mapping['audit']}})
    return dict(ok=True, id=key, targetId=target_id, revision=revision + 1, movedUsers=moved, pending=_audit_pending(key))
