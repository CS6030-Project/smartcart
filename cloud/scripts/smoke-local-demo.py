#!/usr/bin/env python3
"""Acceptance test for a clean isolated Docker demo; no cloud calls."""
import hashlib
import io
import json
import subprocess
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from zipfile import ZipFile

BASE = 'http://127.0.0.1:3000'


def get(path, body=None, headers=None):
    h = dict(headers or {})
    if body is not None: h['Content-Type'] = 'application/json'
    req = Request(BASE + path, headers=h, data=None if body is None else json.dumps(body).encode())
    with urlopen(req, timeout=65) as r:
        return r.read()


def deny(path, status, body=None, headers=None):
    try:
        get(path, body, headers)
    except HTTPError as e:
        assert e.code == status, (path, e.code)
    else:
        raise AssertionError('Unexpected access: ' + path)


def main():
    out = subprocess.check_output(['docker','compose','-p','smartcart-local','-f','compose.local.yaml','exec','-T','postgres','psql','-U','smartcart','-d','smartcart','-Atqc',
        'SELECT count(*), count(DISTINCT variant_id), count(DISTINCT retailer), count(price_usd) FROM catalog.api_product_offers'], text=True).strip()
    assert out == '296|136|9|296', out
    print('Catalog snapshot: 296 priced offers, 136 variants, 9 retailers')
    assert json.loads(get('/api/v1/health'))['catalog']=='UP'
    assert b'My SmartCart' in get('/')
    examples=[('LG','OLED65C6PUA'),('Whirlpool','WRS325SDHZ'),('GE','GDT650SYVFS'),('LG','WM4000HBA'),('LG','LW6024R')]
    for brand,model in examples:
        q={'product':{'brand':brand,'model':model},'pagination':{'exact':{'offset':0,'limit':20},'similar':{'offset':0,'limit':5}}}
        r=json.loads(get('/api/v1/compare',q,{'Origin':BASE}))
        assert r['status']=='RESOLVED', (model,r['status'])
        offers=r['exactMatches']['items']
        assert r['exactMatches']['total']>=3 and all(isinstance(x.get('price'),(int,float)) for x in offers), (model,offers)
        assert isinstance(r['similarProducts']['items'],list)
        print(model,':',r['exactMatches']['total'],'exact offers;',r['similarProducts']['total'],'alternatives')
    deny('/api/v1/compare',403,{'product':{'brand':'LG','model':'OLED65C6PUA'}},{'Origin':'https://untrusted.example'})
    deny('/ops/',404)
    deny('/.auth/me',404)
    meta=json.loads(get('/release.json')); archive=get('/downloads/smartcart-extension.zip')
    assert meta['localDemo'] is True and meta['extensionSha256']==hashlib.sha256(archive).hexdigest()
    with ZipFile(io.BytesIO(archive)) as z:
        m=json.loads(z.read('manifest.json'));c=z.read('config.js').decode()
        assert m['name']=='SmartCart (Local)' and 'key' not in m and 'externally_connectable' not in m
        assert m['host_permissions']==['http://127.0.0.1/*']
        assert 'LOCAL_DEMO = true;' in c and 'https://smartcart-gateway' not in c
        assert z.testzip() is None
        assert get('/config.js')==z.read('config.js')
    print('PASS: local website, catalog, comparison, package and access boundaries')


if __name__=='__main__':
    main()
