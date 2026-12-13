"""Employee-scoped, explainable catalog search; no private detail or DB access.

All data comes from the authenticated server identity. Recommendation signals
are aggregates of current department members; they never accept a caller's user
or department identity. Candidate limits are reported rather than presented as
an exhaustive global ranking.
"""
import re
import time
import unicodedata

from flask import g, jsonify, request
from werkzeug.exceptions import BadRequest

from .storage import db
from .tool_access import can_read
from . import recommendations
from .installation_identity import SCHEMA_VERSION, active_identity, installation_hint

CANDIDATE_LIMIT = 5000
DEPARTMENT_MEMBER_LIMIT = 10000
MIN_DEPARTMENT_USERS = 5
DEPARTMENT_DAYS = 90
QUERY_FIELDS = ('name', 'workTags', 'desc', 'category', 'owner')
FIELD_WEIGHTS = {'name': 8, 'workTags': 6, 'desc': 2, 'category': 4, 'owner': 4, 'registrant': 5}
SYNONYM_GROUPS = (
    ('메일', '이메일', 'email', 'e-mail', 'mail'),
    ('회의록', '회의메모', '회의 메모', 'meeting minutes'),
    ('엑셀', 'excel', '스프레드시트', 'spreadsheet', 'xlsx', 'xlsm'),
    ('오라클', 'oracle'),
    ('스킬', 'skill'),
    ('영수증', 'receipt'),
    ('정산', '비용 처리', '경비 처리'),
    ('녹취록', '녹취', '음성 인식', '음성 기록', 'transcribe', 'transcription'),
    ('병목', '성능 개선', '실행 속도', '느려', '느린', '느려서', '느립니다'),
    ('반복 업무', '반복 작업', '반복업무', '반복작업', '반복해서 하는 일',
     '자주 하는 업무', '자주 하는 작업', '자주 하는 일'),
    ('자동화', 'automation'),
    ('요약', 'summarize', 'summary', '간추리', '핵심만', '핵심 정리'),
    ('조회', '검색', 'search', 'lookup'),
    ('보고서', 'report'),
    ('ppt', 'powerpoint', '파워포인트', '슬라이드', '발표자료', '발표 자료'),
    ('병합', '합치기', '합치', '합쳐', 'merge'),
    ('업무 기록', '작업 기록', '업무기록', '작업기록', '사용 기록', '사용기록', '업무 이력',
     '작업 이력', '업무 지도', '활동 기록', '대화 이력', '대화 기록'),
    ('이어하기', '이어서', '재개', 'resume'),
    ('만들기', '만들', '생성', '작성', '제작', 'create'),
    ('첨부파일', '첨부 파일', '첨부', 'attachment'),
    ('취합', '수집', '모으기', '모으', '모아', 'collect'),
    ('비교', '대조', '차이', '다른 부분', 'compare', 'diff'),
    ('중복', 'duplicate', 'deduplicate', 'deduplication'),
    ('삭제', '제거', '지우기', '지우', '지워', 'remove', 'delete'),
    ('알림', '통지', '리마인더', 'notification', 'notify', 'reminder'),
    ('일정', '달력', 'calendar', 'schedule'),
    ('ocr', '문자 인식', '글자 추출', '텍스트 추출', '사진 속 글자', '이미지 속 글자'),
    ('변환', 'convert', 'conversion'),
)
STOP_WORDS = {'도구', '기능', 'tool', 'tools', '찾아줘', '추천', '추천해줘',
              '우리', '우리팀', '팀', '부서', '쓸', '사용할', '알려줘',
              '좀', '줘', '주세요', '싶어', '싶어요', '싶습니다', '하고',
              '해', '할', '수', '있는', '있어', '있나요', '있을까',
              '전에', '하던', '했던', '하나로', '하고싶어', '하고싶어요',
              '싶은데', '필요해', '필요한', '필요해요', '있으면', '좋겠어',
              '좋겠어요', '찾고', '찾아주세요', '추천해주세요', '찾아줄', '있을까요',
              '자동으로', '여러', '여러개', '각각', '매번', '매일', '매주', '대신',
              '어떤', '무슨', '내가', '많이', '했는지', '하고자', '너무', '어디서'}
# Explicit everyday action forms, not an unrestricted Korean stemmer. Keep the
# original token too, so a literal tool/registrant name remains discoverable.
ACTION_FORMS = {
    '합치는': '병합', '합치고': '병합', '합칠': '병합',
    '합쳐줘': '병합', '합쳐주세요': '병합',
    '만드는': '만들기', '만들어': '만들기', '만들고': '만들기',
    '만들어줘': '만들기', '만들어주세요': '만들기',
    '이어갈': '이어하기', '이어가고': '이어하기',
    '이어가': '이어하기', '이어줘': '이어하기', '이어가줘': '이어하기',
    '이어갈래': '이어하기', '이어가는': '이어하기',
    '합쳐서': '병합', '합친': '병합', '합쳐주는': '병합',
    '모아서': '취합', '모으고': '취합', '모아주는': '취합', '모아줘': '취합',
    '모아주세요': '취합', '모은': '취합',
    '찾는': '검색', '찾아주는': '검색', '찾을': '검색',
    '지워줘': '삭제', '지워주세요': '삭제', '지우고': '삭제', '지워주는': '삭제',
    '알려주는': '알림', '알려주고': '알림',
    '간추려': '요약', '간추려줘': '요약', '간추리는': '요약',
    '바꾸는': '변환', '바꿔주는': '변환', '바꾸고': '변환',
}
# Generic words may help, but must not outweigh the subject of a longer request
# (e.g. 회의 in "회의 내용을 정리해 줘"). Apply this both before and after the
# candidate cap; popularity is still only a tie-break for text relevance.
GENERIC_TERMS = {'파일', '자료', '내용', '업무', '작업', '정리', '자동', '보고', '일을', '하는',
                 '만들기', '만들', '생성', '작성', '제작', 'create'}
