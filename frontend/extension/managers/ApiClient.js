import { makeRequest } from '../shared.js';

export class ApiClient {
    async getOffers(product, exactSort = 'RECOMMENDED', similarSort = 'RECOMMENDED', group = null, offset = 0, limit = 5) {
        const reply = await chrome.runtime.sendMessage({
            type: 'compare', body: makeRequest(product, exactSort, similarSort, group, offset, limit)
        });
        if (!reply || reply.error) throw new Error(reply?.error || 'Unable to connect to SmartCart.');
        return reply.data;
    }
}
