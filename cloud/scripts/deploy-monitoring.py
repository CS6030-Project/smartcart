#!/usr/bin/env python3
"""Validate and upsert only SmartCart custom dashboards in the designated GCP project."""
import argparse
import concurrent.futures
import datetime as dt
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request

PROJECT = 'smartcart-cs6030'
REGION = 'us-central1'
ROOT = Path(__file__).resolve().parent.parent / 'monitoring'
BASE = 'https://monitoring.googleapis.com'
PARENT = f'projects/{PROJECT}'
FILES = ('service-overview.json', 'infrastructure-database.json', 'data-pipeline.json')
LEGACY = 'SmartCart Operations'


def say(message):
    print(message, flush=True)


def gcloud(*args):
    return subprocess.check_output(['gcloud', *args, '--quiet'], text=True, timeout=75).strip()


class Api:
    def __init__(self, token):
        self.token = token

    def call(self, path, method='GET', body=None, params=None):
        url = BASE + '/' + path.lstrip('/')
        if params:
            url += '?' + urllib.parse.urlencode(params, doseq=True)
        request = urllib.request.Request(url, method=method,
            data=None if body is None else json.dumps(body).encode(),
            headers={'Authorization': 'Bearer ' + self.token,
                     'Content-Type': 'application/json',
                     'x-goog-user-project': PROJECT})
        try:
            with urllib.request.urlopen(request, timeout=45) as response:
                return json.load(response)
        except urllib.error.HTTPError as e:
            detail = e.read().decode(errors='replace')
            raise RuntimeError(f'{method} {path}: HTTP {e.code}: {detail[:1800]}') from None

    def list_dashboards(self):
        token = None
        result = []
        while True:
            params = {'pageSize': 100}
            if token:
                params['pageToken'] = token
            page = self.call(f'v1/{PARENT}/dashboards', params=params)
            result.extend(page.get('dashboards', []))
            token = page.get('nextPageToken')
            if not token:
                return result


def definitions():
    boards = [json.loads((ROOT / path).read_text()) for path in FILES]
    for board in boards:
        occupied = set()
        for t in board['mosaicLayout']['tiles']:
            assert 0 <= t['xPos'] < 12 and t['xPos']+t['width'] <= 12 and t['yPos'] >= 0
            cells = {(x,y) for x in range(t['xPos'],t['xPos']+t['width']) for y in range(t['yPos'],t['yPos']+t['height'])}
            if occupied & cells:
                raise ValueError(f'Overlapping widgets in {board["displayName"]}')
            occupied |= cells
    return boards


def queries(boards):
    result = {}
    for board in boards:
        for tile in board['mosaicLayout']['tiles']:
            w = tile['widget']
            if 'xyChart' in w:
                qq = [ds['timeSeriesQuery'] for ds in w['xyChart']['dataSets']]
            elif 'scorecard' in w:
                qq = [w['scorecard']['timeSeriesQuery']]
            else:
                continue
            for q in qq:
                if 'timeSeriesFilter' in q:
                    parts = [q['timeSeriesFilter']]
                else:
                    parts = list(q['timeSeriesFilterRatio'].values())
                for f in parts:
                    result[json.dumps(f, sort_keys=True)] = f
    return list(result.values())


def check_resources():
    commands = [
        ('API Gateway', ('api-gateway','gateways','describe','smartcart-gateway','--location='+REGION)),
        ('Cloud Run API', ('run','services','describe','smartcart-api','--region='+REGION)),
        ('Cloud SQL', ('sql','instances','describe','smartcart-pg-dev')),
        ('Workflow', ('workflows','describe','smartcart-ingestion','--location='+REGION)),
        ('Collector', ('run','jobs','describe','smartcart-collector','--region='+REGION)),
        ('Loader', ('run','jobs','describe','smartcart-loader','--region='+REGION)),
        ('Raw storage', ('storage','buckets','describe','gs://smartcart-cs6030-smartcart-raw')),
    ]
    def check(item):
        name, args = item
        gcloud(*args, '--project='+PROJECT, '--format=json')
        return name
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        for name in pool.map(check, commands):
            say('  OK resource: '+name)


