"""Print actual collection coverage from a verified manifest (no DB required)."""
import argparse
import gzip
import hashlib
import json
from collections import Counter, defaultdict
from pathlib import Path


def summarize(path):
    path = Path(path).resolve()
    manifest = json.loads(path.read_text())
    root = path.parent.parent.parent if manifest.get('namespace') else path.parent.parent
    groups = defaultdict(set)
    by_retailer, by_category = Counter(), Counter()
    priced = 0
    from common.records import normalize_listing
    from collector.scraping.specifications import ESSENTIAL
    complete = 0
    for item in manifest['files']:
        raw = (root / item['path']).resolve()
        if not raw.is_relative_to(root):
            raise ValueError('raw path outside batch root')
        data = raw.read_bytes()
        if hashlib.sha256(data).hexdigest() != item['sha256']:
            raise ValueError('raw checksum mismatch')
        for line in gzip.decompress(data).splitlines():
            row = normalize_listing(json.loads(line))
            key = (row['category'], row['brand_key'], row['model_key'])
            groups[key].add(row['retailer'])
            by_retailer[row['retailer']] += 1
            by_category[row['category']] += 1
            priced += row['price_usd'] is not None
            complete += all(k in row['specifications'] for k in ESSENTIAL[row['category']])
    if sum(by_retailer.values()) != manifest['record_count']:
        raise ValueError('manifest record count mismatch')
    overlap = sum(len(v) >= 2 for v in groups.values())
    return {'run_id': manifest['run_id'], 'listings': sum(by_retailer.values()),
            'unique_models': len(groups), 'multi_retailer_models': overlap,
            'overlap_percent': round(100*overlap/len(groups), 1) if groups else 0,
            'priced_listings': priced, 'essential_specs_complete': complete,
            'listings_by_retailer': dict(by_retailer), 'listings_by_category': dict(by_category),
            'target_250_listings_met': sum(by_retailer.values()) >= 250,
            'target_five_retailers_met': len(by_retailer) >= 5,
            'target_five_categories_met': len(by_category) == 5,
            'retailer_diagnostics': manifest.get('diagnostics', {}).get('retailers', {})}


if __name__ == '__main__':
    # `python scripts/report.py` adds scripts/ to sys.path, not ingestion/.
    import sys
    sys.path.insert(0, '/app' if Path('/app/common').exists() else str(Path(__file__).resolve().parents[1]))
    p = argparse.ArgumentParser()
    p.add_argument('manifest')
    args = p.parse_args()
    print(json.dumps(summarize(args.manifest), indent=2))
