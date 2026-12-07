import { Scrapper } from './Scrapper.js';
import { extractProduct } from './ProductExtraction.js';
import { retailerFor } from '../shared.js';

export class StructuredScrapper extends Scrapper {
    supportsUrl(url) { return Boolean(retailerFor(url)); }

    async run(url, tabId) {
        const retailer = retailerFor(url);
        if (!retailer || tabId == null) throw new Error('Open a supported retailer product page.');
        const [injection] = await chrome.scripting.executeScript({
            target: { tabId }, func: extractProduct, args: [retailer]
        });
        const product = injection?.result;
        if (!product || product.error) throw new Error(product?.error || 'Unable to read this product page.');
        if (retailerFor(product.url) !== retailer) throw new Error('The active page changed. Please scan again.');
        return product;
    }
}
