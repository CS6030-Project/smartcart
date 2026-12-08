#!/usr/bin/env python3
"""Build a static site using the EXACT extension ZIP prepared by CI."""
import hashlib
import json
import os
import re
import shutil
import sys
from pathlib import Path
from zipfile import ZipFile
ROOT=Path(__file__).resolve().parents[2]
SOURCE=ROOT/'frontend/dashboard'
STATIC=['index.html','site.css','app.js','client.js','model.js','staticwebapp.config.json','ops/index.html','ops/ops.js']
SHARED=['config.js','shared.js','smartcart.png','interface/dashboard.css','interface/comparison.css','managers/GuestClient.js','managers/ComparisonView.js']

def build(extension,output):
    output=Path(output);extension=Path(extension)
    if output.exists() and any(output.iterdir()):raise SystemExit('Use a new or empty dashboard output directory.')
    output.mkdir(parents=True,exist_ok=True)
    with ZipFile(extension) as z:
        if z.testzip():raise SystemExit('Invalid extension archive')
        config=z.read('config.js').decode();manifest=json.loads(z.read('manifest.json'))
        def value(name):
            match=re.search(r'^export const '+name+r' = ("[^"\n]*");$',config,re.M)
            if not match:raise SystemExit('Missing packaged configuration: '+name)
            return json.loads(match[1])
        origin=value('DASHBOARD_ORIGIN');key=value('FIREBASE_WEB_API_KEY');eid=value('EXTENSION_ID')
        if origin and manifest.get('externally_connectable')!={'matches':[origin+'/*']}:raise SystemExit('Manifest/dashboard origin mismatch')
        if eid!='fiepfecbadhpnfoghbmhohmfbhondbae':raise SystemExit('Unexpected extension ID')
        if os.getenv('SMARTCART_REQUIRE_RELEASE_CONFIG','false')=='true' and not (key and origin):raise SystemExit('Release requires Firebase and Azure configuration')
        for name in SHARED:
            target=output/name;target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(z.read(name))
    for name in STATIC:
        target=output/name;target.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(SOURCE/name,target)
    (output/'downloads').mkdir();shutil.copyfile(extension,output/'downloads/smartcart-extension.zip')
    commit=os.getenv('GITHUB_SHA','local-preview');metadata={'commit':commit,'runId':os.getenv('GITHUB_RUN_ID','local'),'attempt':os.getenv('GITHUB_RUN_ATTEMPT','local'),'version':manifest['version'],'extensionId':eid,'dashboardOrigin':origin,'configured':bool(key and origin),'extensionSha256':hashlib.sha256(extension.read_bytes()).hexdigest()}
    (output/'release.json').write_text(json.dumps(metadata,indent=2)+'\n')
    print('Static dashboard ready; exact extension ZIP included.')
if __name__=='__main__':build(*sys.argv[1:])
