#!/usr/bin/env python3
"""Package Chrome source with public configuration only. No deployment credentials."""
import base64
import hashlib
import json
import os
import re
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[2] / 'frontend/extension'
FILES = ['manifest.json', 'smartcart.png', 'worker.js', 'shared.js', 'config.js', 'dashboardBridge.js',
         'popup/popup.html', 'popup/popup.js', 'extensionDashboard/dashboard.html', 'extensionDashboard/dashboard.js',
         'interface/popup.css', 'interface/dashboard.css', 'interface/comparison.css', 'managers/ApiClient.js',
         'managers/GuestClient.js', 'managers/PopupView.js', 'managers/ComparisonView.js', 'scrappers/Scrapper.js',
         'scrappers/WalmartScrapper.js', 'scrappers/StructuredScrapper.js', 'scrappers/ProductExtraction.js']

def origin_value(value):
    value=value.strip()
    if value and not re.fullmatch(r'https://[a-z0-9-]+(?:\.[a-z0-9-]+)*\.azurestaticapps\.net', value):
        raise SystemExit('AZURE_DASHBOARD_ORIGIN must be the exact HTTPS Azure Static Web Apps origin (no trailing slash).')
    return value

def package(output):
    key=os.getenv('FIREBASE_WEB_API_KEY','').strip()
    origin=origin_value(os.getenv('AZURE_DASHBOARD_ORIGIN',''))
    required=os.getenv('SMARTCART_REQUIRE_RELEASE_CONFIG','false')=='true'
    if key and not re.fullmatch(r'AIza[A-Za-z0-9_-]{30,50}',key):raise SystemExit('Invalid Firebase public web key format')
    if required and not (key and origin):raise SystemExit('Configure FIREBASE_WEB_API_KEY and AZURE_DASHBOARD_ORIGIN repository variables before main CI.')
    manifest=json.loads((ROOT/'manifest.json').read_text())
    pub=base64.b64decode(manifest['key'],validate=True)
    eid=''.join(chr(97+int(c,16)) for c in hashlib.sha256(pub).hexdigest()[:32])
    if eid!='fiepfecbadhpnfoghbmhohmfbhondbae':raise SystemExit('Unexpected extension identity; do not regenerate the manifest key.')
    if origin:manifest['externally_connectable']={'matches':[origin+'/*']}
    else:manifest.pop('externally_connectable',None)
    config=(ROOT/'config.js').read_text()
    for name,value in [('FIREBASE_WEB_API_KEY',key),('DASHBOARD_ORIGIN',origin),('EXTENSION_ID',eid)]:
        marker=f"export const {name} = '';"
        if config.count(marker)!=1:raise SystemExit(f'Unexpected configuration template for {name}')
        config=config.replace(marker,f'export const {name} = '+json.dumps(value)+';')
    output=Path(output);output.parent.mkdir(parents=True,exist_ok=True)
    with ZipFile(output,'w',ZIP_DEFLATED) as z:
        for name in FILES:
            if name=='config.js':z.writestr(name,config)
            elif name=='manifest.json':z.writestr(name,json.dumps(manifest,indent=2)+'\n')
            else:z.write(ROOT/name,name)
        z.writestr('README.txt','Extract this ZIP. Open chrome://extensions, enable Developer mode, choose Load unpacked, and select the folder containing manifest.json. Pin SmartCart and click Scan on a supported product page. '+('No API configuration required. Dashboard: '+origin if key and origin else 'Development package: public configuration may be missing.')+'\n')
    print('Extension ZIP created; Firebase configuration '+('included' if key else 'not supplied')+'; dashboard '+('connected' if origin else 'local fallback')+'.')
if __name__=='__main__':package(sys.argv[1])
