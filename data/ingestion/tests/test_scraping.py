"""Deterministic regression fixtures. These are not live retailer snapshots."""
from __future__ import annotations

import json
import os
import threading
import unittest
from unittest.mock import patch

from collector.scraping.adapters import ADAPTERS
from collector.scraping.catalog import CatalogCollector, select_catalog
from collector.scraping.extract import ExtractionError, extract_product
from collector.scraping.fetch import AccessError, BrowserFetcher, PageHTML, check_response
from common.config import load_config
from common.records import normalize_gtin, normalize_listing

URLS = {
    'abt': 'https://www.abt.com/LG-TV/p/240655.html',
    'electronicexpress': 'https://www.electronicexpress.com/catalog/69828/lg-tv',
    'abcwarehouse': 'https://www.abcwarehouse.com/lg-oled65c6pua',
    'pcrichard': 'https://www.pcrichard.com/lg-tv/OLED65C6.html',
    'brandsmart': 'https://www.brandsmartusa.com/products/lg-tv',
    'walmart': 'https://www.walmart.com/ip/18196407846',
    'bestbuy': 'https://www.bestbuy.com/product/lg-tv/6673112',
    'homedepot': 'https://www.homedepot.com/p/341947388',
    'lowes': 'https://www.lowes.com/pd/lg-tv/1000308681',
    'nfm': 'https://www.nfm.com/lg-tv/70122189.html',
}
MODEL = 'OLED65C6PUA'
TV = 'LG 65-inch OLED 4K Smart TV - OLED65C6PUA'


def product_html(title=TV, model=MODEL, brand='LG', price='1399.99', *, gtin='0195174137666', body='', props=(), description=None, offers=None, product_extra=None):
    p = {'@type': 'Product', 'name': title, 'model': model, 'brand': {'name': brand},
         'sku': '123456', 'additionalProperty': list(props),
         'offers': offers if offers is not None else {'@type': 'Offer', 'price': price, 'priceCurrency': 'USD',
              'itemCondition': 'https://schema.org/NewCondition', 'availability': 'https://schema.org/InStock', 'seller': {'name': 'Test retailer'}}}
    if gtin: p['gtin13'] = gtin
    if description: p['description'] = description
    p.update(product_extra or {})
    return f'<html><head><title>{title}</title><script type="application/ld+json">{json.dumps(p)}</script></head><body><h1>{title}</h1>{body}</body></html>'


def extract(retailer='abt', html=None, category='television', model=MODEL, brand='LG'):
    return extract_product(html or product_html(), URLS[retailer], ADAPTERS[retailer], category,
                           expected_model=model, expected_brand=brand)


def ee_html(title=TV, model=MODEL, price='$1399.99', sku='OLED65C6P', upc='195174137666', features=''):
    html = f'<html><head><title>{title}</title></head><body><h1>{title}</h1><div id="model-number-section"><p>EE Model #: <b>{sku}</b></p><p>Manufacturer Model #: <b>{model}</b></p><p>UPC/EAN: <b>{upc}</b></p></div><p>AT A GLANCE</p><p>{features}</p><p>WHAT’S IN THE BOX</p><p class="sale-price">{price}</p><p class="marked-price">$2699.95</p><p>In Stock &amp; Ready to Ship</p><p>Recommended accessories</p><span>$19.99</span></body></html>'
    return PageHTML(html, visible_text=f'{title}\nEE Model #: {sku}\nManufacturer Model #: {model}\nUPC/EAN: {upc}\nAT A GLANCE\n{features}\nWHAT’S IN THE BOX\n{price}\n$2699.95\nIn Stock & Ready to Ship\nRecommended accessories\n$19.99', visible_prices=(price,))


