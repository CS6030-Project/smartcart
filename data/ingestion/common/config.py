"""Load and validate the shared collection/loader configuration."""
from __future__ import annotations
import os
from pathlib import Path
from urllib.parse import urlparse
import yaml
from common.records import CATEGORIES

DEFAULT_CONFIG = Path(__file__).resolve().parent.parent / 'config.yaml'


def positive_int(value, label):
    number = int(value)
    if number <= 0:
        raise ValueError(f'{label} must be positive')
    return number


def load_config(path=None):
    config_path = Path(path or os.getenv('INGESTION_CONFIG', DEFAULT_CONFIG))
    with config_path.open(encoding='utf-8') as stream:
        cfg = yaml.safe_load(stream) or {}
    if not isinstance(cfg, dict) or not isinstance(cfg.get('collector'), dict) or not isinstance(cfg.get('loader'), dict):
        raise ValueError('config requires collector and loader sections')
    col = cfg['collector']
    if col.get('source', 'scrape') != 'scrape':
        raise ValueError('collector.source must be scrape')
    for key, default in [('max_records',500),('models_per_category',25),('max_attempts',900),('max_runtime_seconds',3000),('max_pages_per_category',3),('max_candidates_per_retailer_category',80)]:
        positive_int(col.get(key,default),key)
    if col.get('discovery_mode','seeds') not in ('seeds','category'):
        raise ValueError('discovery_mode must be seeds or category')
    if not isinstance(col.get('retailers'),dict) or not col['retailers']:
        raise ValueError('collector.retailers must be a nonempty mapping')
    if not isinstance(col.get('http',{}),dict) or not col.get('http',{}).get('respect_robots',True):
        raise ValueError('robots policy checks must remain enabled')
    for retailer,settings in col['retailers'].items():
        if not isinstance(settings,dict) or not isinstance(settings.get('enabled',False),bool):
            raise ValueError(f'invalid retailer settings: {retailer}')
        for seed in settings.get('products',[]):
            if not isinstance(seed,dict) or not seed.get('url') or seed.get('category') not in CATEGORIES:
                raise ValueError(f'invalid configured seed for {retailer}')
        for category,urls in settings.get('category_urls',{}).items():
            if category not in CATEGORIES or not isinstance(urls,list) or not all(isinstance(u,str) and urlparse(u).scheme=='https' for u in urls):
                raise ValueError(f'invalid category URLs for {retailer}')
    positive_int(cfg['loader'].get('max_age_hours',48),'max_age_hours')
    return cfg
