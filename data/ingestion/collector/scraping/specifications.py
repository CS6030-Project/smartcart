"""Normalize comparable attributes from primary product evidence.

Do not extract specifications from reviews, accessory cards or other variants.
Structured/labeled attributes take precedence over marketing prose.
"""
from __future__ import annotations

import re
from collections import defaultdict

CATEGORIES = ('television', 'refrigerator', 'dishwasher', 'washing_machine', 'air_conditioner')
CATEGORY_NAMES = {
    'television': r'\b(?:tv|television|hdtv)s?\b',
    'refrigerator': r'\b(?:refrigerator|fridge)s?\b|\bref\.(?=\s|$)',
    'dishwasher': r'\bdishwasher(s)?\b',
    'washing_machine': r'\b(?:washer|washing machine)s?\b',
    'air_conditioner': r'\b(?:air condition(?:er|ing)|a/c|ac unit)s?\b',
}
EXCLUDED = re.compile(r'\b(?:accessory|accessories|replacement|refurbished|open[ -]box|bundle|package|protection plan|stacking kit|pedestal|water filter|wall mount|remote control for|commercial|mini[ -]split|washer[ /&-]+dryer (?:set|combo|pair)|washer and dryer|washer[ /&-]+dryer combination)\b', re.I)
BRANDS = ('Fisher & Paykel', 'General Electric', 'GE Appliances', 'GE Profile', 'LG Electronics',
          'Frigidaire Gallery', 'Frigidaire Professional', 'KitchenAid', 'Frigidaire', 'Whirlpool',
          'Samsung', 'Speed Queen', 'Electrolux', 'Hisense', 'Maytag', 'Friedrich', 'Panasonic',
          'Westinghouse', 'Toshiba', 'Hotpoint', 'Insignia', 'Danby', 'Midea', 'Amana', 'Bosch',
          'Miele', 'Sony', 'TCL', 'Vizio', 'Roku', 'Sharp', 'LG', 'GE')


def infer_brand(title):
    return next((b for b in BRANDS if re.match(r'^\s*' + re.escape(b) + r'\b', title or '', re.I)), None)


def relevant(title, category):
    if category not in CATEGORY_NAMES or not re.search(CATEGORY_NAMES[category], title, re.I):
        return False
    if EXCLUDED.search(title):
        return False
    if category == 'washing_machine' and re.search(r'\b(?:dryer|laundry center)\b', title, re.I):
        return False
    if category == 'television' and re.search(r'\b(?:soundbar|tv stand|tv mount|tv antenna|projector)\b', title, re.I):
        return False
    if category == 'dishwasher' and re.search(r'\b(?:portable|countertop|drawer)\b', title, re.I):
        return False
    if category == 'air_conditioner' and not re.search(r'\b(?:window|portable|wall)\b', title, re.I):
        return False
    return True


def _number(text, pattern, low, high, *, integer=False):
    matches = {float(m.replace(',', '')) for m in re.findall(pattern, text, re.I)}
    matches = {v for v in matches if low <= v <= high}
    if len(matches) != 1:
        return None
    v = matches.pop()
    return int(v) if integer else v


def _one(text, options):
    values = {value for pattern, value in options if re.search(pattern, text, re.I)}
    return next(iter(values)) if len(values) == 1 else None


def _finish(text):
    # More specific colors precede broad ones. Never infer from arbitrary
    # description prose ('perfect black', 'peak white', stainless steel tub).
    for pattern, value in [
        (r'fingerprint[ -]resistant stainless(?: steel)?', 'Fingerprint Resistant Stainless Steel'),
        (r'black stainless(?: steel)?', 'Black Stainless Steel'),
        (r'black steel', 'Black Steel'), (r'graphite steel', 'Graphite Steel'),
        (r'monochromatic stainless(?: steel)?', 'Monochromatic Stainless Steel'),
        (r'stainless steel(?: finish)?|\bstainless\b', 'Stainless Steel'),
        (r'\bslate\b', 'Slate'), (r'\bwhite\b', 'White'), (r'\bblack\b', 'Black'),
        (r'panel[ -]ready', 'Panel Ready'), (r'\bsilver\b', 'Silver'),
    ]:
        if re.search(pattern, text, re.I):
            return value
    return None


