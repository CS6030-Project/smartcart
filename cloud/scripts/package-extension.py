#!/usr/bin/env python3
import json
import os
import re
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parents[2] / 'frontend/extension'
output = Path(sys.argv[1])
key = os.environ.get('FIREBASE_WEB_API_KEY', '').strip()
if key and not re.fullmatch(r'AIza[A-Za-z0-9_-]{30,50}', key):
    raise SystemExit('Invalid Firebase public web key format')
files = ['manifest.json', 'smartcart.png', 'worker.js', 'shared.js', 'config.js',
         'popup/popup.html', 'popup/popup.js', 'extensionDashboard/dashboard.html',
         'extensionDashboard/dashboard.js', 'interface/popup.css', 'interface/dashboard.css',
         'interface/comparison.css', 'managers/ApiClient.js', 'managers/GuestClient.js',
         'managers/PopupView.js', 'managers/ComparisonView.js', 'scrappers/Scrapper.js',
         'scrappers/WalmartScrapper.js', 'scrappers/StructuredScrapper.js', 'scrappers/ProductExtraction.js']
output.parent.mkdir(parents=True, exist_ok=True)
with ZipFile(output, 'w', ZIP_DEFLATED) as archive:
    for name in files:
        if name == 'config.js':
            config = (root / name).read_text()
            config = config.replace("export const FIREBASE_WEB_API_KEY = '';", 'export const FIREBASE_WEB_API_KEY = ' + json.dumps(key) + ';')
            archive.writestr(name, config)
        else:
            archive.write(root / name, name)
    archive.writestr('README.txt', 'Unzip, then open chrome://extensions, enable Developer mode and Load unpacked. Pin Smart Cart and click Scan on a retailer product page. If configuration is requested, enter the project Firebase web API key.\n')
print('Extension ZIP created; public Firebase configuration ' + ('included.' if key else 'not supplied (one-time local setup required).'))
