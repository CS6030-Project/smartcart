import { renderComparison } from './ComparisonView.js';
import { responseOK, normalizedSorts, scanCacheKey, mergeComparisonPage, refreshComparison } from '../shared.js';

export class PopupView {

    constructor(apiClient) {
        this.apiClient = apiClient;
        this.cacheContext = null;
        this.restored = false;
        this.generation = 0;
        this.sorts = {exact: 'RECOMMENDED', similar: 'RECOMMENDED'};
        this.open = {exact: true, similar: false};
        this.busy = false;
        this.urlElement = document.getElementById("scanned-url");
        this.brandElement = document.getElementById("scanned-brand");
        this.modelElement = document.getElementById("scanned-model");
        this.offersElement = document.getElementById("offers");

        this.scannedInfoElement = document.getElementById("scanned-info");
        this.bookmarkButton = document.getElementById("bookmarkButton");

        this.currentProduct = null;
        this.currentOffers = null;

        if (this.scannedInfoElement) {
            this.scannedInfoElement.style.display = "none";
        }

        if (this.bookmarkButton) {
            this.bookmarkButton.style.display = "none";

            this.bookmarkButton.addEventListener("click", () => {
                this.bookmarkProduct();
            });
        }
    }


    updateProduct(product) {

        if (!product || (!product.url && !product.brand && !product.model)) {
            return;
        }

        this.currentProduct = product;

        if (this.scannedInfoElement) {
            this.scannedInfoElement.style.display = "block";
        }

        if (this.urlElement) {
            this.urlElement.textContent = product.url || "N/A";
        }

        if (this.brandElement) {
            this.brandElement.textContent = product.brand || "N/A";
        }

        if (this.modelElement) {
            this.modelElement.textContent = product.model || "N/A";
        }

        if (this.bookmarkButton) {
            this.bookmarkButton.style.display = "inline-block";
            this.bookmarkButton.textContent = "☆ Bookmark";
            this.bookmarkButton.disabled = true;

            // Enable bookmarking only after a comparison succeeds.
        }
    }


    reset() {
        this.generation++;
        this.cacheContext = null;
        this.restored = false;
        this.currentProduct = this.currentOffers = null;
        this.sorts = {exact:'RECOMMENDED', similar:'RECOMMENDED'};
        this.open = {exact:true, similar:false};
        this.busy = false;
        this.scannedInfoElement.style.display = 'none';
        this.bookmarkButton.style.display = 'none';
        this.bookmarkButton.classList.remove('saved');
        this.showEmptyOffers('Scan a product to discover available offers.');
        this.showStatus('');
    }

    updateOffers(data) {
        if (!responseOK(data)) throw new Error('Unexpected comparison response.');
        this.currentOffers = data;
        this.render();
        this.updateBookmarkState();
    }

    async remember() {
        if (!this.cacheContext || !responseOK(this.currentOffers) || !this.currentProduct) return;
        const {tabId,url,scannedAt}=this.cacheContext;
        try {
            await chrome.storage.session.set({[scanCacheKey(tabId)]:{url,scannedAt,product:this.currentProduct,data:this.currentOffers,sorts:this.sorts,open:this.open}});
        } catch (error) {
            // Storage limits must never block the live comparison.
            console.warn('SmartCart could not cache scan results:',error.message);
        }
    }

    restore(cache,tabId) {
        this.cacheContext={tabId,url:cache.url,scannedAt:cache.scannedAt};
        this.sorts=normalizedSorts(cache.sorts);
        this.open={exact:cache.open?.exact!==false,similar:cache.open?.similar===true};
        this.restored=true;
        this.updateProduct(cache.product);
        this.updateOffers(cache.data);
        const timestamp=new Date(cache.scannedAt);
        this.showStatus('Previous comparison restored'+(Number.isFinite(timestamp.getTime())?' · '+timestamp.toLocaleTimeString([], {hour:'numeric',minute:'2-digit'}):'')+'. Click Scan to refresh.');
    }

    render() {
        renderComparison(this.offersElement, this.currentOffers, {
            open:this.open, sorts:this.sorts, busy:this.busy, snapshot:this.restored,
            onOpen:()=>{if (!this.busy) this.remember();},
            onPage:(group,replace,sort)=>this.loadPage(group,replace,sort)
        });
    }