def _properties(product, soup, feature_text):
    """Map explicit labels to unique values, ignoring conflicting duplicates."""
    values = defaultdict(set)
    def add(k, v):
        if isinstance(k, str) and isinstance(v, (str, int, float, bool)):
            key = re.sub(r'[^a-z0-9]+', ' ', k.lower()).strip()
            val = str(v).strip()
            if val and len(val) <= 200:
                values[key].add(val)
    props = product.get('additionalProperty', [])
    for item in props if isinstance(props, list) else [props]:
        if isinstance(item, dict):
            add(item.get('name'), item.get('value'))
    for key in ('color', 'size'):
        add(key, product.get(key))
    for line in feature_text.splitlines():
        match = re.fullmatch(r'([^:\t]{2,70})[:\t]\s*(.{1,150})', line.strip())
        if match:
            add(match.group(1), match.group(2))
    for row in soup.select('tr'):
        cells = row.find_all(['th', 'td'], recursive=False)
        if len(cells) == 2:
            add(cells[0].get_text(' ', strip=True), cells[1].get_text(' ', strip=True))
    for dt in soup.select('dt'):
        dd = dt.find_next_sibling('dd')
        if dd:
            add(dt.get_text(' ', strip=True), dd.get_text(' ', strip=True))
    return {k: next(iter(v)) for k, v in values.items() if len(v) == 1}


