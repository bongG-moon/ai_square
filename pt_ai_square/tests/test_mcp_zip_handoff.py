"""The offline Skill supplies metadata but cannot choose a publishing audience."""
import json
import zipfile

import pytest

from .test_local_mcp import FakeClient, Runtime, SquareError, inspect, package, settings
from .test_package_declaration import bundle, declaration


def test_declared_zip_completes_only_missing_fields(settings, tmp_path):
    client = FakeClient()
    runtime = Runtime(settings, client=client, home=tmp_path)
    source = settings.roots[0] / '등록할 도구.zip'
    original = bundle()
    source.write_bytes(original)
    partial = runtime.prepare_publish({'desc': '  '}, str(source), 'new')
    assert partial['missing'][:2] == ['orgId', 'categoryId']
    assert len(partial['missing']) == 3 and not client.drafts
    review = runtime.prepare_publish({}, str(source), 'review')
    assert review['source']['sourceMaterial'][0]['path'] == 'ai-square.json'
    assert review['metadata']['name'] == declaration()['name']
    assert 'orgId' not in review['metadata'] and 'approval' not in review['metadata']
    assert any('packageId=sample-tool' in url for url, *_ in client.calls)
    runtime.prepare_publish(dict(orgId='org',categoryId='cat',approval=False,name='수정한 이름'),
                            str(source),'new')
    raw, uploaded = client.drafts[0]
    assert raw['name']=='수정한 이름' and raw['desc']==declaration()['desc']
    assert raw['approval'] is False and raw['guide'].startswith('압축을')
    assert uploaded==original==source.read_bytes()


def test_repetitive_data_is_preserved_without_excessive_compression(settings, tmp_path):
    source = settings.roots[0] / 'source'
    source.mkdir()
    (source/'data.csv').write_bytes(b'0,0,0,0,0\n'*15000)
    (source/'INSTALL.md').write_text('설치 방법',encoding='utf8')
    (source/'main.py').write_text('# example',encoding='utf8')
    (source/'requirements.txt').write_text('# none',encoding='utf8')
    (source/'ai-square.json').write_text(json.dumps(declaration()),encoding='utf8')
    result,_=package(source,{},settings.roots,tmp_path/'made')
    with zipfile.ZipFile(result) as z:
        assert z.getinfo('data.csv').compress_type==zipfile.ZIP_STORED
        assert z.read('data.csv')==(source/'data.csv').read_bytes()
    existing = source.parent/'old.zip'
    with zipfile.ZipFile(existing,'x',zipfile.ZIP_DEFLATED) as z:
        z.write(source/'data.csv','data.csv')
    with pytest.raises(SquareError,match='200'):
        inspect(existing,settings.roots)


@pytest.mark.parametrize('name',['env.example','README.md'])
def test_other_archives_with_credentials_remain_blocked(settings, name):
    source=settings.roots[0]/'test.zip'
    with zipfile.ZipFile(source,'x',zipfile.ZIP_DEFLATED) as z:
        z.writestr(name,'mongodb://metadata_reader:demo_password@mongo.example.internal:27017/?authSource=admin')
    with pytest.raises(SquareError,match='인증정보'):
        inspect(source,settings.roots)
