"""Bounded collection and overlap-first catalog selection."""
from __future__ import annotations

import logging
import os
import threading
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import re
import time
from collections import Counter, defaultdict, deque
from dataclasses import dataclass

from collector.scraping.adapters import ADAPTERS
from collector.scraping.extract import ExtractionError, extract_product
from collector.scraping.fetch import AccessError, BrowserFetcher
from collector.scraping.specifications import CATEGORIES, ESSENTIAL, EXCLUDED
from common.records import brand_key, model_key, normalize_listing

LOG = logging.getLogger(__name__)


@dataclass
class ScrapeStats:
    attempted: int = 0
    accepted: int = 0
    failed: int = 0
    discovered: int = 0


def identity(row):
    return row['category'], brand_key(row['brand']), model_key(row['model'])


def model_hints(text):
    # Hints are used ONLY to prioritize discovery, never as identity evidence.
    return {model_key(t) for t in re.findall(r'[A-Za-z0-9][A-Za-z0-9._]{4,39}', text)
            if sum(c.isdigit() for c in t) >= 2 and sum(c.isalpha() for c in t) >= 2}


def quality(row):
    specs = row['specifications']
    return (row.get('availability') == 'instock', row.get('condition') == 'new',
            bool(row.get('gtin')), sum(k in specs for k in ESSENTIAL[row['category']]), len(specs))


def select_catalog(rows, max_records, models_per_category=25, *, require_singleton_specs=True):
    """One offer per retailer/model. Prefer multi-store groups and category balance.

    Contradictory GTINs for the same brand/model are quarantined instead of
    collapsing them into the database's single canonical variant.
    """
    groups = defaultdict(dict)
    all_gtins = defaultdict(set)
    for row in rows:
        key = identity(row)
        if row.get('gtin'):
            all_gtins[key].add(row['gtin'])
        prior = groups[key].get(row['retailer'])
        if prior is None or quality(row) > quality(prior):
            groups[key][row['retailer']] = row
    conflicts = {key for key, values in all_gtins.items() if len(values) > 1}
    by_category = defaultdict(list)
    for key, offers in groups.items():
        if key in conflicts:
            continue
        ordered = sorted(offers.values(), key=lambda x: (quality(x), x['retailer']), reverse=True)
        by_category[key[0]].append((key, ordered))
    for category in by_category:
        by_category[category].sort(key=lambda x: (-len(x[1]), -sum(sum(k in r['specifications'] for k in ESSENTIAL[category]) for r in x[1]), x[0]))
    selected = []
    counts = Counter()
    # Overlapping groups precede single-store alternatives; cycle categories
    # so TVs cannot exhaust the limit before appliances get a chance.
    for minimum, maximum in ((2, 1000), (1, 1)):
        queues = {c: deque(g for g in by_category[c] if minimum <= len(g[1]) <= maximum) for c in CATEGORIES}
        while any(queues.values()) and len(selected) < max_records:
            for category, queue in queues.items():
                if not queue:
                    continue
                if counts[category] >= models_per_category:
                    queue.clear(); continue
                key, offers = queue.popleft()
                remaining = max_records - len(selected)
                if remaining < minimum:
                    continue
                if require_singleton_specs and len(offers) == 1 and not all(k in offers[0]['specifications'] for k in ESSENTIAL[category]):
                    continue  # A singleton without essential specs is not a useful alternative.
                selected.extend(offers[:remaining])
                counts[category] += 1
    return selected, conflicts


