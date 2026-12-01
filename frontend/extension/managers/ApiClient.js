// managers/ApiClient.js

export class ApiClient {

    constructor(baseUrl = "http://127.0.0.1:5000") {
        this.baseUrl = baseUrl;
    }

    async getOffers(brand, model) {
        if (!brand || !model) {
            console.error("Missing brand or model.");
            return null;
        }

        try {
            const safeBrand = encodeURIComponent(
                brand.trim().toLowerCase()
            );

            const safeModel = encodeURIComponent(
                model.trim().toUpperCase()
            );

            const url =
                `${this.baseUrl}/${safeBrand}/${safeModel}`;

            const response = await fetch(url, {
                method: "GET",
                headers: {
                    "Accept": "application/json"
                }
            });

            if (!response.ok) {
                throw new Error(
                    `API returned status ${response.status}`
                );
            }

            return await response.json();

        } catch (error) {
            console.error("API communication error:", error);
            return null;
        }
    }
}
