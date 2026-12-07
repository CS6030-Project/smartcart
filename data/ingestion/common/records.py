"""Shared collector/loader contract. Preserve manufacturer suffixes and evidence."""
from __future__ import annotations

import re
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from urllib.parse import urlparse

CATEGORIES = {'television', 'refrigerator', 'dishwasher', 'washing_machine', 'air_conditioner'}


def normalize_price(value):
    if value is None or value == '':
        return None
    if isinstance(value, bool):
        raise ValueError('boolean is not a price')
    try:
        price = Decimal(str(value).strip().replace('$', '').replace(',', ''))
        if not price.is_finite() or price < 0 or price >= Decimal('10000000000'):
            raise ValueError('price must be nonnegative, finite and within database limits')
        price = price.quantize(Decimal('0.01'))
        if price >= Decimal('10000000000'):
            raise ValueError('price exceeds database limit')
        return price
    except InvalidOperation as exc:
        raise ValueError('invalid price') from exc


def brand_key(brand):
    compact = re.sub(r'[^a-z0-9]', '', brand.casefold())
    return {'lgelectronics': 'lg', 'lgstudio': 'lg', 'lgsignature': 'lg', 'generalelectric': 'ge',
            'geappliances': 'ge', 'geprofile': 'ge', 'samsungelectronics': 'samsung',
            'frigidairegallery': 'frigidaire', 'frigidaireprofessional': 'frigidaire'}.get(compact, compact)


def model_key(model):
    return re.sub(r'[^A-Z0-9]', '', model.upper())


def normalize_gtin(value):
    """Validate GS1 check digit and canonicalize GTIN-8/12/13/14 to 14 digits."""
    if value is None or value == '':
        return None
    s = str(value).strip()
    if not re.fullmatch(r'\d+', s) or len(s) not in (8, 12, 13, 14) or not any(c != '0' for c in s):
        raise ValueError('GTIN must be 8, 12, 13 or 14 digits')
    total = sum(int(c) * (3 if i % 2 == 0 else 1) for i, c in enumerate(reversed(s[:-1])))
    if (10 - total % 10) % 10 != int(s[-1]):
        raise ValueError('invalid GTIN check digit')
    return s.zfill(14)


def normalize_listing(raw):
    if not isinstance(raw, dict):
        raise ValueError('listing must be a JSON object')
    for field in ('retailer', 'source_url', 'brand', 'model', 'category', 'title'):
        if not isinstance(raw.get(field), str) or not raw[field].strip():
            raise ValueError(f'missing required field {field}')
    url = urlparse(raw['source_url'].strip())
    if url.scheme != 'https' or not url.hostname or url.username or url.password or url.port not in (None, 443):
        raise ValueError('source_url must be a public HTTPS URL')
    category = raw['category'].strip().lower().replace('-', '_').replace(' ', '_')
    if category not in CATEGORIES:
        raise ValueError(f'unsupported category: {category}')
    if not model_key(raw['model']) or not brand_key(raw['brand']):
        raise ValueError('missing normalized identity')
    ts = raw.get('collected_at')
    try:
        dt = datetime.fromisoformat(ts.replace('Z', '+00:00'))
    except (ValueError, AttributeError, TypeError) as exc:
        raise ValueError('collected_at must be ISO-8601') from exc
    if dt.tzinfo is None:
        raise ValueError('collected_at requires a timezone')
    description = raw.get('description')
    if description is not None and not isinstance(description, str):
        raise ValueError('description must be text or null')
    specs = raw.get('specifications', {})
    if not isinstance(specs, dict):
        raise ValueError('specifications must be an object')
    if not isinstance(raw.get('currency', 'USD'), str) or raw.get('currency', 'USD').upper() != 'USD':
        raise ValueError('only USD is supported')
    if raw.get('source_type') != 'scrape':
        raise ValueError('only real scraped source records are loadable')
    condition = (raw.get('condition') or 'unknown').lower()
    if condition not in {'unknown', 'new', 'used', 'refurbished', 'open_box'}:
        raise ValueError('unrecognized condition')
    return {
        'retailer': raw['retailer'].strip().lower(), 'source_url': raw['source_url'].strip(),
        'source_listing_id': str(raw.get('source_listing_id') or '').strip() or None,
        'title': raw['title'].strip(), 'description': description.strip()[:4000] or None if description is not None else None,
        'brand': raw['brand'].strip(), 'model': raw['model'].strip(),
        'model_key': model_key(raw['model']), 'brand_key': brand_key(raw['brand']), 'category': category,
        'price_usd': normalize_price(raw.get('price')), 'currency': 'USD', 'specifications': specs,
        'collected_at': dt.astimezone(timezone.utc), 'source_type': 'scrape',
        'gtin': normalize_gtin(raw.get('gtin')), 'seller': str(raw.get('seller') or '').strip() or None,
        'condition': condition, 'availability': str(raw.get('availability') or 'unknown').strip()[:80].lower(),
        'extraction_method': str(raw.get('extraction_method') or 'unknown')[:40],
    }