class ExtractionRegressionTests(unittest.TestCase):
    def test_abt_offer_condition_and_normalized_gtin(self):
        row = extract()
        self.assertEqual(row['gtin'], '00195174137666')
        self.assertEqual(row['condition'], 'new')
        self.assertEqual(row['availability'], 'instock')
        self.assertEqual(row['seller'], 'Test retailer')
        self.assertEqual(row['price'], '1399.99')
        self.assertEqual(row['specifications']['screenInches'], 65)

    def test_ee_manufacturer_id_not_store_sku(self):
        row = extract('electronicexpress', ee_html())
        self.assertEqual(row['model'], MODEL)
        self.assertEqual(row['source_listing_id'], 'OLED65C6P')
        self.assertEqual(row['price'], '1399.99')
        self.assertEqual(row['gtin'], '00195174137666')
        self.assertEqual(row['condition'], 'unknown')
        self.assertEqual(row['availability'], 'instock')

    def test_abc_sale_excludes_original_and_open_box(self):
        html = f'<html><head><title>{TV}</title></head><body><h1>{TV}</h1><p>SKU: {MODEL}</p><p>Compare at $1,599.99</p><p>Sale: $1,399.99</p><p>Open box from $1,259</p><p>Pay only $1,324.99 with coupon</p></body></html>'
        row = extract('abcwarehouse', html)
        self.assertEqual(row['price'], '1399.99')
        self.assertIsNone(row['gtin'])
        self.assertEqual(row['condition'], 'unknown')

    def test_abc_integer_price_and_explicit_capacity(self):
        title = 'Whirlpool WRS325SDHZ 25.5 Cu. Ft. Side-by-Side Refrigerator'
        html = f'<html><head><title>{title}</title></head><body><h1>{title}</h1><p>SKU: WRS325SDHZ</p><p>Sale: $1,548</p><p>Pay only $1,498</p><table><tr><td>Total Refrigerator Capacity Volume</td><td>24.5</td></tr><tr><td>Door Style Configuration</td><td>Side-by-Side</td></tr></table></body></html>'
        row = extract('abcwarehouse', html, 'refrigerator', 'WRS325SDHZ', 'Whirlpool')
        self.assertEqual(row['price'], '1548.00')
        self.assertEqual(row['specifications']['capacityCubicFeet'], 24.5)
        self.assertEqual(row['specifications']['configuration'], 'side_by_side')

    def test_pcrichard_mpn_not_retailer_model(self):
        html = product_html(model='OLED65C6', body='<p>MODEL: OLED65C6</p><p>MPN: OLED65C6PUA</p>')
        self.assertEqual(extract('pcrichard', html)['model'], MODEL)

    def test_abc_unbound_schema_does_not_override_visible_offer(self):
        # Based on the observed SKU/heading/Sale labels, not a live HTML capture.
        h1 = 'LG OLED65C6PUA 24401'
        unrelated = {'@type':'Product', 'name':'Unrelated accessory', 'sku':'777777',
                     'offers':{'price':'19.99','priceCurrency':'USD'}, 'gtin13':'0195174137666'}
        html = f'<html><head><title>{TV}</title><script type="application/ld+json">{json.dumps(unrelated)}</script></head><body><h1>{h1}</h1><p>SKU: {MODEL}</p><p>Compare at $1,599.99</p><p>Sale: $1,399.99</p></body></html>'
        row = extract('abcwarehouse',html)
        self.assertEqual(row['price'],'1399.99')
        self.assertEqual(row['model'],MODEL)
        self.assertIsNone(row['gtin'])
        self.assertEqual(row['extraction_method'],'html')

    def test_abc_sale_from_other_sku_is_not_primary_offer(self):
        html = f'<html><head><title>{TV}</title></head><body><h1>{TV}</h1><p>SKU: {MODEL}</p><p>SKU: OLED55C6PUA</p><p>Sale: $999.99</p></body></html>'
        with self.assertRaises(ExtractionError): extract('abcwarehouse',html)

    def test_abc_conflicting_primary_schema_rejected(self):
        html = product_html(model='OLED55C6PUA',body=f'<p>SKU: {MODEL}</p><p>Sale: $1,399.99</p>')
        with self.assertRaises(ExtractionError): extract('abcwarehouse',html)

    def test_pc_store_id_in_structured_mpn(self):
        html = product_html(model='OLED65C6',product_extra={'mpn':'OLED65C6'},body='<p>MODEL: OLED65C6</p><p>MPN: OLED65C6PUA</p><p>MODEL: 5S4KHD2-1-5M</p><p>MPN: 5S4KHD2-1.5M</p>')
        row = extract('pcrichard',html)
        self.assertEqual(row['model'],MODEL)
        self.assertEqual(row['source_listing_id'],'OLED65C6')

    def test_pc_unrelated_structured_mpn_rejected(self):
        html = product_html(model='OLED65C6',product_extra={'mpn':'OLED55C6PUA'},body='<p>MODEL: OLED65C6</p><p>MPN: OLED65C6PUA</p>')
        with self.assertRaises(ExtractionError): extract('pcrichard',html)

    def test_pc_blog_is_not_product(self):
        self.assertFalse(ADAPTERS['pcrichard'].is_product_url('https://www.pcrichard.com/what-are-oled-tvs/Blog-18100.html'))

    def test_brandsmart_explicit_model_offer(self):
        html = product_html(body='<p>Model: OLED65C6PUA | SKU: OLED65C6PUA |</p><p>$2699.99</p><p>$1324.99 with rebate</p>')
        self.assertEqual(extract('brandsmart', html)['price'], '1399.99')

    def test_walmart_offer_and_availability_not_guessed(self):
        html = f'<html><head><title>{TV}</title></head><body><h1>{TV}</h1><p>Now $1,279.99</p><p>was $2,699.99</p><p>Order now to get it when it’s back in stock.</p><p>Recommended accessories</p><p>Now $19.99</p></body></html>'
        row = extract('walmart', html)
        self.assertEqual(row['price'], '1279.99')
        self.assertEqual(row['availability'], 'outofstock')
        self.assertIsNone(row['seller'])

    def test_other_registered_adapters_accept_explicit_product_schema(self):
        for key in ('bestbuy', 'homedepot', 'lowes', 'nfm'):
            with self.subTest(retailer=key): self.assertEqual(extract(key)['model'], MODEL)

    def test_all_five_categories(self):
        rows = [
          ('refrigerator','Whirlpool 24.55 Cu. Ft. Side-by-Side Refrigerator','WRS325SDHZ','Whirlpool', {'capacityCubicFeet':24.55,'configuration':'side_by_side'}),
          ('dishwasher','GE 24-Inch 47 dBA Top Control Dishwasher','GDT650SYVFS','GE', {'widthInches':24.0,'noiseDb':47,'controlLocation':'top'}),
          ('washing_machine','LG 4.5 Cu. Ft. Black Steel Front Load Washer','WM4000HBA','LG', {'capacityCubicFeet':4.5,'loadingType':'front_load','finish':'Black Steel'}),
          ('air_conditioner','LG 6,000 BTU 115 V Window Air Conditioner','LW6024R','LG', {'coolingBtu':6000,'equipmentType':'window','voltage':115}),
        ]
        for category,title,model,brand,expected in rows:
            with self.subTest(category=category):
                row = extract(html=product_html(title,model,brand,gtin=None),category=category,model=model,brand=brand)
                self.assertEqual(normalize_listing(row)['category'],category)
                for k,v in expected.items(): self.assertEqual(row['specifications'][k],v)

    def test_native_refresh_and_vrr_not_confused(self):
        row = extract(html=product_html(description='Native 120Hz refresh rate, with VRR up to 165Hz. Peak white and perfect black.'))
        specs = row['specifications']
        self.assertEqual(specs['nativeRefreshHz'],120)
        self.assertEqual(specs['maxVrrHz'],165)
        self.assertNotIn('finish',specs)

    def test_gtin_equivalence_and_invalid_digit(self):
        self.assertEqual(normalize_gtin('195174137666'),normalize_gtin('0195174137666'))
        with self.assertRaises(ValueError): normalize_gtin('195174137667')

    def test_seed_is_not_identity_evidence(self):
        html = '<html><body><h1>LG television</h1><p>Recommended: OLED65C6PUA</p><p>$1399.99</p></body></html>'
        with self.assertRaisesRegex(ExtractionError,'missing verified'): extract(html=html)

    def test_wrong_model_rejected(self):
        html = product_html(title=TV.replace(MODEL,'OLED55C6PUA'),model='OLED55C6PUA')
        with self.assertRaisesRegex(ExtractionError,'conflicts'): extract(html=html)

    def test_multiple_direct_prices_rejected(self):
        offers = [{'price':'1399.99','priceCurrency':'USD'}, {'price':'1199.99','priceCurrency':'USD'}]
        with self.assertRaisesRegex(ExtractionError,'conflicting direct'): extract(html=product_html(offers=offers))

    def test_ee_conflicting_visible_prices(self):
        html = ee_html()
        html.visible_prices = ('$1399.99','$1299.99')
        with self.assertRaisesRegex(ExtractionError,'conflicting primary'): extract('electronicexpress',html)

    def test_aggregate_range_is_not_offer(self):
        with self.assertRaisesRegex(ExtractionError,'selling price'):
            extract(html=product_html(offers={'@type':'AggregateOffer','lowPrice':'99','priceCurrency':'USD'}))

    def test_non_usd_offer_not_used(self):
        with self.assertRaisesRegex(ExtractionError,'selling price'):
            extract(html=product_html(offers={'price':'99','priceCurrency':'EUR'}))

    def test_rejects_accessory_and_wrong_category(self):
        html=product_html(title='LG Replacement TV Remote OLED65C6PUA')
        with self.assertRaises(ExtractionError): extract(html=html)
        with self.assertRaises(ExtractionError): extract(category='dishwasher')

    def test_out_of_scope_used_offer(self):
        with self.assertRaisesRegex(ExtractionError,'non-new'):
            extract(html=product_html(offers={'price':'100','priceCurrency':'USD','itemCondition':'https://schema.org/UsedCondition'}))

    def test_no_fake_offer_from_related_item(self):
        html=product_html(title='LG 55-inch OLED TV - OLED55C6PUA', model='OLED55C6PUA')
        html=html.replace('<h1>LG 55-inch OLED TV - OLED55C6PUA</h1>', '<h1>LG 65-inch OLED TV - OLED65C6PUA</h1>')
        with self.assertRaises(ExtractionError): extract(html=html)


