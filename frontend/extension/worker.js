import { DASHBOARD_ORIGIN } from './config.js';
import { registerDashboardBridge } from './dashboardBridge.js';
import { ApiClient } from './managers/GuestClient.js';
import { scanCacheKey } from './shared.js';

const api = new ApiClient();
chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'}).catch(() => {});
const allowed = ['popup/popup.html','extensionDashboard/dashboard.html'].map(path => chrome.runtime.getURL(path));
chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || !allowed.includes(sender.url) || message?.type !== 'compare') return false;
    api.compare(message.body).then(data => reply({data}), error => reply({error:
        error.name === 'TimeoutError' ? 'The comparison timed out. Please retry.' :
        error instanceof TypeError ? 'Unable to reach SmartCart. Check your connection.' : error.message
    }));
    return true;
});

// Avoid carrying a scan across navigation, reload or a closed tab.
chrome.tabs.onRemoved.addListener(tabId=>chrome.storage.session.remove(scanCacheKey(tabId)).catch(()=>{}));
chrome.tabs.onUpdated.addListener((tabId,change)=>{
    if (change.status==='loading' || change.url) chrome.storage.session.remove(scanCacheKey(tabId)).catch(()=>{});
});

registerDashboardBridge(chrome.runtime,chrome.storage.local,DASHBOARD_ORIGIN);
