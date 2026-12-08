import { Scrapper } from '../scrappers/Scrapper.js';
import { WalmartScrapper } from '../scrappers/WalmartScrapper.js';
import { StructuredScrapper } from '../scrappers/StructuredScrapper.js';
import { ApiClient } from '../managers/ApiClient.js';
import { PopupView } from '../managers/PopupView.js';
import { GATEWAY, FIREBASE_WEB_API_KEY, DASHBOARD_ORIGIN, LOCAL_DEMO } from '../config.js';
import { configOf, retailerFor, scanCacheKey, validScanCache } from '../shared.js';

document.addEventListener('DOMContentLoaded', async () => {
    const button = document.getElementById('myButton');
    const dashboardButton = document.getElementById('dashboardButton');
    const connection = document.getElementById('connection');
    const keyInput = document.getElementById('firebaseKey');
    const settings = document.getElementById('settingsButton');
    const apiClient = new ApiClient();
    const popupView = new PopupView(apiClient);
    const scrappers = [new StructuredScrapper()];
    const walmart = new WalmartScrapper();
    const configured = async () => LOCAL_DEMO || FIREBASE_WEB_API_KEY || (await chrome.storage.local.get('firebaseWebKey')).firebaseWebKey;

    dashboardButton.title='Open My SmartCart (hold Shift for the local dashboard)';
    dashboardButton.addEventListener('click', event => {
        const fallback=chrome.runtime.getURL('extensionDashboard/dashboard.html');
        const url=DASHBOARD_ORIGIN && !event.shiftKey ? DASHBOARD_ORIGIN+'/?from=extension#saved' : fallback;
        chrome.tabs.create({url}).catch(()=>chrome.tabs.create({url:fallback}));
    });
    settings.hidden = LOCAL_DEMO || Boolean(FIREBASE_WEB_API_KEY);
    settings.addEventListener('click', async () => {connection.hidden=!connection.hidden; if(!connection.hidden)keyInput.value=await configured()||'';});
    connection.addEventListener('submit', async e => {
        e.preventDefault();
        try {
            const {apiKey} = configOf(GATEWAY,keyInput.value);
            await chrome.storage.local.set({firebaseWebKey:apiKey});
            await chrome.storage.local.remove('guest');
            connection.hidden=true;
            popupView.showStatus('Connection saved. Click Scan.');
        } catch (error) {popupView.showError(error.message);}
    });
    if (!await configured()) connection.hidden=false;

    // Session storage survives popup closure, but not browser restart or extension reload.
    // Bind restored state to both the tab and the exact URL, including variant/query changes.
    button.disabled=true;
    try {
        const [url,tabId]=await Scrapper.getUrlId();
        if (url && tabId!=null && await configured()) {
            const key=scanCacheKey(tabId);
            const cache=(await chrome.storage.session.get(key))[key];
            if (validScanCache(cache,url)) popupView.restore(cache,tabId);
            else if (cache) await chrome.storage.session.remove(key);
        }
    } catch (error) {console.warn('Could not restore previous scan:',error.message);}
    finally {button.disabled=false;}

    button.addEventListener('click', async () => {
        if (button.disabled) return;
        button.disabled=true; button.textContent='Scanning…'; document.body.classList.add('scanning');
        popupView.reset();
        try {
            if (!await configured()) {connection.hidden=false;throw new Error('Enter the Firebase web API key first.');}
            const [url,tabId] = await Scrapper.getUrlId();
            if (!url || tabId==null) throw new Error('Open a retailer product page.');
            await chrome.storage.session.remove(scanCacheKey(tabId)).catch(()=>{});
            const scrapper=scrappers.find(item=>item.supportsUrl(url));
            if (!scrapper) throw new Error('This retailer is not supported yet.');
            popupView.showStatus('Identifying product…');
            let product=await scrapper.run(url,tabId);
            if (retailerFor(url)==='walmart' && !product.model && !product.gtin) {
                // Preserve Diego's Walmart-specific passive fallback.
                const fallback=await walmart.run(url,tabId);
                if (fallback.brand && fallback.model) product={...product,brand:fallback.brand,model:fallback.model};
            }
            const [currentUrl,currentId]=await Scrapper.getUrlId();
            if (currentId!==tabId || currentUrl!==url) throw new Error('The active page changed. Scan again.');
            popupView.updateProduct(product);
            popupView.showStatus(LOCAL_DEMO?'Comparing with the local catalog…':'Finding offers and alternatives… The first request after inactivity may take longer.');
            const offers=await apiClient.getOffers(product);
            const [latestUrl,latestId]=await Scrapper.getUrlId();
            if (latestId!==tabId||latestUrl!==url) throw new Error('The active page changed. Scan again.');
            popupView.cacheContext={tabId,url,scannedAt:new Date().toISOString()};
            popupView.updateOffers(offers);
            await popupView.remember();
            popupView.showStatus('');
        } catch (error) {
            popupView.reset(); popupView.showError(error.message || 'Unable to scan this page.');
        } finally {button.disabled=false;button.textContent='Scan';document.body.classList.remove('scanning');}
    });
});