# A concrete input, product or output is stronger evidence than "모아" in
# a description of an unrelated workflow. These are concepts, not tool IDs.
SUBJECTS = {'엑셀', '오라클', '영수증', '정산', '녹취록', '업무 기록', 'ocr', 'ppt', '병목', '반복 업무'}
SORT_ALIASES = {'recent': 'realtime', 'all': 'cumulative', 'total': 'cumulative'}
ALIASES = {word: group for group in SYNONYM_GROUPS for word in group}
PHRASES = [(phrase.split(), group) for phrase, group in ALIASES.items() if ' ' in phrase]

# NFKC maps compatibility initials (ㄱ) to leading jamo (ᄀ). Each modern
# initial owns 21 vowels × 28 endings in the precomposed Hangul block.
INITIAL_PATTERNS = {}
for _index, _letter in enumerate('ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'):
    _leading = chr(0x1100 + _index)
    _start = 0xAC00 + _index * 588
    INITIAL_PATTERNS[_leading] = f'[{_leading}{_letter}{chr(_start)}-{chr(_start + 587)}]'
INITIAL = re.compile(r'[\u1100-\u1112]')


def normalize(value):
    return unicodedata.normalize('NFKC', str(value or '')).casefold().strip()


def compact(value):
    return re.sub(r'\s+', '', normalize(value))


def literal_pattern(values):
    # Preserve the browser's established spacing-insensitive names (김 하늘 /
    # 김하늘). Only fixed Korean initial ranges are patterns, never user regex.
    return '|'.join(r'\s*'.join(INITIAL_PATTERNS.get(char, re.escape(char)) for char in compact(value))
                    for value in values)


def _matches(text, variant):
    """Keep Python scoring aligned with Mongo's initial-aware candidate set."""
    word = compact(variant)
    if INITIAL.search(word):
        return bool(re.search(literal_pattern((word,)), text))
    return word in text


def _query_stem(term):
    if term in ACTION_FORMS:
        return ACTION_FORMS[term]
    # Strip noun particles only when the remaining word is a known catalog
    # concept. This recognizes 엑셀로 / 메일에 without chopping arbitrary names.
    for suffix in ('으로', '에서', '에게', '부터', '까지', '처럼', '보다',
                   '들을', '들이', '만', '도', '은', '는', '이', '가', '을', '를', '에', '로', '와', '과', '의'):
        if term.endswith(suffix) and term[:-len(suffix)] in ALIASES:
            return term[:-len(suffix)]
    stem = re.sub(r'(?:해주는|해주세요|해줘|해서|하는|하기|하고|해|으로|에서|들을|들이|만|을|를)$', '', term)
    return stem if len(stem) >= 2 else term


def query_groups(query):
    # Spacing in an initialism should not broaden it to independent OR terms.
    if re.fullmatch(r'[\u1100-\u1112]+', compact(query)):
        return [(normalize(query),)]
    terms = re.findall(r'[\w]+(?:-[\w]+)*', normalize(query), flags=re.UNICODE)
    groups, index = {}, 0
    stems = [_query_stem(word) for word in terms]
    while index < len(terms):
        term, count = terms[index], 1
        stem = stems[index]
        # Recognize spaced phrases as one concept (PPT / 발표 자료), avoiding
        # duplicate relevance points from several names for the same thing.
        group = None
        for words, values in PHRASES:
            if index + len(words) <= len(terms) and all(
                    word in (terms[i], stems[i]) for i, word in enumerate(words, index)):
                group, count = values, len(words)
                term = ' '.join(terms[index:index + count])
                break
        index += count
        if group is None:
            if term in STOP_WORDS or stem in STOP_WORDS:
                continue
            group = ALIASES.get(term) or ALIASES.get(stem) or (stem,)
        variants = groups.setdefault(group, list(group))
        if term not in variants:
            variants.append(term)
    # "어떤 일을 했는지 보고 싶어" describes work history. The sequence
    # "일을" can also sit inside "파일을" and "보고" inside "보고서".
    text = compact(query)
    if len(groups) > 12:
        raise BadRequest('검색 핵심 단어는 12개 이내로 입력하세요.')
    if (ALIASES['이어하기'] in groups or
            (re.search(r'(어떤|무슨)(일|업무|작업)|뭐했|무엇을했', text)
             and re.search(r'지난|최근|이번|어제|예전|했|하던|해왔', text))):
        history = ALIASES['업무 기록']
        groups.setdefault(history, list(history))
    # Punctuation is literal; a query such as .* must not match the catalog.
    return ([tuple(variants) for variants in groups.values()] or [(normalize(query),)]) if query else []


