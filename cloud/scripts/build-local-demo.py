#!/usr/bin/env python3
"""Build a separate, loopback-only website and unpacked extension for Docker."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[2]
SCRIPTS = ROOT / 'cloud/scripts'


def build(output):
    output = Path(output).resolve()
    env = dict(os.environ, FIREBASE_WEB_API_KEY='', AZURE_DASHBOARD_ORIGIN='',
               SMARTCART_REQUIRE_RELEASE_CONFIG='false')
    with tempfile.TemporaryDirectory() as tmp:
        archive = Path(tmp) / 'extension.zip'
        subprocess.run([sys.executable, str(SCRIPTS / 'package-extension.py'), str(archive)], env=env, check=True)
        subprocess.run([sys.executable, str(SCRIPTS / 'package-dashboard.py'), str(archive), str(output)], env=env, check=True)
        with ZipFile(archive) as src:
            manifest = json.loads(src.read('manifest.json'))
            # Separate unpacked identity prevents replacement of the production extension.
            manifest.pop('key', None)
            manifest.pop('externally_connectable', None)
            manifest.update(name='SmartCart (Local)', host_permissions=['http://127.0.0.1/*'])
            config = src.read('config.js').decode()
            assert config.count('export const LOCAL_DEMO = false;') == 1
            config = config.replace('export const LOCAL_DEMO = false;', 'export const LOCAL_DEMO = true;')
            config = config.replace('https://smartcart-gateway-6h67p2c8.uc.gateway.dev', 'http://127.0.0.1:3000')
            import re
            config = re.sub(r'^export const EXTENSION_ID = .*?;$', 'export const EXTENSION_ID = "";', config, flags=re.M)
            dest = output / 'downloads/smartcart-extension.zip'
            with ZipFile(dest, 'w', ZIP_DEFLATED) as z:
                for n in src.namelist():
                    if n == 'config.js': z.writestr(n, config)
                    elif n == 'manifest.json': z.writestr(n, json.dumps(manifest, indent=2) + '\n')
                    elif n == 'README.txt': z.writestr(n, 'SmartCart (Local): extract, load unpacked in Chrome and scan a supported retailer. Keep Docker SmartCart running at http://127.0.0.1:3000. Local and production extensions are independent.\n')
                    else: z.writestr(n, src.read(n))
        (output / 'config.js').write_text(config)
        meta = json.loads((output / 'release.json').read_text())
        meta.update(localDemo=True, configured=True, dashboardOrigin='', extensionId='',
                    extensionSha256=hashlib.sha256(dest.read_bytes()).hexdigest())
        (output / 'release.json').write_text(json.dumps(meta, indent=2) + '\n')
        # Operations uses Azure's role enforcement in production, never serve it locally.
        import shutil
        shutil.rmtree(output / 'ops')
        (output / 'staticwebapp.config.json').unlink()
    print('Local demo built. No Firebase or Azure configuration required.')


if __name__ == '__main__':
    build(sys.argv[1])