class FixtureFetcher:
    def __init__(self,pages): self.pages=pages; self.calls=[]
    def get(self,url,*,allowed_hosts):
        self.calls.append(url)
        result=self.pages.get(url,AccessError('HTTP 404'))
        if isinstance(result,Exception): raise result
        return result


class CollectorRegressionTests(unittest.TestCase):
    def config(self, retailers, mode='seeds'):
        return {'discovery_mode':mode, 'max_runtime_seconds':60,'max_attempts':30,'retailers':retailers}

    def test_404_continues_same_retailer(self):
        bad='https://www.abt.com/old/p/100.html'
        cfg=self.config({'abt':{'enabled':True,'products':[{'url':bad,'category':'television'},{'url':URLS['abt'],'category':'television'}]}})
        fetcher=FixtureFetcher({URLS['abt']:product_html()})
        collector=CatalogCollector(cfg,max_records=10,fetcher=fetcher)
        self.assertEqual(len(list(collector.records())),1)
        self.assertEqual(fetcher.calls,[bad,URLS['abt']])
        self.assertFalse(collector.diagnostics()['abt']['blocked'])

    def test_access_denial_stops_retailer(self):
        bad='https://www.abt.com/blocked/p/100.html'
        cfg=self.config({'abt':{'enabled':True,'products':[{'url':bad,'category':'television'},{'url':URLS['abt'],'category':'television'}]}})
        fetcher=FixtureFetcher({bad:AccessError('HTTP 403',stop_retailer=True),URLS['abt']:product_html()})
        collector=CatalogCollector(cfg,fetcher=fetcher)
        self.assertEqual(list(collector.records()),[])
        self.assertEqual(fetcher.calls,[bad])
        self.assertTrue(collector.diagnostics()['abt']['blocked'])

    def test_http_200_challenge(self):
        for title in ('Robot or human?','Verify you are human','Access denied'):
            with self.assertRaises(AccessError) as cm: check_response(200,title)
            self.assertTrue(cm.exception.stop_retailer)
        with self.assertRaises(AccessError) as cm: check_response(404,'Page not found')
        self.assertFalse(cm.exception.stop_retailer)

    def test_category_discovery_and_overlap(self):
        a='https://www.abt.com/OLED-TVs/c/2282.html'; e='https://www.electronicexpress.com/cat/hdtv-and-video?N=l2-579'
        pages={a:f'<a href="{URLS["abt"]}">{TV}</a><a href="https://evil.example/p/999.html">offsite</a>',e:f'<a href="{URLS["electronicexpress"]}">{TV}</a>',URLS['abt']:product_html(),URLS['electronicexpress']:ee_html()}
        cfg=self.config({'abt':{'enabled':True,'products':[],'category_urls':{'television':[a]}},'electronicexpress':{'enabled':True,'products':[],'category_urls':{'television':[e]}}},'category')
        collector=CatalogCollector(cfg,max_records=500,fetcher=FixtureFetcher(pages))
        rows=list(collector.records())
        self.assertEqual(len(rows),2)
        self.assertEqual(collector.coverage()['multi_retailer_models'],1)
        self.assertEqual(collector.stats.discovered,2)

    def test_discovery_access_denial_stops_only_that_source(self):
        a='https://www.abt.com/OLED-TVs/c/2282.html'; e='https://www.electronicexpress.com/cat/hdtv-and-video?N=l2-579'
        cfg=self.config({'abt':{'enabled':True,'category_urls':{'television':[a,a+'?page=2']}},'electronicexpress':{'enabled':True,'category_urls':{'television':[e]}}},'category')
        pages={a:AccessError('HTTP 403',stop_retailer=True),e:f'<a href="{URLS["electronicexpress"]}">{TV}</a>',URLS['electronicexpress']:ee_html()}
        fetcher=FixtureFetcher(pages); c=CatalogCollector(cfg,fetcher=fetcher)
        self.assertEqual(len(list(c.records())),1)
        self.assertNotIn(a+'?page=2',fetcher.calls)

    def test_overlap_first_and_dedup(self):
        a=extract(); e=extract('electronicexpress',ee_html()); single={**a,'model':'OLED55C6PUA','source_url':'https://www.abt.com/other/p/1.html'}
        selected,conflicts=select_catalog([single,a,a,e],2)
        self.assertEqual(len(selected),2)
        self.assertEqual({r['model'] for r in selected},{MODEL})
        self.assertEqual(conflicts,set())

    def test_conflicting_gtin_groups_quarantined(self):
        a=extract(); e=extract('electronicexpress',ee_html()); e['gtin']='00883049435879'
        selected, conflicts=select_catalog([a,e],500)
        self.assertEqual(selected,[])
        self.assertEqual(len(conflicts),1)

    def test_configured_registry_selects_all_ten(self):
        config=load_config()['collector']
        self.assertEqual(set(config['retailers']),set(URLS))
        self.assertEqual(config['max_records'],500)
        self.assertEqual({k for k, v in config['retailers'].items() if v['enabled']},set(URLS))
        collector=CatalogCollector(config)
        try:
            self.assertEqual(set(collector._active()),set(URLS))
        finally:
            collector.fetcher.close()

    def test_all_retailers_selected_and_partial_failure_isolated(self):
        cfg=self.config({k:{'enabled':True,'products':[{'url':url,'category':'television'}]} for k,url in URLS.items()})
        unavailable={'walmart','bestbuy','homedepot','lowes','nfm'}
        pages={url: (AccessError('HTTP 403',stop_retailer=True) if k in unavailable else product_html()) for k,url in URLS.items()}
        fetcher=FixtureFetcher(pages)
        c=CatalogCollector(cfg,fetcher=fetcher)
        rows=list(c.records())
        self.assertEqual(set(fetcher.calls),set(URLS.values()))
        self.assertEqual({r['retailer'] for r in rows},set(URLS)-unavailable)
        self.assertEqual(c.stats.failed,5)
        self.assertEqual({k for k,v in c.diagnostics().items() if v['blocked']},unavailable)

    def test_parallel_workers_keep_thread_affinity_and_isolate_denials(self):
        keys = ('abt', 'electronicexpress', 'abcwarehouse')
        category_urls = {'abt': 'https://www.abt.com/OLED-TVs/c/2282.html',
                         'electronicexpress': 'https://www.electronicexpress.com/cat/hdtv-and-video?N=l2-579',
                         'abcwarehouse': 'https://www.abcwarehouse.com/oled'}
        additional = {'abt': 'https://www.abt.com/LG-OLED55C6PUA/p/240656.html',
                      'electronicexpress': 'https://www.electronicexpress.com/catalog/69829/lg-oled55c6pua'}
        cfg = self.config({k: {'enabled': True, 'products': [{'url': URLS[k], 'category': 'television'}],
                               'category_urls': {'television': [category_urls[k]]}} for k in keys}, 'category')
        cfg['parallel_workers'] = 3
        first = threading.Barrier(3, timeout=5)
        lock = threading.Lock()
        opened, closed, calls = [], [], []
        pages = {URLS[k]: product_html() for k in keys}
        pages[URLS['abcwarehouse']] = AccessError('HTTP 403', stop_retailer=True)
        for k, url in additional.items():
            pages[category_urls[k]] = f'<a href="{url}">LG OLED55C6PUA 55-inch OLED 4K TV</a>'
            pages[url] = product_html(title='LG 55-inch OLED 4K TV OLED55C6PUA', model='OLED55C6PUA', gtin=None)

        class ThreadBoundFetcher:
            def __init__(self, **kwargs):
                self.owner = threading.get_ident()
                with lock:
                    opened.append(self.owner)
            def get(self, url, *, allowed_hosts):
                assert self.owner == threading.get_ident()
                with lock:
                    calls.append((url, self.owner))
                if url in {URLS[k] for k in keys}:
                    first.wait()  # Cannot pass if the three initial requests run serially.
                value = pages[url]
                if isinstance(value, Exception):
                    raise value
                return value
            def close(self):
                assert self.owner == threading.get_ident()
                with lock:
                    closed.append(self.owner)

        with patch.dict(os.environ, {'SMARTCART_WORKERS': '3'}), patch('collector.scraping.catalog.BrowserFetcher', ThreadBoundFetcher):
            c = CatalogCollector(cfg)
            rows = list(c.records())
        self.assertEqual(len(rows), 4)
        self.assertEqual(c.stats.attempted, 5)
        self.assertEqual(c.stats.failed, 1)
        self.assertEqual(c.coverage()['multi_retailer_models'], 2)
        self.assertTrue(c.diagnostics()['abcwarehouse']['blocked'])
        self.assertNotIn(category_urls['abcwarehouse'], dict(calls))
        for k in additional:
            self.assertEqual(dict(calls)[URLS[k]], dict(calls)[category_urls[k]])
            self.assertEqual(dict(calls)[URLS[k]], dict(calls)[additional[k]])
        self.assertEqual(len({owner for url, owner in calls if url in URLS.values()}), 3)
        self.assertCountEqual(opened, closed)

    def test_parallel_workers_share_attempt_budget(self):
        keys = ('abt', 'electronicexpress', 'abcwarehouse', 'pcrichard', 'brandsmart')
        cfg = self.config({k: {'enabled': True, 'products': [{'url': URLS[k], 'category': 'television'}]} for k in keys}, 'category')
        cfg.update(parallel_workers=3, max_attempts=2)
        calls = []
        lock = threading.Lock()
        class CountingFetcher:
            def __init__(self, **kwargs): pass
            def get(self, url, *, allowed_hosts):
                with lock:
                    calls.append(url)
                return product_html()
            def close(self): pass
        with patch.dict(os.environ, {'SMARTCART_WORKERS': '3'}), patch('collector.scraping.catalog.BrowserFetcher', CountingFetcher):
            c = CatalogCollector(cfg)
            list(c.records())
        self.assertEqual(c.stats.attempted, 2)
        self.assertEqual(len(calls), 2)

    def test_browser_page_creation_failure_is_source_error(self):
        from playwright.sync_api import Error
        fetcher=BrowserFetcher()
        try:
            with patch.object(fetcher,"_robots") as robots, patch.object(fetcher,"_context",side_effect=Error("browser closed")):
                robots.return_value.can_fetch.return_value=True
                robots.return_value.crawl_delay.return_value=0
                with self.assertRaises(AccessError) as cm:
                    fetcher.get(URLS["abt"],allowed_hosts=set(ADAPTERS["abt"].hosts))
                self.assertTrue(cm.exception.stop_retailer)
        finally:
            fetcher.close()

    def test_malformed_discovery_link_is_skipped(self):
        adapter=ADAPTERS['abt']
        html='<a href="https://[bad">bad</a><a href="'+URLS['abt']+'">good</a>'
        self.assertEqual(adapter.discover_links(html,'https://www.abt.com/'),[URLS['abt']])


