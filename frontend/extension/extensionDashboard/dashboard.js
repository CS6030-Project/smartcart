import { renderComparison, action, node, link } from '../managers/ComparisonView.js';
import { ApiClient } from '../managers/ApiClient.js';
import { responseOK, safeLink, normalizedSorts, mergeComparisonPage, refreshComparison } from '../shared.js';

const apiClient = new ApiClient();

const container = document.getElementById("bookmarks-container");
const productCount = document.getElementById("product-count");


// LOAD BOOKMARKS

async function loadBookmarks() {

    try {

        const result = await chrome.storage.local.get({
            bookmarks: []
        });

        renderBookmarks(result.bookmarks);

    } catch (error) {

        console.error("Error loading bookmarks:", error);
        container.textContent = "Unable to load bookmarks.";

    }
}


// RENDER BOOKMARKS

function renderBookmarks(bookmarks) {

    container.replaceChildren();

    productCount.textContent =
        `${bookmarks.length} saved product${bookmarks.length !== 1 ? "s" : ""}`;

    if (bookmarks.length === 0) {

        const empty = document.createElement("div");
        empty.className = "empty-state";

        const icon = document.createElement("span");
        icon.textContent = "☆";

        const title = document.createElement("h3");
        title.textContent = "No bookmarks yet";

        const description = document.createElement("p");
        description.textContent =
            "Scan a product and bookmark it to see it here.";

        empty.append(icon, title, description);
        container.appendChild(empty);

        return;
    }

    bookmarks.forEach((product, index) => {

        const card = document.createElement("article");
        card.className = "product-card";

        const title = document.createElement("h3");

        title.textContent =
            `${product.brand || "Unknown brand"} ${product.model || ""}`;

        const info = document.createElement("div");
        info.className = "product-info";

        const brand = document.createElement("p");
        brand.innerHTML = "<strong>Brand:</strong> ";
        brand.append(document.createTextNode(product.brand || "N/A"));

        const model = document.createElement("p");
        model.innerHTML = "<strong>Model:</strong> ";
        model.append(document.createTextNode(product.model || "N/A"));

        const savedDate = document.createElement("p");
        savedDate.innerHTML = "<strong>Saved:</strong> ";

        savedDate.append(
            document.createTextNode(
                product.savedAt
                    ? new Date(product.savedAt).toLocaleDateString()
                    : "Unknown"
            )
        );

        info.append(brand, model, savedDate);
        card.append(title, info);

        if (safeLink(product.url)) card.append(link(product.url, 'Visit scanned product ↗'));
        const comparison = document.createElement('div');
        const timestamp = node('p','comparison-muted');
        const status = node('p','comparison-muted');
        status.setAttribute('role','status');
        status.hidden=true;
        let data=product.comparisonData;
        let sorts=normalizedSorts(product.comparisonSorts);
        const open={exact:product.comparisonOpen?.exact!==false,similar:product.comparisonOpen?.similar===true};
        let live=false, busy=false;
        const updated=product.comparisonAt || product.savedAt;
        timestamp.textContent='Saved comparison · '+(updated?new Date(updated).toLocaleString():'date unknown');
        card.append(timestamp,comparison,status);

        function message(text,error=false) {
            status.hidden=!text; status.textContent=text;
            status.className=error?'comparison-bad':'comparison-muted';
        }
        function draw() {
            if (responseOK(data)) renderComparison(comparison,data,{snapshot:!live,sorts,open,busy,onPage:loadPage});
            else {comparison.replaceChildren(node('p','comparison-muted','Refresh to get the latest comparison for this saved product.'));}
            refresh.disabled=busy;
        }
        async function loadPage(group,replace,sort) {
            if (busy || !responseOK(data)) return;
            const key=group==='exact'?'exactMatches':'similarProducts';
            const offset=replace?0:data[key].nextOffset;
            if (offset==null) return;
            const nextSorts={...sorts}; if (sort) nextSorts[group]=sort;
            busy=true; message('Updating comparison…'); draw();
            try {
                const request=savedRequest(product);
                if (!live) {
                    // Start from a fresh result set before sorting/paging saved observations.
                    const counts={exact:data.exactMatches.items.length,similar:data.similarProducts.items.length};
                    counts[group]=replace?3:counts[group]+5;
                    data=await refreshComparison(apiClient,request,nextSorts,counts);
                } else {
                    const next=await apiClient.getOffers(request,nextSorts.exact,nextSorts.similar,group,offset,replace?3:5);
                    data=mergeComparisonPage(data,next,group,replace);
                }
                sorts=nextSorts; live=true;
                timestamp.textContent='Comparison updated · '+new Date().toLocaleString();
                message('');
            } catch (error) {message(error.message || 'Unable to update comparison.',true);}
            finally {busy=false;draw();}
        }
        const refresh = action('Refresh comparison', async () => {
            if (busy) return;
            busy=true; refresh.textContent='Refreshing…'; message(''); draw();
            try {
                const next=await apiClient.getOffers(savedRequest(product),sorts.exact,sorts.similar);
                if (!responseOK(next)) throw new Error('Unexpected comparison response.');
                const {bookmarks=[]}=await chrome.storage.local.get('bookmarks');
                const saved=bookmarks.find(b=>sameBookmark(b,product));
                if (!saved) return;
                saved.comparisonData=next;
                saved.comparisonAt=new Date().toISOString();
                saved.comparisonSorts={...sorts};
                saved.comparisonOpen={...open};
                await chrome.storage.local.set({bookmarks});
                renderBookmarks(bookmarks);
            } catch (error) {message(error.message || 'Unable to refresh comparison.',true);}
            finally {busy=false;refresh.textContent='Refresh comparison';draw();}
        });
        card.append(refresh);
        draw();

        // REMOVE BUTTON

        const removeButton = document.createElement("button");

        removeButton.className = "remove-btn";
        removeButton.textContent = "Remove bookmark";

        removeButton.addEventListener("click", () => {
            removeBookmark(product);
        });

        card.appendChild(removeButton);

        container.appendChild(card);
    });
}


function sameBookmark(a,b) {
    return a.savedAt === b.savedAt && (a.url && b.url ? a.url === b.url : a.brand === b.brand && a.model === b.model);
}

function savedRequest(product) {
    // Never resubmit an old page-reported price as a current price.
    const source = product.comparisonData?.product || {};
    const request = {};
    const url = safeLink(product.url || source.url);
    if (url) request.url = url;
    const brand = source.brand || product.brand, model = source.model || product.model;
    if (brand && model) {request.brand=brand;request.model=model;}
    if (product.gtin) request.gtin=product.gtin;
    if (!request.url && !request.model && !request.gtin) throw new Error('Reopen the retailer page and scan this product again.');
    return request;
}

// REMOVE BOOKMARK

async function removeBookmark(product) {

    try {

        const result = await chrome.storage.local.get({
            bookmarks: []
        });

        const bookmarks = result.bookmarks;

        const index = bookmarks.findIndex(b=>sameBookmark(b,product));
        if (index < 0) return;
        bookmarks.splice(index, 1);

        await chrome.storage.local.set({
            bookmarks: bookmarks
        });

        renderBookmarks(bookmarks);

    } catch (error) {

        console.error("Error removing bookmark:", error);
    }
}


// INITIALIZE

loadBookmarks();


// UPDATE WHEN STORAGE CHANGES

chrome.storage.onChanged.addListener((changes, areaName) => {

    if (areaName === "local" && changes.bookmarks) {

        renderBookmarks(changes.bookmarks.newValue || []);
    }

});