    async loadPage(group, replace, sort) {
        if (this.busy || !this.currentOffers || !this.currentProduct) return;
        const generation = this.generation;
        const key = group === 'exact' ? 'exactMatches' : 'similarProducts';
        const offset = replace ? 0 : this.currentOffers[key].nextOffset;
        if (offset == null) return;
        const oldSort = this.sorts[group];
        if (sort) this.sorts[group] = sort;
        this.busy = true; this.render(); this.showStatus('');
        try {
            if (this.restored) {
                // A saved page price is not a current observation. Requery using catalog identity.
                const {price,currency,availability,...request}=this.currentProduct;
                const counts={exact:this.currentOffers.exactMatches.items.length,similar:this.currentOffers.similarProducts.items.length};
                counts[group]=replace?3:counts[group]+5;
                const data=await refreshComparison(this.apiClient,request,this.sorts,counts);
                if (generation!==this.generation) return;
                mergeComparisonPage(this.currentOffers,data,group,true); // validate identity before replacing both groups
                this.currentProduct=request;
                this.currentOffers=data;
                this.restored=false;
                this.cacheContext.scannedAt=new Date().toISOString();
                this.showStatus('Comparison updated from catalog. Scan to update the page price.');
            } else {
                const data=await this.apiClient.getOffers(this.currentProduct,this.sorts.exact,this.sorts.similar,group,offset,replace?3:5);
                if (generation!==this.generation) return;
                this.currentOffers=mergeComparisonPage(this.currentOffers,data,group,replace);
            }
            await this.remember();
        } catch (error) {
            if (generation === this.generation) {this.sorts[group] = oldSort; this.showError(error.message);}
        } finally {
            if (generation === this.generation) {this.busy = false; this.render();}
        }
    }

    async bookmarkProduct() {

        if (!this.currentProduct || !this.currentOffers || !this.bookmarkButton || this.busy) return;

        this.bookmarkButton.disabled = true;

        try {

            const result = await chrome.storage.local.get({
                bookmarks: []
            });

            const bookmarks = result.bookmarks;

            const alreadyBookmarked = bookmarks.some(saved =>
                this.isSameProduct(saved, this.currentProduct)
            );

            if (alreadyBookmarked) {

                this.bookmarkButton.textContent = "✓ Bookmarked";
                this.bookmarkButton.classList.add("saved");
                return;
            }

            const productToSave = {
                ...this.currentProduct,
                comparisonData: this.currentOffers,
                comparisonSorts: {...this.sorts},
                comparisonOpen: {...this.open},
                comparisonAt: this.cacheContext?.scannedAt || new Date().toISOString(),
                savedAt: new Date().toISOString()
            };

            bookmarks.push(productToSave);

            await chrome.storage.local.set({
                bookmarks: bookmarks
            });

            this.bookmarkButton.textContent = "✓ Bookmarked";
            this.bookmarkButton.disabled = true;

            this.bookmarkButton.classList.add("saved");

        } catch (error) {

            console.error("Error bookmarking product:", error);

            this.bookmarkButton.textContent = "☆ Bookmark";
            this.bookmarkButton.disabled = false;
        }
    }


    showStatus(message, error = false) {
        const status = document.getElementById('scan-status');
        status.hidden = !message;
        status.textContent = message;
        status.classList.toggle('error', error);
    }

    showError(message) { this.showStatus(message, true); }

    async updateBookmarkState() {

        if (!this.bookmarkButton || !this.currentProduct || !this.currentOffers) return;
        const product = this.currentProduct;

        try {

            const result = await chrome.storage.local.get({
                bookmarks: []
            });

            if (this.currentProduct !== product) return;
            const isBookmarked = result.bookmarks.some(saved =>
                this.isSameProduct(saved, product)
            );

            this.bookmarkButton.classList.toggle("saved", isBookmarked);
            this.bookmarkButton.textContent =
                isBookmarked ? "✓ Bookmarked" : "☆ Bookmark";
            this.bookmarkButton.disabled = isBookmarked;

        } catch (error) {

            console.error("Error checking bookmark state:", error);
            this.bookmarkButton.disabled = false;
        }
    }

    showEmptyOffers(message = "No matching products found.") {

        if (!this.offersElement) return;

        this.offersElement.replaceChildren();

        const wrapper = document.createElement("div");
        wrapper.className = "empty-offers";

        const text = document.createElement("p");
        text.textContent = message;

        wrapper.appendChild(text);
        this.offersElement.appendChild(wrapper);
    }


    // HELPERS

    isSameProduct(a, b) {

        if (!a || !b) return false;

        if (a.url && b.url) return a.url === b.url;

        return a.brand === b.brand && a.model === b.model;
    }
}