@unittest.skipUnless(os.getenv('RUN_BROWSER_SMOKE')=='1','set RUN_BROWSER_SMOKE=1 to test installed Chromium')
class BrowserSmoke(unittest.TestCase):
    def test_rendered_javascript_without_network(self):
        from playwright.sync_api import sync_playwright
        with sync_playwright() as p:
            kwargs={'headless':True}
            if os.getenv('TEST_CHROMIUM_EXECUTABLE'):
                kwargs['executable_path']=os.environ['TEST_CHROMIUM_EXECUTABLE']
            browser=p.chromium.launch(**kwargs)
            try:
                page=browser.new_page()
                page.set_content('<div id="result"></div><script>document.querySelector("#result").textContent="SmartCart"</script>')
                self.assertEqual(page.locator('#result').inner_text(),'SmartCart')
            finally: browser.close()

    def test_three_independent_browser_threads(self):
        from concurrent.futures import ThreadPoolExecutor
        from playwright.sync_api import sync_playwright
        ready = threading.Barrier(3, timeout=20)
        def render(value):
            with sync_playwright() as p:
                kwargs = {'headless': True}
                if os.getenv('TEST_CHROMIUM_EXECUTABLE'):
                    kwargs['executable_path'] = os.environ['TEST_CHROMIUM_EXECUTABLE']
                browser = p.chromium.launch(**kwargs)
                try:
                    page = browser.new_page()
                    ready.wait()
                    page.set_content(f'<div id="result"></div><script>document.querySelector("#result").textContent="worker-{value}"</script>')
                    return page.locator('#result').inner_text()
                finally:
                    browser.close()
        with ThreadPoolExecutor(max_workers=3) as pool:
            self.assertEqual(list(pool.map(render, range(3))), ['worker-0','worker-1','worker-2'])