def group_importance(variants):
    if variants[0] in SUBJECTS:
        return 8
    return 1 if variants[0] in GENERIC_TERMS else 4


def _candidate_groups(groups):
    """Skip generic-only hits before totals, facets and pagination are computed."""
    subjects = [group for group in groups if group[0] in SUBJECTS]
    if subjects:
        # A dedicated resume action remains useful even without the word history.
        return subjects + [group for group in groups if group[0] == '이어하기']
    specific = [group for group in groups if group_importance(group) > 1]
    return specific if len(specific) >= 2 else groups


def _interpretation(q, groups, total, selected):
    info = {'method': 'local_concept_matching', 'concepts': [variants[0] for variants in groups]}
    if not q or q.startswith('/'):
        return info
    if not total:
        info['hint'] = '일치하는 도구를 찾지 못했습니다. 입력 자료와 원하는 결과를 알려 주세요.'
    elif selected and len(groups) > 1:
        # Surface uncertainty rather than interpreting a subject match as
        # confirmation that a requested operation is supported.
        actions = [v for v in groups if v[0] in {
            '취합', '병합', '요약', '비교', '삭제', '변환', '정산', '녹취록', '자동화'}]
        first = selected[0]
        text = compact(' '.join([first['name'], first['desc'], *first['workTags']]))
        missing = [v[0] for v in actions if not any(compact(word) in text for word in v)]
        if missing:
            info['hint'] = ('첫 번째 후보의 설명에서 ' + ', '.join(missing)
                            + ' 지원을 확인하지 못했습니다. 입력 자료와 원하는 결과를 확인해 주세요.')
    return info


def relevance(row, query, groups, registrant_name=''):
    data = row['data']
    values = {key: [compact(x) for x in data.get(key, [])]
              if isinstance(data.get(key), list) else [compact(data.get(key, ''))]
              for key in QUERY_FIELDS}
    values['registrant'] = [compact(registrant_name)]
    exact = bool(query and (compact(data.get('name')) == compact(query)
                           or str(row['_id']) == query.strip()
                           or (INITIAL.search(compact(query)) and
                               re.fullmatch(literal_pattern((query,)), compact(data.get('name'))))))
    matched, weight, fields = 0, 0, set()
    for variants in groups:
        hits = [key for key, texts in values.items()
                if any(_matches(text, variant) for variant in variants for text in texts)]
        if hits:
            matched += group_importance(variants)
            weight += max(FIELD_WEIGHTS[key] for key in hits)
            fields.update(hits)
    return exact, matched, weight, sorted(fields)


def _first(field):
    """Use the legacy created date only when the newer field is absent."""
    return {'$cond': [{'$eq': [{'$type': '$' + field}, 'missing']}, '$created', '$' + field]}


def _statistics(ids, now):
    """Bulk equivalent of mongo_activity.statistics, with parity regression tests.

    Aggregate on the DB instead of transferring every activity row. Download
    rows are deduplicated by (tool, user) using their earliest counted date,
    exactly as the shared web ranking does. Updates with a null first date do
    not count. Likes use their original date even after unlike/re-like.
    """
    result = {tid: dict(likes=0, downloads=0, views=0, recentLikes=0, recentDownloads=0,
                       rankScore=0, totalRankScore=0) for tid in ids}
    if not ids:
        return result
    cutoff = now - 7 * 86400
    rows = db().activity_state.aggregate([
        {'$match': {'tool': {'$in': ids}}},
        {'$facet': {
            'views': [
                {'$match': {'kind': 'view'}},
                {'$group': {'_id': '$tool', 'count': {'$sum': '$count'}}},
            ],
            'likes': [
                {'$match': {'kind': 'like', 'liked': True}},
                {'$set': {'first': _first('firstLikedAt')}},
                {'$group': {'_id': '$tool', 'count': {'$sum': 1}, 'recent': {'$sum': {
                    '$cond': [{'$and': [{'$gte': ['$first', cutoff]}, {'$lte': ['$first', now]}]}, 1, 0]}}}},
            ],
            'downloads': [
                {'$match': {'kind': 'download', 'count': {'$gt': 0}}},
                {'$set': {'first': _first('firstDownloadedAt')}},
                {'$match': {'first': {'$ne': None}}},
                {'$group': {'_id': {'tool': '$tool', 'user': '$user'}, 'first': {'$min': '$first'}}},
                {'$group': {'_id': '$_id.tool', 'count': {'$sum': 1}, 'recent': {'$sum': {
                    '$cond': [{'$and': [{'$gte': ['$first', cutoff]}, {'$lte': ['$first', now]}]}, 1, 0]}}}},
            ],
        }},
    ], maxTimeMS=5000)
    for group in rows:
        for row in group['views']:
            result[row['_id']]['views'] = row['count']
        for kind, recent in [('likes', 'recentLikes'), ('downloads', 'recentDownloads')]:
            for row in group[kind]:
                result[row['_id']][kind] = row['count']
                result[row['_id']][recent] = row['recent']
    for values in result.values():
        values['rankScore'] = values['recentLikes'] * 2 + values['recentDownloads']
        values['totalRankScore'] = values['likes'] * 2 + values['downloads']
    return result


