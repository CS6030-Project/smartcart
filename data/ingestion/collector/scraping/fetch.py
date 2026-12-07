"""Single headless browser, bounded requests, fail-closed access checks."""
from __future__ import annotations

import logging
import os
import re
import time
from urllib.parse import urlparse
from urllib.robotparser import RobotFileParser

import certifi
import requests

LOG = logging.getLogger(__name__)
USER_AGENT = 'SmartCartCourseProject/0.3 (product identity research)'
CHALLENGE = re.compile(r'robot\s+or\s+human|access denied|verify (?:that )?you are human|unusual traffic|complete the captcha|press and hold|request blocked|just a moment', re.I)


class AccessError(RuntimeError):
    def __init__(self, message: str, *, stop_retailer: bool = False):
        super().__init__(message)
        self.stop_retailer = stop_retailer


class PageHTML(str):
    """Rendered HTML and corresponding visible evidence, not raw network state."""
    def __new__(cls, html, *, visible_text='', visible_prices=(), final_url=None):
        instance = super().__new__(cls, html)
        instance.visible_text = visible_text
        instance.visible_prices = tuple(visible_prices)
        instance.final_url = final_url
        return instance


def allowed_url(url, hosts):
    p = urlparse(url)
    try:
        return p.scheme == 'https' and p.hostname in hosts and not p.username and not p.password and p.port in (None, 443)
    except ValueError:
        return False


def check_response(status, title='', text=''):
    if status in (401, 403, 429) or CHALLENGE.search(title + '\n' + text[:1500]):
        raise AccessError(f'access denial or challenge (HTTP {status})', stop_retailer=True)
    if status != 200:
        raise AccessError(f'HTTP {status}', stop_retailer=status is None or status >= 500)