class CatalogCollector:
    def __init__(self, config, *, max_records=500, fetcher=None):
        self.config = config
        self.max_records = int(max_records)
        if self.max_records < 1:
            raise ValueError('max_records must be positive')
        self.owns_fetcher = fetcher is None
        self.fetcher = fetcher or BrowserFetcher(**config.get('http', {}))
        self.workers = int(os.getenv('SMARTCART_WORKERS', config.get('parallel_workers', 1)))
        if not 1 <= self.workers <= 4:
            raise ValueError('SMARTCART_WORKERS must be 1..4')
        self._lock = threading.Lock()
        self._local = threading.local()
        self.stats = ScrapeStats()
        self.errors = []
        self.selected = []
        self.retailer_stats = defaultdict(lambda: dict(attempted=0, accepted=0, failed=0, discovered=0,
                                                        valid_candidates=0, blocked=False, failure_examples=[]))
        self.deadline = time.monotonic() + int(config.get('max_runtime_seconds', 3000))
        self.max_attempts = int(config.get('max_attempts', 900))
        if self.max_attempts < 1 or self.deadline <= time.monotonic():
            raise ValueError('invalid collection limits')

    def diagnostics(self):
        return {key: dict(value) for key, value in sorted(self.retailer_stats.items())}

    def coverage(self):
        groups = defaultdict(set)
        by_category = defaultdict(lambda: {'listings': 0, 'models': set(), 'retailers': set()})
        for row in self.selected:
            key = identity(row)
            groups[key].add(row['retailer'])
            category = by_category[row['category']]
            category['listings'] += 1
            category['models'].add(key)
            category['retailers'].add(row['retailer'])
        return {'listings': len(self.selected), 'unique_models': len(groups),
                'multi_retailer_models': sum(len(v) >= 2 for v in groups.values()),
                'retailers': sorted({r['retailer'] for r in self.selected}),
                'essential_specs_complete': sum(all(k in r['specifications'] for k in ESSENTIAL[r['category']]) for r in self.selected),
                'categories': {k: {'listings': v['listings'], 'models': len(v['models']), 'retailers': sorted(v['retailers'])} for k,v in by_category.items()}}

    def _fail(self, retailer, url, reason):
        msg = f'{retailer}: {url.split("?")[0]}: {str(reason).split("?")[0][:240]}'
        with self._lock:
            self.stats.failed += 1
            self.errors.append(msg)
            info = self.retailer_stats[retailer]
            info['failed'] += 1
            if len(info['failure_examples']) < 3:
                info['failure_examples'].append(msg)
        LOG.warning('%s', msg)

    def _active(self):
        configured = self.config.get('retailers', {})
        unknown = set(configured) - set(ADAPTERS)
        if unknown:
            raise ValueError(f'unknown retailers: {sorted(unknown)}')
        selected = []
        for key, settings in configured.items():
            info = self.retailer_stats[key]
            if not settings.get('enabled', False):
                info['status'] = 'disabled'; continue
            info['status'] = 'active'
            selected.append(key)
        if not selected:
            raise ValueError('no enabled retailers in config.yaml')
        return selected

    def _available(self, retailer):
        return not self.retailer_stats[retailer]['blocked'] and self.stats.attempted < self.max_attempts and time.monotonic() < self.deadline

    def _get(self, retailer, url):
        try:
            return getattr(self._local, "fetcher", self.fetcher).get(url, allowed_hosts=set(ADAPTERS[retailer].hosts))
        except AccessError as exc:
            self._fail(retailer, url, exc)
            if exc.stop_retailer or any(token in str(exc).lower() for token in ('401', '403', '429', 'challenge', 'robots policy', 'robots.txt disallows')):
                self.retailer_stats[retailer]['blocked'] = True
                self.retailer_stats[retailer]['status'] = 'blocked_or_unavailable'
            return None

    def _seeds(self, retailer):
        settings = self.config['retailers'][retailer]
        adapter = ADAPTERS[retailer]
        seen = set()
        for seed in settings.get('products', []):
            url = adapter.normalize_url(seed['url'])
            if url in seen or not adapter.is_product_url(url) or seed['category'] not in CATEGORIES:
                continue
            seen.add(url)
            yield dict(seed, url=url, retailer=retailer, hints={model_key(seed['model'])} if seed.get('model') else set(), seed=True)

    def _discover(self, retailer, seeds):
        adapter = ADAPTERS[retailer]
        settings = self.config['retailers'][retailer]
        seen = {s['url'] for s in seeds}
        max_pages = int(self.config.get('max_pages_per_category', 3))
        max_links = int(self.config.get('max_candidates_per_retailer_category', 80))
        found = []
        for category, starts in settings.get('category_urls', {}).items():
            if category not in CATEGORIES:
                continue
            n = 0
            for start in starts:
                url = start
                visited = set()
                while url and url not in visited and len(visited) < max_pages and n < max_links and self._available(retailer):
                    visited.add(url)
                    html = self._get(retailer, url)
                    if html is None:
                        break
                    for link, hint in adapter.discover_candidates(html, url):
                        if link in seen or n >= max_links or EXCLUDED.search(hint.replace('-', ' ')):
                            continue
                        seen.add(link); n += 1
                        found.append(dict(url=link, retailer=retailer, category=category, hints=model_hints(hint), seed=False))
                        with self._lock:
                            self.stats.discovered += 1
                            self.retailer_stats[retailer]['discovered'] += 1
                    url = adapter.next_page(html, url)
        return found

    def _extract(self, candidate):
        retailer, url = candidate['retailer'], candidate['url']
        # Reserve an attempt atomically; workers share one global budget.
        with self._lock:
            if not self._available(retailer):
                return None
            self.stats.attempted += 1
            self.retailer_stats[retailer]['attempted'] += 1
        html = self._get(retailer, url)
        if html is None:
            return None
        try:
            # Redirected product URL is canonical only if still in the adapter's
            # product namespace. The seed's expected identity must still match.
            final = getattr(html, 'final_url', None) or url
            row = extract_product(html, final, ADAPTERS[retailer], candidate['category'],
                                  expected_model=candidate.get('model'), expected_brand=candidate.get('brand'))
            normalize_listing(row)
        except (ExtractionError, ValueError, TypeError, RecursionError) as exc:
            self._fail(retailer, url, exc)
            if 'access challenge' in str(exc).lower():
                self.retailer_stats[retailer]['blocked'] = True
                self.retailer_stats[retailer]['status'] = 'blocked_or_unavailable'
            return None
        self.retailer_stats[retailer]['valid_candidates'] += 1
        LOG.info('candidate retailer=%s category=%s model=%s price=%s', retailer, row['category'], row['model'], row['price'])
        return row

    @staticmethod
    def _round_robin(queues):
        queues = [deque(q) for q in queues if q]
        while queues:
            for q in queues:
                if q:
                    yield q.popleft()
            queues = [q for q in queues if q]

    def _accept(self, row):
        self.stats.accepted += 1
        self.selected.append(row)
        self.retailer_stats[row['retailer']]['accepted'] += 1
        return row

    @contextmanager
    def _retailer_workers(self, active):
        """Fixed worker lanes: a retailer always uses the same browser thread.

        A lane runs one task at a time, preserving per-host delay and stop state
        across seed, discovery and product phases. Injected test fetchers stay serial.
        """
        count = min(self.workers, len(active)) if self.owns_fetcher else 1
        if count <= 1:
            yield lambda fn, items, retailer_key: [fn(item) for item in items]
            return
        lanes = [ThreadPoolExecutor(max_workers=1, thread_name_prefix=f'retail-{i}') for i in range(count)]
        assignment = {r: lanes[i % count] for i, r in enumerate(active)}
        LOG.info('parallel retailer collection workers=%d', count)

        def execute(fn, item):
            if not hasattr(self._local, 'fetcher'):
                self._local.fetcher = BrowserFetcher(**self.config.get('http', {}))
            return fn(item)

        def collect(fn, items, retailer_key):
            futures = []
            try:
                for item in items:
                    futures.append(assignment[retailer_key(item)].submit(execute, fn, item))
                return [future.result() for future in futures]
            except BaseException:
                for future in futures:
                    future.cancel()
                raise

        def close_worker():
            if hasattr(self._local, 'fetcher'):
                try:
                    self._local.fetcher.close()
                except Exception:
                    LOG.exception('worker browser cleanup failed')
                finally:
                    del self._local.fetcher

        try:
            yield collect
        finally:
            # Close browser/Playwright on its owning thread, even after failure.
            for lane in lanes:
                lane.submit(close_worker)
            for lane in lanes:
                lane.shutdown(wait=True)

    def records(self):
        """Seed-only mode preserves the existing reproducible CLI/CI contract."""
        try:
            active = self._active()
            seeds = {r: list(self._seeds(r)) for r in active}
            seed_order = self._round_robin(seeds.values())
            if self.config.get('discovery_mode', 'seeds') == 'seeds':
                rows = []
                for seed in seed_order:
                    if len(rows) >= self.max_records:
                        break
                    row = self._extract(seed)
                    if row:
                        rows.append(row)
                # Preserve the round-robin order for deterministic seed tests,
                # but remove duplicate store/model and conflicting GTIN groups.
                chosen, conflicts = select_catalog(rows, self.max_records, self.max_records, require_singleton_specs=False)
                for row in rows:
                    if identity(row) in conflicts:
                        self._fail(row['retailer'], row['source_url'], 'conflicting GTIN across retailer offers')
                selected = {r['source_url']: r for r in chosen}
                for row in rows:
                    if row['source_url'] in selected:
                        yield self._accept(selected.pop(row['source_url']))
                return
            with self._retailer_workers(active) as collect:
                rows = [row for row in collect(self._extract, seed_order, lambda c: c['retailer']) if row]
                discovered = collect(lambda r: self._discover(r, seeds[r]) if self._available(r) else [],
                                     active, lambda r: r)
                pools = [candidate for batch in discovered for candidate in batch]
                hint_sources = defaultdict(set)
                for row in rows:
                    hint_sources[(row['category'], model_key(row['model']))].add(row['retailer'])
                for c in pools:
                    for hint in c['hints']:
                        hint_sources[(c['category'], hint)].add(c['retailer'])
                def rank(c):
                    return -max((len(hint_sources[(c['category'], h)]) for h in c['hints']), default=0)
                queues = defaultdict(list)
                for candidate in pools:
                    queues[(candidate['category'], candidate['retailer'])].append(candidate)
                for q in queues.values():
                    q.sort(key=rank)
                candidates = self._round_robin(queues.values())
                rows.extend(row for row in collect(self._extract, candidates, lambda c: c['retailer']) if row)
            chosen, conflicts = select_catalog(rows, self.max_records, int(self.config.get('models_per_category', 25)))
            for row in rows:
                if identity(row) in conflicts:
                    self._fail(row['retailer'], row['source_url'], 'conflicting GTIN across retailer offers')
            LOG.info('overlap selection candidates=%d chosen=%d conflicts=%d', len(rows), len(chosen), len(conflicts))
            for row in chosen:
                yield self._accept(row)
        finally:
            if self.owns_fetcher:
                self.fetcher.close()