def _department_members(meta):
    # Only authenticated SSO profile fields identify peers, never a requested
    # organization filter or the tool's editable catalog organization label.
    code = g.user.get('dept_cd')
    code = code.strip() if isinstance(code, str) else ''
    name = g.user.get('dept')
    name = name.strip() if isinstance(name, str) else ''
    # Common/default labels are not evidence of membership in one department.
    usable_name = bool(name and name not in {'공통', '전체', '미지정', '기타', '없음', '-'})
    identity = {'dept_cd': code} if code else ({'dept': name} if usable_name else None)
    if identity is None:
        return []
    meta['identitySource'] = 'department_code' if code else 'department_name'
    members = list(db().users.find(
        {**identity, 'enabled': {'$ne': False}, '_id': {'$ne': g.user['id']}},
        {'_id': 1, 'dept_cd': 1}).limit(DEPARTMENT_MEMBER_LIMIT + 1))
    if len(members) > DEPARTMENT_MEMBER_LIMIT:
        meta['status'] = 'department_too_large'
        return []
    if not code:
        codes = {value.strip() for row in members
                 if isinstance(value := row.get('dept_cd'), str) and value.strip()}
        # Identical names can belong to separate organizations. Without the
        # requester's code there is no safe way to choose between them.
        if len(codes) > 1:
            meta['status'] = 'department_ambiguous'
            return []
    meta['status'] = 'insufficient_sample'
    return members


def _department_signals(ids, now):
    meta = {'status': 'department_unknown', 'windowDays': DEPARTMENT_DAYS,
            'minimumDistinctUsers': MIN_DEPARTMENT_USERS, 'identitySource': None}
    if not ids:
        return {}, meta
    members = _department_members(meta)
    if len(members) < MIN_DEPARTMENT_USERS:
        return {}, meta
    cutoff = now - DEPARTMENT_DAYS * 86400
    rows = db().activity_state.aggregate([
        {'$match': {'tool': {'$in': ids}, 'user': {'$in': [r['_id'] for r in members]}}},
        {'$set': {'first': {'$cond': [{'$eq': ['$kind', 'like']},
                                   _first('firstLikedAt'), _first('firstDownloadedAt')]}}},
        {'$match': {'$or': [{'kind': 'like', 'liked': True},
                           {'kind': 'download', 'count': {'$gt': 0}}],
                    'first': {'$ne': None}}},
        {'$group': {'_id': {'tool': '$tool', 'user': '$user', 'kind': '$kind'},
                    'first': {'$min': '$first'}}},
        {'$match': {'first': {'$gte': cutoff, '$lte': now}}},
        {'$group': {'_id': {'tool': '$_id.tool', 'user': '$_id.user'},
                    'score': {'$sum': {'$cond': [{'$eq': ['$_id.kind', 'like']}, 2, 1]}}}},
        {'$group': {'_id': '$_id.tool', 'distinctUsers': {'$sum': 1}, 'score': {'$sum': '$score'}}},
        {'$match': {'distinctUsers': {'$gte': MIN_DEPARTMENT_USERS}}},
    ], maxTimeMS=5000)
    signals = {row['_id']: {'distinctUsers': row['distinctUsers'], 'score': row['score']} for row in rows}
    meta['status'] = 'applied' if signals else 'insufficient_sample'
    return signals, meta


