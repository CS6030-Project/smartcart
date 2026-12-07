"""Retailer registry. Only the primary product page is evidence of an offer."""
from __future__ import annotations

import re
from dataclasses import dataclass
from urllib.parse import urljoin, urlparse, urlunparse

from bs4 import BeautifulSoup


@dataclass(frozen=True)
class RetailerAdapter:
    key: str
    hosts: frozenset[str]
    product_pattern: str
    model_pattern: str
    sku_pattern: str
    price_selectors: tuple[str, ...] = ()

    def is_product_url(self, url: str) -> bool:
        p = urlparse(url)
        return (p.scheme == 'https' and p.hostname in self.hosts
                and not p.username and not p.password and p.port in (None, 443)
                and not (self.key == 'pcrichard' and re.search(r'/Blog-[^/]+\.html$', p.path, re.I))
                and bool(re.search(self.product_pattern, p.path, re.I)))

    def normalize_url(self, url: str) -> str:
        p = urlparse(url)
        return urlunparse((p.scheme, p.netloc.lower(), p.path.rstrip('/') or '/', '', '', ''))

    def discover_candidates(self, html: str, base_url: str) -> list[tuple[str, str]]:
        soup = BeautifulSoup(html, 'html.parser')
        found: dict[str, str] = {}
        for a in soup.find_all('a', href=True):
            try:
                url = self.normalize_url(urljoin(base_url, a['href']))
                if not self.is_product_url(url):
                    continue
            except ValueError:
                continue
            # ABC's single-slug URLs also include navigation pages. A product
            # slug must contain a model-like alphanumeric token with a digit.
            if self.key == 'abcwarehouse' and not re.search(r'[a-z]+\d|\d+[a-z]', urlparse(url).path, re.I):
                continue
            text = ' '.join((a.get_text(' ', strip=True), a.get('title', ''),
                             a.get('aria-label', ''), urlparse(url).path))
            # Card labels often include an MPN omitted from the linked title.
            card = a.find_parent(class_=re.compile(r'(^|\s)(product-item|product-tile|product-card|product-grid-item)(\s|$)', re.I))
            if card:
                text += ' ' + card.get_text(' ', strip=True)[:900]
            found[url] = (found.get(url, '') + ' ' + text)[:2000]
        return list(found.items())

    def discover_links(self, html: str, base_url: str) -> list[str]:
        return [url for url, _ in self.discover_candidates(html, base_url)]

    def next_page(self, html: str, base_url: str) -> str | None:
        soup = BeautifulSoup(html, 'html.parser')
        for a in soup.find_all('a', href=True):
            rel = a.get('rel', [])
            label = (a.get('aria-label') or a.get('title') or a.get_text(' ', strip=True)).strip()
            if 'next' not in rel and not re.fullmatch(r'next(?: page)?|›|»', label, re.I):
                continue
            try:
                url = urljoin(base_url, a['href'])
                p = urlparse(url)
                if p.scheme == 'https' and p.hostname in self.hosts and not p.username and not p.password and p.port in (None, 443):
                    return url
            except ValueError:
                continue
        return None

    def model_from_text(self, text: str) -> str | None:
        match = re.search(self.model_pattern, text, re.I | re.M)
        return match.group(1).strip() if match else None

    def sku_from_text(self, text: str) -> str | None:
        match = re.search(self.sku_pattern, text, re.I | re.M)
        return match.group(1).strip() if match else None


TOKEN = r'([A-Za-z0-9][A-Za-z0-9._/-]{3,39})\b'
MODEL = r'\bModel\s*(?:Number|#)?\s*[:#]?\s*' + TOKEN
SKU = r'\bSKU\s*[:#]?\s*' + TOKEN
META_PRICE = ('meta[property="product:price:amount"]', 'meta[itemprop="price"]')


def adapter(key, domain, pattern, model=MODEL, sku=SKU, prices=META_PRICE):
    return RetailerAdapter(key, frozenset({domain, 'www.' + domain}), pattern, model, sku, prices)


ADAPTERS = {
    'abt': adapter('abt', 'abt.com', r'/p/\d{3,12}\.html$', r'\bModel\s*#\s*' + TOKEN, r'\bAbt\s*#\s*' + TOKEN),
    'electronicexpress': adapter('electronicexpress', 'electronicexpress.com', r'^/catalog/\d+(?:/[^/]+)?$', r'\bManufacturer Model\s*#?\s*:\s*' + TOKEN, r'\bEE Model\s*#?\s*:\s*' + TOKEN, ('p.sale-price',)),
    'abcwarehouse': adapter('abcwarehouse', 'abcwarehouse.com', r'^/[a-z0-9][a-z0-9-]*$', SKU, SKU),
    'pcrichard': adapter('pcrichard', 'pcrichard.com', r'^/[^/]+/[^/]+\.html$', r'\bMPN\s*:\s*' + TOKEN, r'\bMODEL\s*:\s*' + TOKEN),
    'brandsmart': adapter('brandsmart', 'brandsmartusa.com', r'^/(?:collections/[^/]+/)?products/[^/]+$', MODEL, SKU),
    'walmart': adapter('walmart', 'walmart.com', r'^/ip/(?:[^/]+/)?\d+$', MODEL, SKU, META_PRICE + ('[itemprop="price"]',)),
    'bestbuy': adapter('bestbuy', 'bestbuy.com', r'^/(?:product|site)/[^?#]+', MODEL, SKU),
    'homedepot': adapter('homedepot', 'homedepot.com', r'^/p/(?:[^/]+/)?\d{6,12}$', MODEL, r'\b(?:Internet|Store SKU)\s*#\s*' + TOKEN),
    'lowes': adapter('lowes', 'lowes.com', r'^/pd/(?:[^/]+/)?\d+$', MODEL, r'\bItem\s*#\s*' + TOKEN),
    'nfm': adapter('nfm', 'nfm.com', r'^/[^/]+/\d+\.html$', MODEL, SKU),
}