def normalize_specs(category, title, description, product, soup, feature_text=''):
    props = _properties(product, soup, feature_text)
    spec = {}
    # Explicit product title, structured description, or retailer's primary
    # feature panel; no whole-body regex extraction.
    features = '\n'.join(x for x in (description, feature_text) if x)
    title_features = title + '\n' + features

    def prop(*labels):
        return next((props[k] for k in labels if k in props), '')

    def put(key, value):
        if value is not None and value != '':
            spec[key] = value

    def number(key, label, pattern, lo, hi, integer=False, fallback=''):
        # For an explicit field the units may be present only in its label.
        raw = prop(*label)
        value = _number(raw, r'(?<![\d.])(\d[\d,]*(?:\.\d+)?)(?![\d.])', lo, hi, integer=integer) if raw else None
        if value is None:
            value = _number(fallback, pattern, lo, hi, integer=integer)
        put(key, value)

    def flag(key, labels, positive, negative=None):
        raw = prop(*labels)
        if raw:
            if re.fullmatch(r'yes|true|included|standard|1', raw, re.I):
                put(key, True); return
            if re.fullmatch(r'no|false|none|not included|0', raw, re.I):
                put(key, False); return
        if negative and re.search(negative, title_features, re.I):
            put(key, False)
        elif re.search(positive, title_features, re.I):
            put(key, True)

    if category == 'television':
        number('screenInches', ('screen size in', 'screen size class', 'screen size', 'diagonal screen size'),
               r'\b(\d{2,3})\s*(?:["“”]|-?\s*inch(?:es)?\b)', 20, 120, True, title)
        display = prop('display technology', 'display type', 'panel type') or title
        for pattern, value in ((r'\bOLED\b', 'OLED'), (r'\bMini[ -]?LED\b', 'Mini LED'), (r'\bQLED\b', 'QLED'), (r'\bQNED\b', 'QNED'), (r'\bLED\b', 'LED')):
            if re.search(pattern, display, re.I):
                put('displayType', value); break
        resolution = prop('resolution', 'display resolution') or title
        if re.search(r'\b8K\b|7680\s*[x×]\s*4320', resolution, re.I):
            put('resolution', '8K')
        elif re.search(r'\b4K\b|2160p|3840\s*[x×]\s*2160|\bUHD\b', resolution, re.I):
            put('resolution', '4K')
        elif re.search(r'1080p|full hd', resolution, re.I):
            put('resolution', '1080p')
        number('nativeRefreshHz', ('native refresh rate', 'panel refresh rate'),
               r'\bnative\s+(\d{2,3})\s*hz', 24, 240, True, features)
        number('maxVrrHz', ('maximum vrr refresh rate',),
               r'\bvrr\s+up\s+to\s+(\d{2,3})\s*hz', 24, 300, True, features)
        put('operatingSystem', _one(prop('smart tv operating system', 'operating system') or title, [(r'webos', 'webOS'), (r'google tv', 'Google TV'), (r'roku tv', 'Roku TV'), (r'tizen', 'Tizen'), (r'fire tv', 'Fire TV')]))
        # TV finish requires an explicit color; not OLED marketing language.
        put('finish', _finish(prop('finish', 'color', 'finish color')))
        number('hdmiPorts', ('number of hdmi inputs', 'hdmi inputs', 'hdmi ports'), r'\b(\d)\s+hdmi\s+(?:inputs|ports)\b', 1, 8, True, features)
    elif category == 'refrigerator':
        number('capacityCubicFeet', ('total capacity cu ft', 'total refrigerator capacity volume', 'total capacity', 'capacity cu ft'), r'\b(\d{1,2}(?:\.\d+)?)\s*(?:cu\.?\s*ft\.?|cubic feet)', 8, 40, fallback=title)
        put('configuration', _one(prop('door style configuration', 'refrigerator type', 'configuration') or title,
            [(r'side[ -]by[ -]side', 'side_by_side'), (r'french[ -]door', 'french_door'), (r'top[ -]freezer', 'top_freezer'), (r'bottom[ -]freezer', 'bottom_freezer')]))
        flag('iceMaker', ('ice maker', 'icemaker'), r'factory[ -]installed ice\s*maker|\bwith (?:an? )?ice maker\b', r'\b(?:no|without) ice\s*maker')
        flag('waterDispenser', ('water dispenser', 'water dispenser type'), r'(?:ice and water|water and ice|water) dispenser', r'\b(?:no|without) water dispenser')
        flag('counterDepth', ('counter depth',), r'\bcounter[ -]depth\b', r'\bstandard[ -]depth\b')
    elif category == 'dishwasher':
        number('widthInches', ('width', 'width inches', 'width in', 'product width in'), r'\b(\d{2}(?:\.\d+)?)\s*(?:["“”]|-?\s*inch(?:es)?\b)', 17, 25, fallback=title)
        number('noiseDb', ('noise level', 'noise rating', 'quiet package', 'sound level'), r'\b(\d{2})\s*dba\b', 35, 70, True, title_features)
        number('placeSettings', ('place settings', 'capacity place settings'), r'\b(\d{1,2})\s*place settings\b', 4, 20, True, title_features)
        put('controlLocation', _one(prop('control location', 'control type') or title, [(r'top[ -]control', 'top'), (r'front[ -]control', 'front')]))
        flag('thirdRack', ('third rack', '3rd rack'), r'\b(?:third|3rd) rack\b', r'\b(?:no|without) (?:third|3rd) rack')
        put('tubMaterial', _one(prop('tub material', 'tub type') or features, [(r'stainless steel tub|^stainless steel$', 'stainless_steel'), (r'plastic tub|^plastic$', 'plastic')]))
    elif category == 'washing_machine':
        number('capacityCubicFeet', ('capacity', 'capacity cu ft', 'washer capacity cu ft'), r'\b(\d(?:\.\d+)?)\s*(?:cu\.?\s*ft\.?|cubic feet)', 1, 7, fallback=title)
        put('loadingType', _one(prop('type', 'washer type', 'loading type') or title, [(r'front[ -]load', 'front_load'), (r'top[ -]load', 'top_load')]))
        number('maxSpinRpm', ('maximum spin speed', 'max spin speed', 'spin speed'), r'\b(\d{3,4})\s*rpm\b', 300, 2000, True, features)
        number('washCycles', ('number of wash cycles',), r'\b(\d{1,2})\s+wash cycles\b', 1, 50, True, features)
        flag('steam', ('steam', 'steam function', 'steam cycle'), r'\bsteam (?:cycle|technology|function)|power of steam', r'\b(?:no|without) steam')
    elif category == 'air_conditioner':
        number('coolingBtu', ('cooling btu', 'btu', 'cooling capacity btu', 'btu cooling'), r'\b(\d{1,2},?\d{3})\s*(?:cooling\s+)?btu\b', 4000, 36000, True, title)
        put('equipmentType', _one(prop('type', 'air conditioner type') or title, [(r'window', 'window'), (r'portable', 'portable'), (r'through[ -]the[ -]wall|wall air conditioner', 'through_wall')]))
        number('voltage', ('voltage', 'volts'), r'\b(115|120|208|230|240)\s*(?:v\b|volts?\b)', 100, 250, True, title_features)
        number('coverageSqFt', ('cooling area', 'coverage area', 'room size'), r'\b(\d{2,4})\s*(?:sq\.?\s*ft\.?|square feet)', 50, 2000, True, features)
        number('ceer', ('ceer', 'combined energy efficiency ratio'), r'\b(\d{1,2}(?:\.\d+)?)\s*ceer\b', 5, 30, fallback=features)
        number('eer', ('eer', 'energy efficiency ratio'), r'\b(\d{1,2}(?:\.\d+)?)\s*(?:eer\b|energy efficiency ratio)', 5, 30, fallback=features)
        flag('heating', ('heating', 'heat pump'), r'\bwith (?:electric )?heat\b|heat pump', r'\bcooling only\b')
    if category != 'television':
        # Finish on the title/explicit color only; strip noise like stainless tub.
        put('finish', _finish(prop('finish', 'color', 'finish color') or re.sub(r'stainless steel tub', '', title, flags=re.I)))
    if category in ('refrigerator', 'washing_machine'):
        number('widthInches', ('width', 'width inches', 'width in', 'product width in'), r'\b(\d{2}(?:\.\d+)?)\s*(?:["“”]|-?\s*inch(?:es)?\b)', 18, 48, fallback=title)
    return spec


ESSENTIAL = {
    'television': ('screenInches', 'displayType', 'resolution'),
    'refrigerator': ('capacityCubicFeet', 'configuration'),
    'dishwasher': ('widthInches', 'noiseDb'),
    'washing_machine': ('capacityCubicFeet', 'loadingType'),
    'air_conditioner': ('coolingBtu', 'equipmentType'),
}
