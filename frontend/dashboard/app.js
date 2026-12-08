import { createClient } from './client.js';
import { productRequest, savedRequest, bookmarkFrom, bookmarkKey, readLocal, saveLocal, deleteLocal, SAMPLES } from './model.js';
import { retailers, categoryNames, normalizedSorts, responseOK, mergeComparisonPage, refreshComparison, safeLink } from './shared.js';
import { node, action, link, renderComparison } from './managers/ComparisonView.js';
import { DASHBOARD_ORIGIN, EXTENSION_ID, FIREBASE_WEB_API_KEY, LOCAL_DEMO } from './config.js';
const $=id=>document.getElementById(id),api=createClient();
let connected=false, extensionSaves=[], bridgeBusy=false, activeRequest=0;
const tabNames=['saved','compare','guide','install'];
function tab(){const target=location.hash.slice(1);return tabNames.includes(target)?target:'saved';}
function navigate(){const name=tab();document.querySelectorAll('[data-panel]').forEach(p=>p.hidden=p.id!==name);document.querySelectorAll('[data-tab]').forEach(a=>a.dataset.tab===name?a.setAttribute('aria-current','page'):a.removeAttribute('aria-current'));window.scrollTo(0,0);}
window.addEventListener('hashchange',navigate);navigate();
function message(el,text,error=false){el.classList.remove('loading');el.removeAttribute('aria-busy');el.textContent=text;el.classList.toggle('error',error);if(error)el.classList.add('comparison-bad');else el.classList.remove('comparison-bad');}
function errorText(e){if(e?.name==='TimeoutError'||e?.name==='AbortError')return 'The service took too long to respond. It may still be starting. Please retry.';return e instanceof TypeError?'Unable to reach SmartCart. Check your network connection.':e?.message||'Request failed. Please retry.';}
function bridge(type,bookmark){return new Promise((resolve,reject)=>{if(location.origin!==DASHBOARD_ORIGIN||!globalThis.chrome?.runtime?.sendMessage||!EXTENSION_ID)return reject(Error('SmartCart extension is not connected. Install or reload the latest package, or use web comparison.'));try{chrome.runtime.sendMessage(EXTENSION_ID,{type,...(bookmark?{bookmark}: {})},reply=>{const err=chrome.runtime.lastError;if(err||!reply?.ok)return reject(Error(reply?.error||'Unable to connect. Install or reload the latest SmartCart extension.'));resolve(reply);});}catch{reject(Error('The extension is unavailable in this browser.'));}});}
function showBridge(text,error=false){message($('bridge-status'),text,error);$('connect').hidden=connected;$('disconnect').hidden=!connected;$('sync').hidden=!connected;}
async function syncBridge(){if(bridgeBusy)return;bridgeBusy=true;$('connect').disabled=$('sync').disabled=$('disconnect').disabled=true;try{const r=await bridge('smartcart.saved.list');extensionSaves=Array.isArray(r.bookmarks)?r.bookmarks:[];connected=true;sessionStorage.setItem('smartcart.bridge.connected','yes');showBridge('Extension connected · '+extensionSaves.length+' saved from Chrome. Web saves are shown separately.');renderSaved();}catch(e){connected=false;extensionSaves=[];sessionStorage.removeItem('smartcart.bridge.connected');showBridge(errorText(e),true);renderSaved();}finally{bridgeBusy=false;$('connect').disabled=$('sync').disabled=$('disconnect').disabled=false;}}
$('connect').addEventListener('click',syncBridge);$('sync').addEventListener('click',syncBridge);$('disconnect').addEventListener('click',()=>{if(bridgeBusy)return;connected=false;extensionSaves=[];sessionStorage.removeItem('smartcart.bridge.connected');showBridge('Extension disconnected. Its saved products have not been deleted.');renderSaved();});
// Reconnect in the current tab only after an explicit connection, or after clicking Dashboard in the popup.
if(LOCAL_DEMO){
    $('local-notice').hidden=false;
    document.querySelectorAll('[data-cloud-only]').forEach(a=>a.hidden=true);
    $('connect').hidden=true;$('sync').hidden=true;$('disconnect').hidden=true;
    $('bridge-status').textContent='This local website has its own saved collection. SmartCart (Local) extension saves remain in its installed dashboard.';
    $('install-intro').textContent='Install SmartCart (Local). Keep the Docker environment running while using this package.';
}else if(new URLSearchParams(location.search).get('from')==='extension'||sessionStorage.getItem('smartcart.bridge.connected')==='yes')syncBridge();
function persistWeb(item){saveLocal(localStorage,item);$('saved-count').textContent=readLocal(localStorage).length+extensionSaves.length+' saved';}
function comparisonCard(target,product,initial,{snapshot=false,sorts=normalizedSorts(),open={exact:true,similar:true},onUpdate,onSave}={}){
    let data=initial,busy=false,live=!snapshot,currentSorts=normalizedSorts(sorts),currentOpen={...open};
    const content=node('div'),status=node('p','status');status.setAttribute('role','status');status.setAttribute('aria-live','polite');const controls=node('div','actions');
    const refresh=action('Refresh comparison',()=>update(null,true));controls.append(refresh);
    const save=onSave?action('Save product',async()=>{try{await onSave(data,currentSorts,currentOpen);message(status,'Saved to My SmartCart.');}catch(e){message(status,errorText(e),true);}}):null;if(save)controls.append(save);
    target.append(content,status,controls);
    function draw(){renderComparison(content,data,{snapshot:!live,sorts:currentSorts,open:currentOpen,busy,onPage:update});refresh.disabled=busy;if(save)save.disabled=busy||!responseOK(data)||!['RESOLVED','UNLISTED'].includes(data.status);}
    async function update(group,replace,sort){if(busy)return;const key=group==='exact'?'exactMatches':'similarProducts';const offset=group&&!replace?data?.[key]?.nextOffset:0;if(group&&offset==null)return;const nextSorts={...currentSorts};if(sort&&group)nextSorts[group]=sort;busy=true;message(status,'Updating comparison…');draw();try{let next;if(!group)next=await api.getOffers(product,nextSorts.exact,nextSorts.similar);else if(!live){const counts={exact:data.exactMatches.items.length,similar:data.similarProducts.items.length};counts[group]=replace?3:counts[group]+5;next=await refreshComparison(api,product,nextSorts,counts);mergeComparisonPage(data,next,group,true);}else{const page=await api.getOffers(product,nextSorts.exact,nextSorts.similar,group,offset,replace?3:5);next=mergeComparisonPage(data,page,group,replace);if(!replace&&next[key].nextOffset!=null&&next[key].nextOffset<=offset)throw Error('Catalog page did not advance. Refresh again.');}if(!responseOK(next))throw Error('Unexpected comparison response.');data=next;currentSorts=nextSorts;live=true;await onUpdate?.(data,currentSorts,currentOpen);message(status,'Updated '+new Date().toLocaleTimeString());}catch(e){message(status,errorText(e),true);}finally{busy=false;draw();}}
    draw();
}
function renderSaved(){const web=readLocal(localStorage),all=[...extensionSaves.map(p=>({p,source:'extension'})),...web.map(p=>({p,source:'web'}))];$('saved-count').textContent=all.length+' saved';const root=$('saved-list');root.replaceChildren();if(!all.length){const empty=node('div','empty-state');empty.append(node('span','','☆'),node('h3','','Your collection starts here'),node('p','','Bookmark a product in the Chrome popup, or try a web comparison and save the result.'));const actions=node('div','actions');const a=node('a','primary','Get extension');a.href='#install';const b=node('a','secondary','Try a comparison');b.href='#compare';actions.append(a,b);empty.append(actions);root.append(empty);return;}
    for(const {p,source} of all){const card=node('article','product-card');const title=p.comparisonData?.product?.title||[p.brand,p.model].filter(Boolean).join(' ')||'Saved product';card.append(node('p','eyebrow',source==='extension'?'CHROME EXTENSION':'WEB COLLECTION'),node('h3','',title),node('p','comparison-muted','Saved '+(p.savedAt&&Number.isFinite(Date.parse(p.savedAt))?new Date(p.savedAt).toLocaleString():'date unknown')));if(safeLink(p.url))card.append(link(p.url,'Visit original product ↗'));try{const request=savedRequest(p);comparisonCard(card,request,p.comparisonData,{snapshot:true,sorts:p.comparisonSorts,open:{exact:p.comparisonOpen?.exact!==false,similar:p.comparisonOpen?.similar===true},onUpdate:async(data,sorts,open)=>{if(source==='web')persistWeb({...p,comparisonData:data,comparisonSorts:{...sorts},comparisonOpen:{...open},comparisonAt:new Date().toISOString()});}});if(source==='extension')card.append(node('p','comparison-muted','Updates on this page are for this session; the original Chrome bookmark remains saved.'));}catch(e){card.append(node('p','comparison-muted','Scan this product again to refresh its identity.'));}const remove=node('button','remove-btn','Remove saved product');remove.type='button';remove.addEventListener('click',async()=>{if(!confirm('Remove this saved product from '+(source==='extension'?'the Chrome extension':'your web collection')+'?'))return;remove.disabled=true;try{if(source==='extension'){await bridge('smartcart.saved.remove',{savedAt:p.savedAt,url:p.url,brand:p.brand,model:p.model});await syncBridge();}else{deleteLocal(localStorage,p);renderSaved();}}catch(e){card.append(node('p','comparison-bad',errorText(e)));remove.disabled=false;}});card.append(remove);root.append(card);}
}
renderSaved();window.addEventListener('storage',e=>{if(e.key==='smartcart.saved.v1')renderSaved();});
for(const [key,[label]] of Object.entries(retailers)){$('retailer-select').append(new Option(label,key));$('coverage').append(node('span','',label));}for(const [key,label] of Object.entries(categoryNames))$('category-select').append(new Option(label,key));
const form=$('compare-form');
let completedComparison=false;
async function compare(){
    const generation=++activeRequest; let product;
    const status=$('compare-status'), submit=$('compare-submit');
    try{
        product=productRequest(Object.fromEntries(new FormData(form)));
        if(!LOCAL_DEMO&&!FIREBASE_WEB_API_KEY)throw Error('This preview has no Firebase configuration. Use the deployed release.');
    }catch(e){message(status,errorText(e),true);$('compare-result').replaceChildren();submit.disabled=false;return;}
    submit.disabled=true;submit.textContent='Comparing…';
    message(status,'Searching the SmartCart catalog…');
    status.classList.add('loading');status.setAttribute('aria-busy','true');
    $('compare-result').replaceChildren();
    const started=performance.now();
    const waitHint=setTimeout(()=>{
        if(generation===activeRequest){
            status.textContent=!completedComparison&&!LOCAL_DEMO?'Still connecting. The cloud service may be starting after inactivity.':'Still comparing products. Thank you for your patience.';
            status.classList.add('loading');
        }
    },2500);
    status.scrollIntoView({behavior:'smooth',block:'nearest'});
    try{
        const data=await api.getOffers(product);
        if(generation!==activeRequest)return;
        completedComparison=true;
        const elapsed=Math.round(performance.now()-started);
        message(status,'Comparison ready · '+(elapsed<1000?elapsed+' ms':(elapsed/1000).toFixed(1)+' s')+' · browser response time');
        const card=node('article','panel');$('compare-result').append(card);
        comparisonCard(card,product,data,{onSave:async(data,sorts,open)=>{persistWeb(bookmarkFrom(product,data,sorts,open));renderSaved();}});
        status.scrollIntoView({behavior:'smooth',block:'start'});
    }catch(e){if(generation===activeRequest)message(status,errorText(e),true);}
    finally{clearTimeout(waitHint);if(generation===activeRequest){submit.disabled=false;submit.textContent='Find matches';}}
}
form.addEventListener('submit',e=>{e.preventDefault();compare();});form.addEventListener('reset',()=>{activeRequest++;$('compare-submit').disabled=false;$('compare-submit').textContent='Find matches';$('compare-result').replaceChildren();message($('compare-status'),'');});
for(const sample of SAMPLES){const b=node('button','sample');b.type='button';b.append(node('small','',categoryNames[sample.category]),node('strong','',sample.brand+' '+sample.model),node('small','',sample.name),node('span','','Compare →'));b.addEventListener('click',()=>{form.reset();form.elements.brand.value=sample.brand;form.elements.model.value=sample.model;form.elements.category.value=sample.category;compare();});$('samples').append(b);}
$('copy-address').addEventListener('click',async()=>{try{await navigator.clipboard.writeText('chrome://extensions');$('copy-address').textContent='Copied';}catch{$('copy-address').textContent='Copy address manually';}});
fetch('./release.json',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(r=>{if(r)$('release-label').textContent='Version '+r.version+' · commit '+r.commit.slice(0,8)+' · '+(r.localDemo?'Local Docker package':r.configured?'Ready to install':'Development preview only');}).catch(()=>{});