def _candidates(query, projection, q, groups, registrant_matches, mode, declarations):
    if not q:
        if mode == 'recommended':
            return list(db().tools.aggregate([
                {'$match': query}, {'$project': projection},
                {'$set': {'_recommendationActive': recommendations.active_expression()}},
                {'$sort': {'_recommendationActive': -1, '_id': 1}},
                {'$limit': CANDIDATE_LIMIT},
            ], maxTimeMS=5000))
        return list(db().tools.find(query, projection).sort('_id', 1).limit(CANDIDATE_LIMIT))
    # Select the best lexical matches before applying the candidate cap. An
    # arbitrary first/last N slice would hide an exact name match in a large
    # catalog. Mongo fields were validated on registration; no user pipeline
    # operators or unescaped regex are accepted here.
    text_fields = {key: ('$data.' + key if key != 'workTags' else {
        '$reduce': {'input': {'$ifNull': ['$data.workTags', []]}, 'initialValue': '',
                    'in': {'$concat': ['$$value', ' ', '$$this']}}}) for key in QUERY_FIELDS}
    group_hits, group_weights = [], []
    for variants in groups:
        pattern = literal_pattern(variants)
        hits = {key: {'$regexMatch': {'input': {'$ifNull': [value, '']}, 'regex': pattern, 'options': 'i'}}
                for key, value in text_fields.items()}
        # Actual registering account names are resolved once, separate from the
        # editable contact label in data.owner. Only owner IDs enter the pipeline.
        matching_ids = [uid for uid, name in registrant_matches.items()
                        if any(_matches(compact(name), variant) for variant in variants)]
        hits['registrant'] = {'$in': ['$owner', {'$literal': matching_ids}]}
        group_hits.append({'$cond': [{'$or': list(hits.values())}, group_importance(variants), 0]})
        group_weights.append({'$max': [{'$cond': [hit, FIELD_WEIGHTS[key], 0]} for key, hit in hits.items()]})
    # Include the active release and revision so a concurrent version change
    # cannot transfer an installation-name match to a different release.
    release_key = ['$_id', '$active', '$revision']
    exact_keys = [key for key, exact in declarations.items() if exact]
    partial_keys = [key for key, exact in declarations.items() if not exact]
    return list(db().tools.aggregate([
        {'$match': query}, {'$project': projection},
        {'$set': {
            '_searchDeclaration': {'$in': [release_key, {'$literal': exact_keys}]},
            '_searchPartial': {'$in': [release_key, {'$literal': partial_keys}]},
            '_searchExact': {'$or': [
                {'$regexMatch': {'input': {'$ifNull': ['$data.name', '']},
                                 'regex': '^' + literal_pattern([q]) + '$', 'options': 'i'}},
                {'$eq': [{'$toString': '$_id'}, {'$literal': q}]}]},
            '_searchMatches': {'$sum': group_hits}, '_searchWeight': {'$sum': group_weights},
            '_recommendationActive': recommendations.active_expression() if mode == 'recommended' else False,
        }},
        {'$sort': {'_searchDeclaration': -1, '_searchExact': -1, '_searchPartial': -1, '_searchMatches': -1,
                   '_searchWeight': -1, '_recommendationActive': -1, '_id': 1}},
        {'$limit': CANDIDATE_LIMIT},
    ], maxTimeMS=5000))


def _installation_matches(name, *, skill_only, filters):
    """Match only readable, active declarations before counting or computing facets."""
    from .storage import all_admin_ids

    # Do not load old archives for unrelated types/platforms or when only a
    # retired release lacks stored metadata. The normal path is DB-only.
    conditions = [filters, {'active': {'$exists': True}}, {
        '$or': [{'versions.installationIdentity.name': {'$regex': re.escape(name), '$options': 'i'}},
                {'versions': {'$elemMatch': {'installationIdentitySchema': {'$ne': SCHEMA_VERSION},
                                             'name': {'$regex': r'\.(?:zip|md|axextension)$', '$options': 'i'},
                                             'path': {'$type': 'string'}}}}]}]
    if skill_only:
        conditions.append({'data.type': 'Skill'})
    rows = list(db().tools.find({'$and': conditions}, {
        'owner': 1, 'data.approval': 1, 'departmentGrants': 1, 'active': 1, 'revision': 1,
        'data.type': 1, 'versions.n': 1, 'versions.deleted': 1, 'versions.withdrawn': 1,
        'versions.path': 1, 'versions.name': 1, 'versions.sha': 1, 'versions.package.entryPoint': 1,
        'versions.data.installProfile': 1, 'versions.installationIdentity': 1,
        'versions.installationIdentitySchema': 1}, max_time_ms=5000))
    if not rows:
        return {}
    uid = g.user['id']
    admin = uid in all_admin_ids()
    profile = db().users.find_one({'_id': uid}) if any(r.get('departmentGrants') for r in rows) else g.user
    grants = {r['tool'] for r in db().access.find(
        {'user': uid, 'tool': {'$in': [r['_id'] for r in rows]}, 'granted': True}, {'tool': 1})}
    matches = {}
    term = name.casefold()
    for row in rows:
        if not can_read(row, uid, profile, administrator=admin, personal_grant=row['_id'] in grants):
            continue
        # Legacy releases have no stored identity. Read only the authorized
        # active declaration via the existing bounded, cached archive reader.
        if not row.get('active'):
            continue
        identity = active_identity(row, readable=True)
        if identity and (not skill_only or identity['kind'] == 'skill'):
            installed = identity['name'].casefold()
            if term in installed:
                matches[row['_id'], row['active'], row.get('revision')] = installed == term
    return matches


def _installation_filters(declarations):
    # A fragment can span many tools. Group their IDs rather than emitting
    # thousands of individual $or branches with identical release checks.
    batches = {}
    for tid, active, revision in declarations:
        batches.setdefault((active, revision), []).append(tid)
    return [{'_id': {'$in': ids}, 'active': active, 'revision': revision}
            for (active, revision), ids in batches.items()]


def _organization_filter(value):
    """Older MCP clients send both organization IDs and display names as orgId."""
    value = value.strip()
    matches = list(db().taxonomy.find({
        'kind': 'organization', 'deleted': {'$ne': True},
        '$or': [{'_id': value}, {'name': value}],
    }, {'_id': 1}))
    if any(row['_id'] == value for row in matches):
        return {'data.orgId': value}
    if len(matches) > 1:
        raise BadRequest('같은 이름의 조직이 여러 개입니다. 조직 ID를 선택해 주세요.')
    # Names are authoritative only for older rows with no orgId. Renamed
    # organizations must not appear under an unrelated, re-used name.
    return {'$or': [{'data.orgId': matches[0]['_id'] if matches else value},
                    {'data.orgId': {'$in': [None, '']}, 'data.org': value}]}