class BrowserFetcher:
    def __init__(self, *, delay_seconds=3.0, timeout_seconds=30, respect_robots=True,
                 max_html_bytes=12_000_000, render_timeout_seconds=12):
        if delay_seconds < 1 or timeout_seconds < 1 or max_html_bytes < 1024 or not respect_robots:
            raise ValueError('invalid limits or robots policy disabled')
        self.delay = float(delay_seconds)
        self.timeout = int(timeout_seconds)
        self.render_timeout = int(render_timeout_seconds)
        self.max_html_bytes = int(max_html_bytes)
        self.session = requests.Session()
        self.session.headers['User-Agent'] = USER_AGENT
        self.rules = {}
        self.last_request = {}
        self.playwright = self.browser = None
        self.contexts = {}

    def _robots(self, url):
        p = urlparse(url)
        origin = f'{p.scheme}://{p.netloc}'
        if origin not in self.rules:
            try:
                response = self.session.get(origin + '/robots.txt', timeout=self.timeout,
                                            verify=certifi.where(), allow_redirects=False)
                # An unavailable policy is not evidence of permission.
                if response.status_code != 200 or len(response.content) > 1_000_000:
                    raise AccessError(f'robots policy unavailable (HTTP {response.status_code})', stop_retailer=True)
                if CHALLENGE.search(response.text[:1500]) or re.search(r'<(?:html|!doctype\s+html)\b', response.text[:1500], re.I):
                    raise AccessError('robots policy response is not a policy file', stop_retailer=True)
                parser = RobotFileParser()
                parser.set_url(origin + '/robots.txt')
                parser.parse(response.text.splitlines())
                self.rules[origin] = parser
            except requests.RequestException as exc:
                raise AccessError('unable to check robots policy', stop_retailer=True) from exc
        return self.rules[origin]

    def _context(self, hostname):
        if self.browser is None:
            from playwright.sync_api import sync_playwright
            self.playwright = sync_playwright().start()
            kwargs = {'headless': True}
            if os.getenv('SMARTCART_BROWSER_CHANNEL'):
                kwargs['channel'] = os.environ['SMARTCART_BROWSER_CHANNEL']
            self.browser = self.playwright.chromium.launch(**kwargs)
        if hostname not in self.contexts:
            self.contexts[hostname] = self.browser.new_context(user_agent=USER_AGENT, service_workers='block')
        return self.contexts[hostname]

    def get(self, url, *, allowed_hosts):
        if not allowed_url(url, allowed_hosts):
            raise AccessError('URL host/scheme not allowed', stop_retailer=True)
        p = urlparse(url)
        rules = self._robots(url)
        if not rules.can_fetch(USER_AGENT, url):
            raise AccessError('robots.txt disallows URL', stop_retailer=True)
        delay = max(self.delay, rules.crawl_delay(USER_AGENT) or 0)
        time.sleep(max(0, delay - (time.monotonic() - self.last_request.get(p.hostname, 0))))
        self.last_request[p.hostname] = time.monotonic()
        from playwright.sync_api import Error as PlaywrightError, TimeoutError as PlaywrightTimeout
        page = None
        try:
            page = self._context(p.hostname).new_page()
            # Block cross-host main-document navigations and unneeded heavy assets.
            # The final URL is checked again because redirects can be followed by
            # the browser before interception is delivered.
            def route_request(route):
                req = route.request
                if req.is_navigation_request() and req.frame == page.main_frame and not allowed_url(req.url, allowed_hosts):
                    route.abort()
                elif req.resource_type in ('image', 'media', 'font'):
                    route.abort()
                else:
                    route.continue_()
            page.route('**/*', route_request)
            response = page.goto(url, wait_until='domcontentloaded', timeout=self.timeout * 1000)
            status = response.status if response else None
            check_response(status, page.title())
            if not allowed_url(page.url, allowed_hosts):
                raise AccessError('off-site redirect', stop_retailer=True)
            if not self._robots(page.url).can_fetch(USER_AGENT, page.url):
                raise AccessError('redirect target disallowed', stop_retailer=True)
            try:
                if 'electronicexpress.com' in p.hostname and '/catalog/' in p.path:
                    page.locator('#model-number-section:visible').first.wait_for(timeout=self.render_timeout * 1000)
                    page.locator('p.sale-price:visible').first.wait_for(timeout=self.render_timeout * 1000)
                else:
                    page.locator('body').wait_for(state='visible', timeout=self.render_timeout * 1000)
                    if 'electronicexpress.com' in p.hostname and '/cat/' in p.path:
                        page.locator('a[href*="/catalog/"]').first.wait_for(state='attached', timeout=self.render_timeout * 1000)
                    else:
                        page.wait_for_timeout(1000)
            except PlaywrightTimeout:
                pass  # Extraction will reject a page without sufficient evidence.
            visible = page.locator('body').inner_text(timeout=5000)
            check_response(status, page.title(), visible)
            if not allowed_url(page.url, allowed_hosts):
                raise AccessError('off-site navigation', stop_retailer=True)
            html = page.content()
            if len(html.encode('utf-8')) > self.max_html_bytes:
                raise AccessError('rendered HTML exceeds configured size limit')
            prices = page.locator('p.sale-price:visible').all_inner_texts() if 'electronicexpress.com' in p.hostname else ()
            return PageHTML(html, visible_text=visible, visible_prices=prices, final_url=page.url)
        except PlaywrightError as exc:
            raise AccessError(f'browser navigation failed: {type(exc).__name__}', stop_retailer=True) from exc
        finally:
            if page is not None:
                try:
                    page.close()
                except PlaywrightError:
                    LOG.warning("browser page cleanup failed for %s", p.hostname)
            self.last_request[p.hostname] = time.monotonic()

    def close(self):
        try:
            if self.browser:
                self.browser.close()
        finally:
            if self.playwright:
                self.playwright.stop()
            self.contexts.clear()
            self.browser = self.playwright = None
            self.session.close()


# Compatibility for existing tests/imports; the engine is now Playwright only.
HtmlFetcher = BrowserFetcher