def check_metrics(api, qs):
    # Actual descriptor GETs plus aggregated time-series reads validate filters, labels and aligners.
    metrics = sorted({re.search(r'metric.type="([^"]+)"', q['filter'])[1] for q in qs})
    resources = sorted({re.search(r'resource.type="([^"]+)"', q['filter'])[1] for q in qs})
    def descriptor(metric):
        d = api.call(f'v3/{PARENT}/metricDescriptors/'+urllib.parse.quote(metric, safe='/'))
        if d.get('type') != metric:
            raise ValueError('Descriptor mismatch: '+metric)
        return metric, d
    def resource(rt):
        return rt, api.call(f'v3/{PARENT}/monitoredResourceDescriptors/'+urllib.parse.quote(rt,safe='/'))
    with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
        md = dict(pool.map(descriptor, metrics))
        rd = dict(pool.map(resource, resources))
    for q in qs:
        f = q['filter']; m = re.search(r'metric.type="([^"]+)"', f)[1]; r = re.search(r'resource.type="([^"]+)"',f)[1]
        supported = md[m].get('monitoredResourceTypes', [])
        if supported and r not in supported:
            raise ValueError(f'{m} not supported for {r}')
        for kind, desc in [('metric',md[m]),('resource',rd[r])]:
            labels = set(re.findall(rf'{kind}\.labels\.([\w_]+)',f))
            labels.update(g.split('.')[-1] for g in q['aggregation'].get('groupByFields',[]) if g.startswith(kind+'.'))
            missing = labels - {l['key'] for l in desc.get('labels',[])}
            if missing:
                raise ValueError(f'Invalid {kind} labels {missing} in {m} / {r}')
    say(f'  OK: {len(metrics)} metric descriptors, {len(resources)} resource descriptors')
    end = dt.datetime.now(dt.timezone.utc)
    start = end - dt.timedelta(days=7)
    iso=lambda d: d.isoformat(timespec='seconds').replace('+00:00','Z')
    def probe(q):
        params={'filter':q['filter'],'interval.startTime':iso(start),'interval.endTime':iso(end),'view':'HEADERS','pageSize':1}
        params.update({'aggregation.'+k:v for k,v in q['aggregation'].items()})
        result=api.call(f'v3/{PARENT}/timeSeries',params=params)
        return bool(result.get('timeSeries')), q['filter']
    with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
        outcomes=list(pool.map(probe,qs))
    empty=[f for has_data,f in outcomes if not has_data]
    say(f'  OK: {len(qs)} aggregation queries accepted; {len(empty)} had no series in last 7 days (not a failure).')
    for f in sorted(set(empty)):
        say('  NO RECENT SERIES: '+f)


def deployment_plan(api, boards):
    existing=api.list_dashboards()
    plan=[]
    for i,b in enumerate(boards):
        matches=[d for d in existing if d.get('displayName') == b['displayName']]
        if len(matches)>1:
            raise RuntimeError('Duplicate existing dashboards: '+b['displayName']+'. Resolve manually; no changes made.')
        if i==0 and not matches:
            matches=[d for d in existing if d.get('displayName')==LEGACY]
            if len(matches)>1:
                raise RuntimeError('Multiple legacy dashboards; resolve manually.')
        if matches:
            old=api.call('v1/'+matches[0]['name'])
            # Include current etag for optimistic concurrency; never delete dashboards.
            payload=dict(b,name=old['name'],etag=old['etag'])
            plan.append(('PATCH','v1/'+old['name'],payload,old))
        else:
            plan.append(('POST',f'v1/{PARENT}/dashboards',b,None))
    return plan


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--check-only',action='store_true',help='Preflight and server-side validation; no dashboard writes')
    p.add_argument('--local-check',action='store_true',help='Offline JSON and layout validation only')
    args=p.parse_args()
    boards=definitions(); qs=queries(boards)
    if args.local_check:
        say(f'Local validation passed: {len(boards)} dashboards, {len(qs)} unique query parts, non-overlapping tiles.')
        return
    say(f'SmartCart monitoring deployment | explicit target: {PROJECT} / {REGION}')
    say('1/4 Checking existing SmartCart resources (read only)')
    check_resources()
    api=Api(gcloud('auth','print-access-token'))
    say('2/4 Checking metric descriptors and actual query support')
    check_metrics(api,qs)
    say('3/4 Validating all dashboard definitions without saving')
    plan=deployment_plan(api,boards)
    for method,path,payload,old in plan:
        api.call(path,method,payload,{'validateOnly':'true'})
        say('  Validated: '+payload['displayName']+' ('+('update' if old else 'create')+')')
    if args.check_only:
        say('CHECK ONLY: no dashboards changed.')
        return
    # Store existing definitions privately before any mutation. No credentials are written.
    os.umask(0o077)
    backup=Path.home()/'.smartcart-monitoring'/dt.datetime.now(dt.timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    backup.mkdir(parents=True)
    for i,(_,_,_,old) in enumerate(plan,1):
        if old:
            (backup/f'before-{i:02d}.json').write_text(json.dumps(old,indent=2)+'\n')
    say('4/4 Creating or updating dashboards (no other resources changed)')
    links=[]
    for i,(method,path,payload,old) in enumerate(plan,1):
        result=api.call(path,method,payload)
        name=result['name']
        saved=api.call('v1/'+name)
        if saved['displayName']!=payload['displayName'] or len(saved['mosaicLayout']['tiles'])!=len(payload['mosaicLayout']['tiles']):
            raise RuntimeError('Saved dashboard verification failed: '+name)
        (backup/f'after-{i:02d}.json').write_text(json.dumps(saved,indent=2)+'\n')
        url=f'https://console.cloud.google.com/monitoring/dashboards/builder/{name.rsplit("/",1)[1]}?project={PROJECT}'
        links.append((saved['displayName'],url))
        say('  '+('Updated' if old else 'Created')+': '+saved['displayName'])
        say('  '+url)
    say('\nSUCCESS: all three SmartCart dashboards verified.')
    say('Private configuration backups: '+str(backup))
    say('Dashboard list: https://console.cloud.google.com/monitoring/dashboards?project='+PROJECT)
    for name,url in links:
        say(name+'\n'+url)


if __name__=='__main__':
    try:
        main()
    except (RuntimeError, ValueError, KeyError, OSError, subprocess.SubprocessError) as exc:
        print('STOP: '+str(exc),file=sys.stderr)
        print('No destructive actions are performed. If deployment partially completed, rerun after resolving the error; existing dashboards will be updated.',file=sys.stderr)
        sys.exit(1)