def search_catalog():
    from .mongo_api import TYPE_ALIASES
    from .storage import all_admin_ids

    q = request.args.get('q', '').strip()
    if len(q) > 200:
        raise BadRequest('검색어는 200자 이내로 입력하세요.')
    try:
        limit, offset = int(request.args.get('limit', '20')), int(request.args.get('offset', '0'))
    except ValueError:
        raise BadRequest('limit와 offset은 정수입니다.') from None
    if not 1 <= limit <= 100 or not 0 <= offset <= 100000:
        raise BadRequest('limit는 1~100, offset은 0~100000입니다.')
    mode = SORT_ALIASES.get(request.args.get('sort', 'recommended'), request.args.get('sort', 'recommended'))
    if mode not in {'recommended', 'realtime', 'cumulative', 'newest', 'name', 'downloads'}:
        raise BadRequest('정렬은 recommended, realtime, cumulative, newest, name, downloads 중 선택하세요.')
    query = {'deleted': {'$ne': True}, 'purge': {'$exists': False}}
    kind = request.args.get('type', '')
    if kind:
        kind = TYPE_ALIASES.get(kind, kind)
        if kind not in {'MCP/Tool', 'Skill', '플러그인/하네스'}:
            raise BadRequest('도구 유형을 확인하세요.')
        query['data.type'] = {'$in': [kind] + [k for k, v in TYPE_ALIASES.items() if v == kind]}
    if request.args.get('categoryId'):
        query['data.categoryId'] = request.args['categoryId']
    elif request.args.get('category'):
        category = request.args['category']
        ids = [row['_id'] for row in db().taxonomy.find({'kind': 'category', 'name': category}, {'_id': 1})]
        query.setdefault('$and', []).append({'$or': [{'data.categoryId': {'$in': ids}}, {'data.category': category}]})
    platform = request.args.get('platform', '')
    if platform:
        if platform not in {'Claude', 'ChatGPT', '기타'}:
            raise BadRequest('프로그램을 확인하세요.')
        query['data.platform'] = platform

    command = re.fullmatch(r'/([a-zA-Z0-9_-]{1,100})', q)
    groups = [(command[1],)] if command else query_groups(q)
    registrant_matches = {}
    declarations = {}
    if command:
        declarations = _installation_matches(command[1], skill_only=True, filters=query)
        query.update({'$or': _installation_filters(declarations)} if declarations else {'_id': {'$in': []}})
    elif q:
        if re.fullmatch(r'[a-zA-Z0-9._-]{1,100}', q) and re.search(r'[a-zA-Z0-9]', q):
            declarations = _installation_matches(q, skill_only=False, filters=query)
        patterns = list(dict.fromkeys(word for group in _candidate_groups(groups) for word in group))
        pattern = literal_pattern(patterns)
        # A single account-name lookup also lets registrant-only matches enter
        # the lexical candidate cap. Never accept a caller's asserted owner.
        registrant_matches = {user['_id']: user['name'] for user in db().users.find(
            {'name': {'$regex': pattern, '$options': 'i'}}, {'name': 1}, max_time_ms=5000)}
        alternatives = [{'data.' + field: {'$regex': pattern, '$options': 'i'}} for field in QUERY_FIELDS]
        if registrant_matches:
            alternatives.append({'owner': {'$in': list(registrant_matches)}})
        if q.isascii() and q.isdigit() and int(q) < 2 ** 63:
            alternatives.append({'_id': int(q)})
        query['$or'] = alternatives + _installation_filters(declarations)
    # Facets describe the same text/type/category candidates before selecting
    # an organization. Compute in Mongo, before the evaluation cap, and only
    # when requested by the browser; MCP clients keep their bounded read path.
    facet_rows = []
    if request.args.get('facets') == 'organizations':
        facet_rows = list(db().tools.aggregate([
            {'$match': query},
            {'$group': {'_id': {'id': '$data.orgId', 'name': '$data.org'}, 'count': {'$sum': 1}}},
        ], maxTimeMS=5000))
    if request.args.get('orgId'):
        query.setdefault('$and', []).append(_organization_filter(request.args['orgId']))
    elif request.args.get('org'):
        organization = request.args['org']
        ids = [row['_id'] for row in db().taxonomy.find({'kind': 'organization', 'name': organization}, {'_id': 1})]
        query.setdefault('$and', []).append({'$or': [{'data.orgId': {'$in': ids}}, {'data.org': organization}]})

    projection = {('data.' + k): 1 for k in (*QUERY_FIELDS, 'type', 'platform', 'org', 'orgId', 'categoryId', 'approval', 'owner')}
    projection.update(owner=1, created=1, departmentGrants=1, active=1, revision=1, recommendationBadge=1)
    # Only release validity fields participate; no filenames, paths or package data.
    projection.update({'versions.n': 1, 'versions.deleted': 1, 'versions.withdrawn': 1})
    total = db().tools.count_documents(query, maxTimeMS=5000)
    rows = _candidates(query, projection, q, groups, registrant_matches, mode, declarations)
    # Resolve actual registering accounts in one query, not a user lookup per
    # result. data.owner is an editable contact label, not the registrar.
    registrants = {user['_id']: user.get('name', '') for user in db().users.find(
        {'_id': {'$in': list({row.get('owner') for row in rows} - {None})}}, {'name': 1})}
    ids = [r['_id'] for r in rows]
    now = time.time()
    stats = _statistics(ids, now)
    signals, recommendation = _department_signals(ids, now) if mode == 'recommended' else ({}, {
        'status': 'not_used_for_ranking', 'windowDays': DEPARTMENT_DAYS,
            'minimumDistinctUsers': MIN_DEPARTMENT_USERS, 'identitySource': None})
    recommendation['explanation'] = {
        'applied': '최근 90일 같은 부서의 서로 다른 구성원 5명 이상이 활용한 경우에만 추천에 반영합니다.',
        'insufficient_sample': '같은 부서 활용 표본이 부족한 항목은 검색 관련도, 추천 표시와 전사 집계를 참고합니다.',
        'department_unknown': '확인된 부서 코드나 부서명이 없어 조직 선호를 사용하지 않습니다.',
        'department_ambiguous': '같은 부서명에 여러 부서 코드가 있어 조직 선호를 생략했습니다. 검색 관련도, 추천 표시와 전체 집계를 참고합니다.',
        'department_too_large': '부서 구성원 범위가 커 조직 선호를 생략했습니다. 검색 관련도, 추천 표시와 전사 집계를 참고합니다.',
        'not_used_for_ranking': '이 정렬은 조직 선호를 반영하지 않습니다.',
    }[recommendation['status']]
    taxonomy_ids = {r['data'].get(key) for r in rows for key in ('orgId', 'categoryId')}
    taxonomy_ids.update(row['_id'].get('id') for row in facet_rows)
    taxonomy = {r['_id']: r['name'] for r in db().taxonomy.find({'_id': {'$in': list(taxonomy_ids - {None})}}, {'name': 1})}
    granted = {r['tool'] for r in db().access.find(
        {'user': g.user['id'], 'tool': {'$in': ids}, 'granted': True}, {'tool': 1})}
    is_admin = g.user['id'] in all_admin_ids()
    # Exact stored SSO fields are needed only for department-granted rows;
    # public/personal checks reuse authentication without a second user query.
    profile = (db().users.find_one({'_id': g.user['id']})
               if any(row.get('departmentGrants') for row in rows) else g.user)
    liked = {r['tool'] for r in db().activity_state.find(
        {'user': g.user['id'], 'tool': {'$in': ids}, 'kind': 'like', 'liked': True}, {'tool': 1})}
    prepared = []
    labels = {'name': '이름', 'workTags': '관련 업무 태그', 'desc': '설명', 'category': '업무 분류',
              'owner': '담당자 이름', 'registrant': '등록자 이름'}
    for row in rows:
        tid, data = row['_id'], row['data']
        declared = bool(row.get('_searchDeclaration'))
        partial = bool(row.get('_searchPartial'))
        exact, matches, weight, fields = ((True, 1, 1, []) if command else
            relevance(row, q, groups, registrants.get(row.get('owner'), '')))
        signal = signals.get(tid)
        curated = recommendations.is_active(row)
        metric = stats[tid]
        recent = mode == 'realtime'
        rank_key = (-(metric['rankScore'] if recent else metric['totalRankScore']),
                    -(metric['recentDownloads'] if recent else metric['downloads']),
                    -(metric['recentLikes'] if recent else metric['likes']),
                    -row.get('created', 0), tid)
        if mode == 'recommended':
            # Curation and organization preference only break equal textual
            # relevance; neither can outrank a stronger search match.
            key = (-int(declared), -int(exact), -int(partial), -matches, -weight, -int(curated),
                   -min(15, signal['score'] if signal else 0), *rank_key)
        elif mode == 'newest':
            key = (-row.get('created', 0), tid)
        elif mode == 'name':
            key = (normalize(data.get('name')), tid)
        elif mode == 'downloads':
            key = (-metric['downloads'], -row.get('created', 0), tid)
        else:
            key = rank_key
        reasons = []
        if command and declared:
            reasons.append('현재 배포 버전의 스킬 호출명이 정확히 일치합니다.')
        elif declared:
            reasons.append('현재 배포 버전의 설치 이름이 정확히 일치합니다.')
        elif partial:
            reasons.append('현재 배포 버전의 설치 이름에 검색어가 포함됩니다.')
        elif exact:
            if INITIAL.search(compact(q)):
                reasons.append('도구 이름이 입력한 초성과 일치합니다.')
            else:
                reasons.append('이름 또는 항목 번호가 정확히 일치합니다.')
        elif fields:
            reasons.append('검색어 또는 비슷한 업무 표현이 ' + ', '.join(labels[f] for f in fields) + '에 포함됩니다.')
        if signal:
            reasons.append(f'최근 {DEPARTMENT_DAYS}일 같은 부서 구성원 {signal["distinctUsers"]}명이 좋아요 또는 최초 다운로드로 활용했습니다.')
        if mode in {'realtime', 'cumulative'}:
            reasons.append(('최근 7일' if recent else '전체 기간') + ' 좋아요 × 2 + 다운로드 수 × 1 기준입니다.')
        elif mode == 'recommended' and (metric['likes'] or metric['downloads']):
            reasons.append(f'전체 기간 좋아요 {metric["likes"]}개, 다운로드 {metric["downloads"]}회를 참고했습니다.')
        elif mode == 'downloads':
            reasons.append('전체 기간 다운로드 수가 많은 순서입니다.')
        elif mode == 'name':
            reasons.append('도구 이름 순서입니다.')
        if not reasons:
            reasons.append('최근 등록 순서입니다.' if mode == 'newest' else '검색 관련도가 같은 경우 전사 누적 집계를 참고합니다.')
        access = can_read(row, g.user['id'], profile, administrator=is_admin,
                          personal_grant=tid in granted)
        badge = recommendations.public_badge(row, readable=access, administrator=is_admin)
        if curated:
            reasons.append('추천 도구입니다.' + (' ' + badge['reason'] if badge['reason'] else ''))
        item = {k: data.get(k, [] if k == 'workTags' else '') for k in ('name', 'desc', 'platform', 'org', 'orgId', 'category', 'workTags')}
        item.update(id=tid, active=row.get('active'), type=TYPE_ALIASES.get(data.get('type'), data.get('type')),
                    owner=data.get('owner', ''), registrantId=row.get('owner'),
                    registrantName=registrants.get(row.get('owner'), '') or '등록자 정보 없음',
                    org=taxonomy.get(data.get('orgId'), data.get('org', '')),
                    category=taxonomy.get(data.get('categoryId'), data.get('category', '')),
                    access='approved' if access else 'permission_required',
                    statistics=metric, reasons=reasons, liked=tid in liked, recommendationBadge=badge,
                    installationIdentity=None, installedSkillName='',
                    departmentPreference=({'status': 'applied', 'distinctUsers': signal['distinctUsers'],
                                           'identitySource': recommendation['identitySource']}
                                          if signal else {'status': recommendation['status'] if recommendation['status'] != 'applied' else 'insufficient_sample'}))
        prepared.append((key, item))
    prepared.sort(key=lambda pair: pair[0])
    complete = total <= CANDIDATE_LIMIT
    available = len(prepared)
    selected = [item for _, item in prepared[offset:offset + limit]]
    readable_ids = [item['id'] for item in selected if item['access'] == 'approved']
    if readable_ids:
        # Read artifact declarations only for this page, never for every search
        # candidate. Release/version checks keep a concurrent publish from mixing
        # a new installation name into an older catalog summary.
        names_projection = {'data.type': 1, 'active': 1, 'revision': 1, 'deleted': 1, 'purge': 1,
                            'versions.n': 1, 'versions.deleted': 1, 'versions.withdrawn': 1,
                            'versions.name': 1, 'versions.path': 1, 'versions.sha': 1,
                            'versions.data.installProfile': 1, 'versions.package.entryPoint': 1,
                            'versions.packageWarning': 1,
                            'versions.installationIdentity': 1, 'versions.installationIdentitySchema': 1}
        name_tools = {tool['_id']: tool for tool in db().tools.find({'_id': {'$in': readable_ids}}, names_projection)}
        revisions = {row['_id']: row.get('revision') for row in rows}
        for item in selected:
            tool = name_tools.get(item['id'])
            if (not tool or item['access'] != 'approved' or tool.get('active') != item['active']
                    or tool.get('revision') != revisions[item['id']]):
                continue
            identity = active_identity(tool, readable=True)
            item['installationIdentity'] = identity
            if identity and identity['kind'] == 'skill':
                item['installedSkillName'] = identity['name']
            if hint := installation_hint(tool, item):
                item['installationHint'] = hint
    facets = None
    if request.args.get('facets') == 'organizations':
        organizations = {}
        for row in facet_rows:
            identity = row['_id']
            name = taxonomy.get(identity.get('id'), identity.get('name', ''))
            key = identity.get('id') or name
            value = organizations.setdefault(key, dict(id=identity.get('id'), name=name, count=0))
            value['count'] += row['count']
        facets = dict(organizations=list(organizations.values()),
                      total=sum(row['count'] for row in facet_rows))
    return jsonify(items=selected, total=total,
                   nextOffset=offset + limit if offset + limit < available else None,
                   sort=mode, dataAsOf=now, recommendation=recommendation, facets=facets,
                   queryInterpretation=_interpretation(q, groups, total, selected),
                   complete=complete, evaluatedCount=available, candidateLimit=CANDIDATE_LIMIT,
                   warning=None if complete else '검색 결과가 많아 일부 후보만 평가했습니다. 조직, 유형, 검색어로 범위를 좁혀 주세요. 전체 순위가 아닙니다.')
