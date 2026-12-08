import { money, retailerName, safeLink, featureRows, availabilityLabel, priceDifference, responseOK, formatValue, fieldLabel } from '../shared.js';

export function node(tag, className, text) {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = text;
    return n;
}
export function action(text, callback) {
    const b = node('button', 'comparison-button', text);
    b.type = 'button';
    b.addEventListener('click', callback);
    return b;
}
export function link(url, text) {
    const safe = safeLink(url);
    if (!safe) return node('small', 'comparison-muted', 'Retailer link unavailable');
    const a = node('a', 'product-url', text);
    a.href = safe; a.target = '_blank'; a.rel = 'noopener noreferrer';
    // Native Chrome popups cannot stay open after focus changes. Keep the retailer tab
    // in the background on ordinary clicks; Ctrl/Cmd/middle click retain browser behavior.
    if (typeof location !== 'undefined' && location.pathname.endsWith('/popup/popup.html')) {
        a.title = 'Open retailer in a new background tab';
        a.addEventListener('click', event => {
            if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            chrome.tabs.create({url:safe,active:false}).catch(() => {
                window.open(safe,'_blank','noopener,noreferrer');
            });
        });
    }
    return a;
}
function observed(value) {
    const d = new Date(value || '');
    return Number.isFinite(d.getTime()) ? d.toLocaleString('en-US', {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}) : '';
}
function priceText(p, snapshot) {
    if (!Number.isFinite(p.price)) return 'Price not confirmed';
    if (snapshot) return 'Saved comparison price · verify on retailer site';
    if (p.priceOrigin === 'PAGE_REPORTED') return 'Price from scanned page';
    return (p.priceFresh ? 'Observed' : 'Last observed price') + (observed(p.observedAt) ? ' · ' + observed(p.observedAt) : '') + (p.priceFresh ? '' : ' · verify current price');
}
// A brand/model search identifies a product, not a specific retailer offer.
export function productSummaryLines(p,snapshot=false,status='RESOLVED') {
    const hasPrice=Number.isFinite(p.price);
    if(!p.retailer&&!hasPrice) return [status==='RESOLVED'?'Catalog identity · retailer prices are shown below':'Product identity'];
    if(!hasPrice) return [retailerName(p.retailer)+' · source price unavailable; see retailer offers below'];
    return [(p.retailer?retailerName(p.retailer)+' · ':'Reference price · ')+money(p.price),priceText(p,snapshot)];
}
function offerCard(offer, snapshot, title) {
    const card = node('div', 'comparison-offer');
    if (title) card.append(node('strong','comparison-title', title));
    const top = node('div', 'comparison-row');
    const store = node('div', 'comparison-store');
    store.append(node('strong','',retailerName(offer.retailer)));
    if (offer.seller) store.append(node('small','comparison-muted',offer.seller));
    const price = node('div','comparison-price',money(offer.price));
    top.append(store,price); card.append(top);
    const stock = availabilityLabel(offer.availability);
    const meta = node('div','comparison-row');
    meta.append(node('small',snapshot?'comparison-muted':stock==='In stock'?'comparison-good':stock==='Out of stock'?'comparison-bad':'comparison-muted', snapshot?'Saved availability: '+stock:stock));
    const diff = priceDifference(offer);
    if (diff) meta.append(node('small',snapshot?'comparison-muted':offer.priceDifference<0?'comparison-good':'comparison-muted',snapshot?'Saved difference: '+diff:diff));
    card.append(meta);
    if (offer.condition && offer.condition!=='unknown') card.append(node('small','comparison-muted','Condition: '+offer.condition));
    card.append(node('small','comparison-muted',priceText(offer,snapshot)),link(offer.url,'View product ↗'));
    return card;
}
const stateText = {same:'✓',different:'↔',close:'≈',added:'+',missing:'×',unknown:'?'};
function featureTable(rows) {
    const details = node('details','feature-details');
    details.append(node('summary','','Compare all features'));
    const table = node('table','feature-table'), header = node('tr');
    ['Feature','Your product','Alternative'].forEach(t=>header.append(node('th','',t)));
    const head = node('thead'); head.append(header); table.append(head);
    const body = node('tbody');
    for (const f of rows) {
        const tr = node('tr');
        tr.append(node('td','',f.label),node('td','',f.source),node('td','feature-'+f.state,stateText[f.state]+' '+f.alternative));
        body.append(tr);
    }
    table.append(body); details.append(table); return details;
}
function alternativeCard(item, source, snapshot) {
    const card = item.offer ? offerCard(item.offer,snapshot,item.title || [item.brand,item.model].filter(Boolean).join(' ')) : node('div','comparison-offer',item.title || item.model);
    const features = featureRows(source.specifications || {},item.specifications || {},item.changes || {});
    const same = features.filter(f=>f.state==='same');
    const changed = features.filter(f=>!['same','unknown'].includes(f.state));
    const unknown = features.filter(f=>f.state==='unknown');
    const highlights = node('div','comparison-highlights');
    if (same.length) highlights.append(node('p','comparison-good','✓ Same: '+same.slice(0,3).map(f=>f.label.toLowerCase()).join(', ')+(same.length>3?' + '+(same.length-3)+' more':'')));
    for (const f of changed.slice(0,3)) {
        const value = f.state==='missing'?'Not included':f.state==='added'?'Included':f.source+' → '+f.alternative;
        highlights.append(node('p','feature-'+f.state,stateText[f.state]+' '+f.label+': '+value));
    }
    if (unknown.length) highlights.append(node('p','comparison-muted','? Not confirmed: '+unknown.slice(0,2).map(f=>f.label.toLowerCase()).join(', ')+(unknown.length>2?' + '+(unknown.length-2)+' more':'')));
    if (features.length) card.append(highlights,featureTable(features));
    if (item.warnings?.length) card.append(node('small','comparison-muted','Check product details and installation requirements before buying.'));
    return card;
}
const statuses = {UNLISTED:'This model is not in our catalog. Alternatives use available product details.',NOT_FOUND:'No catalog match found. Check the model or try another product.',AMBIGUOUS_IDENTITY:'Multiple possible models found. Check the manufacturer model.',CONFLICTING_IDENTITY:'The product identifiers disagree. Check the model and try again.'};

