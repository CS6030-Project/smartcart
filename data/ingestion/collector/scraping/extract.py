"""Extract a primary product and direct USD offer; never fill identity from a seed."""
from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from difflib import SequenceMatcher
from urllib.parse import urljoin, urlparse

from bs4 import BeautifulSoup
from collector.scraping.fetch import CHALLENGE
from collector.scraping.specifications import infer_brand, normalize_specs, relevant, CATEGORY_NAMES, EXCLUDED
from common.records import CATEGORIES, brand_key, model_key, normalize_gtin, normalize_price


class ExtractionError(ValueError):
    pass


def _text(value):
    if isinstance(value, list):
        return _text(value[0]) if value else None
    if isinstance(value, dict):
        return _text(value.get('name') or value.get('value'))
    return str(value).strip() or None if value is not None else None


def _meta(soup, *names):
    for name in names:
        for key in ('property', 'name', 'itemprop'):
            tag = soup.find('meta', attrs={key: name})
            if tag and tag.get('content'):
                return tag['content'].strip()
    return None


def _nodes(data):
    if isinstance(data, list):
        for item in data:
            yield from _nodes(item)
    elif isinstance(data, dict):
        yield data
        for key in ('@graph', 'mainEntity'):
            if key in data:
                yield from _nodes(data[key])


def _products(soup):
    for tag in soup.find_all('script', type=lambda v: v and 'ld+json' in v.lower()):
        try:
            payload = json.loads(tag.string or tag.get_text())
        except (ValueError, TypeError):
            continue
        for obj in _nodes(payload):
            types = obj.get('@type', [])
            types = [types] if isinstance(types, str) else types
            if isinstance(types, list) and any(str(t).split('/')[-1].lower() == 'product' for t in types):
                yield obj


def _identity(v):
    v = _text(v)
    return v if v and re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._/-]{3,49}', v) and re.search(r'[A-Za-z]', v) and re.search(r'\d', v) else None


def _model(product):
    return _identity(product.get('mpn')) or _identity(product.get('model'))


def _contains_model(text, model):
    return bool(re.search(r'(?<![A-Za-z0-9])' + re.escape(model) + r'(?![A-Za-z0-9])', text or '', re.I))


def _choose_product(products, title, url, adapter, labeled_model, *, allow_unbound=False):
    """Disambiguate primary JSON-LD using URL/title/visible model, not seed alone."""
    if not products:
        return {}
    def rank(p):
        model = _model(p)
        name = _text(p.get('name')) or ''
        raw_url = _text(p.get('url'))
        match_url = bool(raw_url and adapter.normalize_url(urljoin(url, raw_url)) == adapter.normalize_url(url))
        title_similarity = SequenceMatcher(None, name.casefold(), title.casefold()).ratio() if name else 0
        return (int(match_url) * 8 + int(bool(model and labeled_model and model_key(model) == model_key(labeled_model))) * 5 +
                int(bool(model and _contains_model(title, model))) * 3 + int(title_similarity >= .55) * 2 + int(bool(name and (name.lower() in title.lower() or title.lower() in name.lower()))) * 2)
    ranked = sorted(products, key=rank, reverse=True)
    if allow_unbound and rank(ranked[0]) == 0:
        # Independently corroborated visible identity/price can stand alone.
        # Never mix fields from an unrelated structured object into that offer.
        return {}
    if len(ranked) == 1:
        if rank(ranked[0]) == 0 and title:
            raise ExtractionError('structured product does not correspond to primary page title')
        return ranked[0]
    if rank(ranked[0]) == 0:
        raise ExtractionError('ambiguous primary product JSON-LD')
    if rank(ranked[0]) == rank(ranked[1]):
        a, b = _model(ranked[0]), _model(ranked[1])
        if not a or not b or model_key(a) != model_key(b) or ranked[0].get('offers') != ranked[1].get('offers'):
            raise ExtractionError('conflicting primary product objects')
    return ranked[0]


def _money(raw):
    if isinstance(raw, (str, int, float)) and not isinstance(raw, bool):
        try:
            v = normalize_price(raw)
            return str(v) if v is not None and v > 0 else None
        except ValueError:
            pass
    return None


def _condition(v):
    s = str(v or '').lower().replace('_', '').replace('-', '').replace(' ', '')
    for key, val in [('openbox', 'open_box'), ('refurb', 'refurbished'), ('used', 'used'), ('newcondition', 'new')]:
        if key in s or (val == 'new' and s == 'new'):
            return val
    return 'unknown'


