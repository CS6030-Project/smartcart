#!/usr/bin/env python3
import hashlib
import json
import os
import re
import sys
from pathlib import Path
from zipfile import ZipFile

site=Path(sys.argv[1]);sha,run,attempt=sys.argv[2:]
origin=os.getenv('AZURE_DASHBOARD_ORIGIN','')
assert re.fullmatch(r'https://[a-z0-9-]+(?:\.[a-z0-9-]+)*\.azurestaticapps\.net',origin), 'Missing or invalid Azure origin'
m=json.loads((site/'release.json').read_text())
assert (m['commit'],m['runId'],m['attempt'])==(sha,run,attempt),'Wrong CI build'
assert m['configured'] is True and m['dashboardOrigin']==origin,'Incorrect release configuration'
p=site/'downloads/smartcart-extension.zip'
assert hashlib.sha256(p.read_bytes()).hexdigest()==m['extensionSha256'],'ZIP hash mismatch'
with ZipFile(p) as z:
    assert z.testzip() is None,'Invalid extension ZIP'
    assert json.loads(z.read('manifest.json'))['externally_connectable']=={'matches':[origin+'/*']},'Wrong extension origin'
    for name in ['config.js','shared.js','managers/GuestClient.js','managers/ComparisonView.js']:
        assert z.read(name)==(site/name).read_bytes(),f'Mismatch: {name}'
assert re.search(r'export const FIREBASE_WEB_API_KEY = "AIza[A-Za-z0-9_-]{30,50}";', (site/'config.js').read_text()),'Missing Firebase configuration'
assert json.loads((site/'staticwebapp.config.json').read_text())['routes'][1]=={'route':'/ops/*','allowedRoles':['smartcart-admin']},'Ops route is not role protected'
print('Verified exact CI release, ZIP, shared modules, public configuration and operations policy.')