// Shared by the existing popup and saved-product dashboard.
export function renderComparison(target, data, options = {}) {
    target.replaceChildren();
    if (!responseOK(data)) {
        target.append(node('p','comparison-muted','No current comparison. Scan or refresh to get results.'));
        return;
    }
    const {snapshot=false, onPage, onOpen, sorts={}, open={exact:true,similar:false}, busy=false} = options;
    const p = data.product;
    const summary = node('div','offers-summary');
    summary.append(node('h3','',p.title || [p.brand,p.model].filter(Boolean).join(' ') || 'Current product'));
    for (const line of productSummaryLines(p,snapshot,data.status)) summary.append(node('p','comparison-muted',line));
    if (statuses[data.status]) summary.append(node('p','comparison-muted',statuses[data.status]));
    if (data.warnings?.length) summary.append(node('p','comparison-muted','Some details or prices could not be confirmed.'));
    if (Object.keys(p.specifications || {}).length) {
        const d = node('details','feature-details'); d.append(node('summary','','Product specifications'));
        for (const [k,v] of Object.entries(p.specifications)) d.append(node('p','comparison-muted',fieldLabel(k)+': '+formatValue(k,v)));
        summary.append(d);
    }
    target.append(summary);
    for (const [group, key, label] of [['exact','exactMatches','Exact matches'],['similar','similarProducts','Similar products']]) {
        const page = data[key], section = node('details','comparison-section');
        section.open = Boolean(open[group]);
        section.addEventListener('toggle',()=>{if (!section.isConnected || open[group]===section.open) return; open[group]=section.open; onOpen?.();});
        section.append(node('summary','',label+' ('+page.total+')'));
        if (onPage) {
            const select = node('select','comparison-sort'); select.setAttribute('aria-label','Sort '+label); select.disabled=busy;
            for (const [v,t] of [['RECOMMENDED','Recommended'],['PRICE','Lowest price']]) {
                const o=node('option','',t); o.value=v; o.selected=(sorts[group]||'RECOMMENDED')===v; select.append(o);
            }
            select.addEventListener('change',()=>onPage(group, true, select.value)); section.append(select);
        }
        if (!page.items.length) section.append(node('p','comparison-muted',group==='exact'?'No other offers for this exact model.':'No comparable alternatives found.'));
        for (const item of page.items) section.append(group==='exact'?offerCard(item,snapshot):alternativeCard(item,p,snapshot));
        if (onPage && page.nextOffset!=null) {
            const more=action(busy?'Loading…':'Show more',()=>onPage(group,false)); more.disabled=busy; section.append(more);
        }
        section.append(node('small','comparison-muted',page.items.length+' of '+page.total+' shown'));
        target.append(section);
    }
    target.append(node('p','comparison-muted','Prices and availability may change. Verify on retailer websites.'));
}
