#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Inspect registration settings without executing configuration or opening DBs.

Python 3.8+, standard library only. Output excludes keys, DB names/URIs and
configuration source. This checks this command's environment, not a live worker.
"""
import argparse
import ast
import io
import json
import os
from pathlib import Path
import re
import sys
import tokenize


NAMES = ('PTAI_AX_REGISTRATION_ENABLED', 'PTAI_AX_REGISTRATION_KEY',
         'PTAI_AX_REGISTRATION_COLLECTION', 'PTAI_DATA_MODE')
DEFAULTS = dict(zip(NAMES, (False, '', 'ax_workspace_version_users', 'mongodb')))
COLLECTION = re.compile(r'ax_workspace_[A-Za-z0-9_-]{1,80}\Z')
UNKNOWN = object()
MAX_CONFIG = 131072


def is_file(path):
    try:
        return path.is_file()
    except (OSError, ValueError):
        return False


def literal_settings(path):
    """Read only literals; any executable/conditional configuration is unknown."""
    try:
        if not path.exists():
            return {}, 'missing'
        with path.open('rb') as stream:
            raw = stream.read(MAX_CONFIG + 1)
        if len(raw) > MAX_CONFIG:
            return {}, 'too_large'
        encoding, _ = tokenize.detect_encoding(io.BytesIO(raw).readline)
        tree = ast.parse(raw.decode(encoding), filename='runtime_config.py')
    except (OSError, UnicodeError, SyntaxError, LookupError, ValueError, RecursionError):
        return {}, 'unreadable'
    variables, mapping, partial = {}, {}, False
    for statement in tree.body:
        if isinstance(statement, ast.Expr) and isinstance(statement.value, ast.Constant):
            continue  # A module docstring has no effect on settings.
        if isinstance(statement, ast.Pass):
            continue
        if not isinstance(statement, (ast.Assign, ast.AnnAssign)):
            partial = True
            continue
        targets = statement.targets if isinstance(statement, ast.Assign) else [statement.target]
        if any(not isinstance(target, ast.Name) for target in targets):
            partial = True
            continue
        if any(isinstance(node, (ast.Call, ast.Await, ast.Yield, ast.NamedExpr))
               for node in ast.walk(statement)):
            partial = True
        for target in targets:
            if target.id not in NAMES and target.id != 'SETTINGS':
                continue
            try:
                value = ast.literal_eval(statement.value)
            except (ValueError, TypeError, SyntaxError, RecursionError, MemoryError):
                value, partial = UNKNOWN, True
            if target.id == 'SETTINGS':
                if value is UNKNOWN:
                    mapping = {name: UNKNOWN for name in NAMES}
                elif not isinstance(value, dict):
                    return {}, 'invalid_settings'
                else:
                    mapping = {name: value[name] for name in NAMES if name in value}
            else:
                variables[target.id] = value
    # Match config.settings(): final uppercase variables override SETTINGS.
    return {**mapping, **variables}, 'partial' if partial else 'literal'


def deployment_status(base):
    """Static deployment hints, without importing either application module."""
    loader = base / 'config.py'
    module = base / 'backend/app_registrations.py'
    supported = False
    if is_file(loader):
        try:
            with loader.open('rb') as stream:
                raw = stream.read(MAX_CONFIG + 1)
            if len(raw) > MAX_CONFIG:
                raise ValueError()
            encoding, _ = tokenize.detect_encoding(io.BytesIO(raw).readline)
            tree = ast.parse(raw.decode(encoding), filename='config.py')
            markers = {node.value for node in ast.walk(tree)
                       if isinstance(node, ast.Constant) and isinstance(node.value, str)}
            markers |= {node.arg for node in ast.walk(tree) if isinstance(node, ast.keyword)}
            supported = {'AX_REGISTRATION_ENABLED', 'AX_REGISTRATION_KEY',
                         'AX_REGISTRATION_COLLECTION'} <= markers
        except (OSError, UnicodeError, SyntaxError, LookupError, ValueError, RecursionError):
            supported = None
    exists = is_file(module)
    ready = False if supported is False or not exists else supported
    return dict(settingsLoaderExists=is_file(loader),
                settingsLoaderSupportsRegistration=supported,
                registrationModuleExists=exists, deploymentReady=ready)


def check_configuration(path, environ=None):
    path = Path(path)
    environment = os.environ if environ is None else environ
    private, status = literal_settings(path)
    values, origins, overrides = {}, {}, []
    for name in NAMES:
        override = environment.get(name)
        if override:
            values[name], origins[name] = override, 'environment'
            overrides.append(name)
        elif name in private:
            values[name], origins[name] = private[name], 'runtime_config.py'
        else:
            values[name], origins[name] = DEFAULTS[name], 'default'
    enabled = values[NAMES[0]]
    if isinstance(enabled, str) and enabled.strip().lower() in ('true', 'false'):
        enabled = enabled.strip().lower() == 'true'
    elif not isinstance(enabled, bool):
        enabled = None
    key = values[NAMES[1]]
    key = str(key) if key is not UNKNOWN else UNKNOWN
    key_length = len(key) if key is not UNKNOWN else None
    key_valid = None if key is UNKNOWN else 32 <= len(key) <= 256
    if key_valid:
        try:
            key.encode('utf-8')
        except UnicodeError:
            key_valid = False
    collection = values[NAMES[2]]
    collection = str(collection).strip() if collection is not UNKNOWN else UNKNOWN
    collection_valid = None if collection is UNKNOWN else bool(COLLECTION.fullmatch(collection))
    mode = values[NAMES[3]]
    mode = str(mode).strip().lower() if mode is not UNKNOWN else UNKNOWN
    issues = []
    if enabled is not True:
        issues.append('enabled_not_true' if enabled is False else 'enabled_unverifiable')
    if key_valid is not True:
        issues.append('key_invalid' if key_valid is False else 'key_unverifiable')
    if collection_valid is not True:
        issues.append('collection_invalid' if collection_valid is False else 'collection_unverifiable')
    if mode != 'mongodb':
        issues.append('data_mode_not_mongodb' if mode is not UNKNOWN else 'data_mode_unverifiable')
    reliable = status in ('literal', 'missing')
    if not reliable:
        issues.insert(0, 'configuration_not_safely_evaluated')
    ready = not issues if reliable else None
    return dict(schemaVersion=1, toolVersion='1.0.0-config',
                configFileName=path.name, configFileExists=is_file(path),
                parsingStatus=status, environmentOverrides=overrides, valueSources=origins,
                enabled=enabled, dataMode=mode if mode in ('mongodb', 'dummy') else 'unverified',
                keyLength=key_length, keyValid=key_valid, collectionValid=collection_valid,
                collectionName=collection if collection_valid and collection != key else None,
                deployment=deployment_status(path.parent),
                configuredApiReady=ready, issues=issues,
                notes=['설정 파일을 실행하지 않고 리터럴만 읽었습니다. 웹과 DB에 연결하지 않습니다.',
                       '키 원문, DB 이름과 연결 주소는 출력하지 않습니다.',
                       '현재 명령을 실행한 환경 기준입니다. 실제 웹 실행기의 환경변수가 다를 수 있습니다.',
                       '배포 파일은 정적으로만 확인하며, 실행 중인 웹에 반영됐는지를 확인한 것은 아닙니다.',
                       'import, 함수 호출이나 조건식이 있으면 안전한 확인 불가로 표시합니다.'])


def report_text(result):
    labels = {True: '정상', False: '설정 확인 필요', None: '안전한 확인 불가'}
    lines = ['P&T AI SQUARE 집계 서버 설정 점검', '=' * 48,
             '설정 파일 이름: ' + result['configFileName'],
             '설정 파일 존재: ' + str(result['configFileExists']),
             '설정 읽기: ' + result['parsingStatus'],
             '이 명령 환경의 집계 설정: ' + labels[result['configuredApiReady']],
             '집계 활성화: ' + str(result['enabled']),
             '데이터 모드: ' + result['dataMode'],
             '키 글자 수: ' + str(result['keyLength']),
             '키 형식 유효: ' + str(result['keyValid']),
             '컬렉션 형식 유효: ' + str(result['collectionValid']),
             '배포 파일: ' + labels[result['deployment']['deploymentReady']],
             'config.py의 집계 설정 읽기 지원: ' + str(result['deployment']['settingsLoaderSupportsRegistration']),
             'backend/app_registrations.py 존재: ' + str(result['deployment']['registrationModuleExists'])]
    if result['collectionName']:
        lines.append('집계 컬렉션: ' + result['collectionName'])
    lines.append('파일보다 우선하는 환경변수: ' + (', '.join(result['environmentOverrides']) or '없음'))
    lines.append('점검 코드: ' + (', '.join(result['issues']) or '없음'))
    lines.extend('- ' + note for note in result['notes'])
    return '\n'.join(lines)


def main(argv=None):
    parser = argparse.ArgumentParser(description='비밀정보 노출과 DB 접근 없이 서버의 집계 설정을 확인합니다.')
    parser.add_argument('--config', type=Path,
                        default=Path(__file__).resolve().parents[1] / 'runtime_config.py',
                        help='점검할 실제 runtime_config.py 경로')
    parser.add_argument('--json', action='store_true', help='안전한 진단 결과를 JSON으로 출력')
    args = parser.parse_args(argv)
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(errors='replace')
    result = check_configuration(args.config)
    print(json.dumps(result, ensure_ascii=False, indent=2) if args.json else report_text(result))
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
