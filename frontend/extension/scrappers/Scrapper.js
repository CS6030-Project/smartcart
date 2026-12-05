// scrappers/Scrapper.js

export class Scrapper {

    constructor() {
        this.tabUrl = null;
        this.tabId = null;
    }

    supportsUrl(url) {
        throw new Error("supportsUrl() must be implemented.");
    }

    async extractProduct(tabId) {
        throw new Error("extractProduct() must be implemented.");
    }

    static async getUrlId() {
        const tabs = await chrome.tabs.query({
            active: true,
            currentWindow: true
        });

        if (tabs?.length > 0 && tabs[0].id != null) {
            return [tabs[0].url, tabs[0].id];
        }

        return [null, null];
    }

    async run(url, tabId) {

        if (!url || tabId == null) {
            throw new Error("No valid active tab.");
        }

        if (!this.supportsUrl(url)) {
            throw new Error("Unsupported website.");
        }

        this.tabUrl = url;
        this.tabId = tabId;

        const product = await this.extractProduct(tabId);

        return {
            url: this.tabUrl,
            brand: product.brand,
            model: product.model
        };
    }
}