def _structured_offers(product):
    offers = product.get('offers', [])
    for offer in offers if isinstance(offers, list) else [offers]:
        if not isinstance(offer, dict) or 'aggregateoffer' in str(offer.get('@type', '')).lower():
            continue
        if _text(offer.get('priceCurrency')) != 'USD':
            continue
        price = _money(offer.get('price'))
        if price is None:
            continue
        yield dict(price=price, seller=_text(offer.get('seller')), condition=_condition(offer.get('itemCondition') or product.get('itemCondition')),
                   availability=(_text(offer.get('availability')) or 'unknown').split('/')[-1].lower())


def _labeled_lines(lines, pattern):
    return [m.group(1) for line in lines if (m := re.fullmatch(pattern, line, re.I))]


def _same_value(values, label):
    known = {v for v in values if v not in (None, '', 'unknown')}
    if len(known) > 1:
        raise ExtractionError(f'conflicting {label}')
    return next(iter(known), None)


def extract_product(html, url, adapter, category, *, expected_model=None, expected_brand=None):
    if category not in CATEGORIES or not adapter.is_product_url(url):
        raise ExtractionError('unsupported category or retailer URL')
    soup = BeautifulSoup(html, 'html.parser')
    title_tag = soup.title.get_text(' ', strip=True) if soup.title else ''
    h1 = soup.h1.get_text(' ', strip=True) if soup.h1 else ''
    page_title = _meta(soup, 'og:title', 'twitter:title') or title_tag or h1
    visible = getattr(html, 'visible_text', '') or soup.get_text('\n', strip=True)
    if CHALLENGE.search(page_title + '\n' + visible[:1500]):
        raise ExtractionError('access challenge')
    # Remove clearly secondary sections for model/price/feature evidence.
    primary = re.split(r'(?im)^\s*(?:recommended accessories|recommended products|related products|you may also like|customers also (?:bought|viewed)|customer reviews|similar products|compare similar items)\s*$', visible, maxsplit=1)[0]
    lines = [s.strip() for s in primary.splitlines() if s.strip()]
    identity_panel = soup.select_one('#model-number-section') if adapter.key == 'electronicexpress' else None
    identity_text = identity_panel.get_text(' ', strip=True) if identity_panel else '\n'.join(lines[:110])
    labeled_model = _identity(adapter.model_from_text(identity_text))
    abc_prices = []
    if adapter.key == 'abcwarehouse':
        # The main heading may be brand/model only; the document title often
        # contains the full product name. Bind the sale to the matching SKU.
        matches = []
        for i, line in enumerate(lines[:150]):
            m = re.fullmatch(r'SKU\s*:\s*([A-Za-z0-9][A-Za-z0-9._/-]{3,49})', line, re.I)
            if m and _identity(m.group(1)) and _contains_model(page_title + ' ' + h1, m.group(1)):
                matches.append((i, m.group(1)))
        labeled_model = _same_value([v for _, v in matches], 'title-correlated SKUs')
        for i, _ in matches:
            block = lines[i+1:i+21]
            # Do not associate a later product's sale with this SKU.
            stop = next((j for j, line in enumerate(block) if re.match(r'^SKU\s*:', line, re.I)), len(block))
            abc_prices.extend(_labeled_lines(block[:stop], r'Sale:\s*(\$[\d,]+(?:\.\d{2})?)'))
    store_model = None
    if adapter.key == 'pcrichard':
        # The URL's final identifier is a store model, not necessarily the MPN.
        # Corroborate it with the adjacent MODEL/MPN labels on the primary page.
        url_sku = urlparse(url).path.rsplit('/', 1)[-1].removesuffix('.html')
        pairs = []
        for i, line in enumerate(lines[:110]):
            m = re.fullmatch(r'MODEL\s*:\s*([A-Za-z0-9][A-Za-z0-9._/-]{3,49})', line, re.I)
            if not m or model_key(m.group(1)) != model_key(url_sku):
                continue
            block = lines[i+1:i+5]
            stop = next((j for j, line in enumerate(block) if re.match(r'^MODEL\s*:', line, re.I)), len(block))
            for value in _labeled_lines(block[:stop], r'MPN\s*:\s*([A-Za-z0-9][A-Za-z0-9._/-]{3,49})'):
                if _identity(value):
                    pairs.append(value)
        if pairs:
            labeled_model = _same_value(pairs, 'primary manufacturer models')
            store_model = url_sku
    product = _choose_product(list(_products(soup)), h1 or page_title, url, adapter, labeled_model,
                              allow_unbound=bool(adapter.key == 'abcwarehouse' and labeled_model and abc_prices))
    structured_model = _model(product)
    if structured_model and labeled_model and model_key(structured_model) != model_key(labeled_model):
        # Only resolve a structured/visible mismatch if the structured model
        # is independently proven to be the retailer's own identifier.
        if adapter.key == 'pcrichard' and store_model and model_key(structured_model) == model_key(store_model):
            structured_model = labeled_model
        else:
            raise ExtractionError('page manufacturer model conflicts with visible identity')
    model = structured_model or labeled_model
    # Only accept a seed model when the primary product title proves the exact
    # token. A recommendation/body mention alone is not proof.
    if not model and expected_model and _contains_model(h1 or page_title, expected_model):
        model = expected_model
    title = _text(product.get('name')) or h1 or page_title
    if adapter.key == 'abcwarehouse' and labeled_model and _contains_model(page_title, labeled_model) and relevant(page_title, category):
        title = page_title
    brand = _text(product.get('brand')) or _meta(soup, 'product:brand', 'brand') or infer_brand(title) or infer_brand(page_title)
    if not model or not brand or not title:
        raise ExtractionError('missing verified manufacturer model, brand or title')
    if expected_model and model_key(model) != model_key(expected_model):
        raise ExtractionError(f'page model {model!r} conflicts with expected {expected_model!r}')
    if expected_brand and brand_key(brand) != brand_key(expected_brand):
        raise ExtractionError(f'page brand {brand!r} conflicts with expected {expected_brand!r}')
    description = _text(product.get('description')) or _meta(soup, 'description', 'og:description')
    if description:
        description = BeautifulSoup(description, 'html.parser').get_text(' ', strip=True)[:4000]
        if description.casefold() == title.casefold():
            description = None
    feature_text = ''
    if adapter.key == 'electronicexpress':
        m = re.search(r'(?is)\bAT A GLANCE\b(.*?)\bWHAT.S IN THE BOX\b', primary)
        feature_text = m.group(1)[:5000] if m else ''
        description_panel = re.search(r'(?im)^Product Description\s*$([\s\S]{0,5000})', primary)
        if description_panel:
            feature_text += '\n' + re.split(r'(?im)^\s*(?:Specifications|Reviews|Product Reviews|Related Products)\s*$', description_panel.group(1), maxsplit=1)[0]
    elif adapter.key == 'abt':
        # Labeled facts in the header before bundle/review sections.
        start = next((i for i, line in enumerate(lines) if line == h1 or re.match(r'(?i)Model\s*#', line)), None)
        if start is not None:
            header = lines[start:start+100]
            facts = [line for line in header if re.match(r'(?i)^(?:screen size|display type|display resolution|native refresh rate|total capacity|counter depth|width|finish|color|ice maker|water dispenser|loading type|capacity|cooling btu|voltage|noise level|place settings)\b.*[:\t]', line) or re.fullmatch(r'(?i)\d{2}\s*dBA|\d{1,2}\s*place settings|\d{1,2}(?:\.\d+)?\s*cu\.\s*ft\.\s*capacity|\d{1,2},?\d{3}\s*(?:cooling\s+)?BTU|\d{2,4}\s*sq\.\s*ft\.\s*cooling area|\d{2,3}\s*Hz refresh rate|steam technology|third rack', line)]
            feature_text = '\n'.join(facts)
    elif adapter.key == 'abcwarehouse':
        # The page title may only be brand/model; capture the main heading and
        # the short product-introduction section before the first offer price.
        m = re.search(r'(?im)^\s*Sale:\s*\$', primary)
        if m:
            before_sale = primary[:m.start()].splitlines()
            # Near the model/SKU and price, not navigation/footer text.
            feature_text = '\n'.join(before_sale[-20:])
    # Check product type with its title (not arbitrary related items). Some
    # stores use a brand/model-only H1, so use a matching document title or a
    # primary product description when needed.
    title_options = [title, h1, page_title]
    relevant_title = next((t for t in title_options if t and relevant(t, category)), None)
    if not relevant_title and not any(EXCLUDED.search(t) for t in title_options if t):
        short = ' '.join((title, (description or '')[:300], feature_text[:500]))
        if relevant(short, category):
            relevant_title = short[:400]
    if not relevant_title:
        raise ExtractionError('product does not match requested category or is a bundle/accessory')
    if not relevant(title, category):
        title = relevant_title
    direct = list(_structured_offers(product))
    if direct and len({x['price'] for x in direct}) > 1:
        raise ExtractionError('conflicting direct offer prices')
    # Retailer-specific visible primary price evidence. Do not pick the first
    # arbitrary dollar amount or conditional discount from the document.
    visible_prices = []
    if adapter.key == 'electronicexpress' and identity_panel:
        values = getattr(html, 'visible_prices', None)
        visible_prices = list(values) if values is not None else [tag.get_text(' ', strip=True) for tag in soup.select('p.sale-price') if not tag.has_attr('hidden')]
    elif adapter.key == 'abcwarehouse' and labeled_model:
        visible_prices = abc_prices
    elif adapter.key == 'walmart' and _contains_model(h1 + ' ' + page_title, model):
        # Candidate only; do not use bundle, financing or marketplace fallback.
        visible_prices = _labeled_lines(lines[:100], r'Now\s+(\$[\d,]+(?:\.\d{2})?)')
    visible_values = {_money(x) for x in visible_prices} - {None}
    if len(visible_values) > 1:
        raise ExtractionError('conflicting primary price labels')
    structured_price = direct[0]['price'] if direct else None
    visible_price = next(iter(visible_values), None)
    if structured_price and visible_price and structured_price != visible_price:
        raise ExtractionError('structured and visible prices conflict')
    price = structured_price or visible_price
    if not price and adapter.key not in {'abcwarehouse', 'electronicexpress', 'walmart'}:
        currency = _meta(soup, 'product:price:currency', 'priceCurrency')
        # In the US catalog only explicitly labelled USD metadata is used.
        if currency == 'USD':
            price = _money(_meta(soup, 'product:price:amount', 'price'))
    if not price:
        raise ExtractionError('no unambiguous direct selling price')
    availability = _same_value([x['availability'] for x in direct], 'availability') or 'unknown'
    if availability == 'unknown' and any(s.casefold() == 'in stock & ready to ship' for s in lines):
        availability = 'instock'
    if availability == 'unknown' and any(re.search(r'back in stock|^out of stock$', s, re.I) for s in lines[:100]):
        availability = 'outofstock'
    condition = _same_value([x['condition'] for x in direct], 'condition') or _condition(product.get('itemCondition'))
    seller = _same_value([x['seller'] for x in direct], 'seller')
    if adapter.key == 'walmart' and not seller:
        sellers = _labeled_lines(lines[:150], r'Sold (?:and shipped )?by\s+(.{1,100})')
        seller = _same_value(sellers, 'seller')
    # Preserve unknown condition/seller; never pretend a marketplace offer is new.
    if condition in {'used', 'refurbished', 'open_box'}:
        raise ExtractionError('non-new offer outside catalog scope')
    gtins = []
    for key in ('gtin14', 'gtin13', 'gtin12', 'gtin8', 'gtin'):
        if product.get(key):
            gtins.append(_text(product[key]))
    match = re.search(r'\b(?:UPC(?:/EAN)?|GTIN(?:-1[234])?)\s*#?\s*:?\s*(\d{8,14})\b', identity_text, re.I)
    if match:
        gtins.append(match.group(1))
    normalized_gtins = []
    for raw_gtin in gtins:
        try:
            normalized_gtins.append(normalize_gtin(raw_gtin))
        except ValueError:
            # An invalid check digit is not identity evidence.
            continue
    gtin = _same_value(normalized_gtins, 'GTINs')
    specs = normalize_specs(category, title, description, product, soup, feature_text)
    sku = (labeled_model if adapter.key == 'abcwarehouse' else store_model) or _text(product.get('sku')) or adapter.sku_from_text(identity_text)
    return dict(retailer=adapter.key, source_url=adapter.normalize_url(url), source_listing_id=sku,
                brand=brand, model=model, category=category, title=title[:500], description=description,
                price=price, currency='USD', gtin=gtin, condition=condition, seller=seller,
                availability=availability, specifications=specs, source_type='scrape',
                collected_at=datetime.now(timezone.utc).isoformat(),
                extraction_method='jsonld' if structured_price else 'html')
