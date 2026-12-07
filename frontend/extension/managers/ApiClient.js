
// managers/ApiClient.js

export class ApiClient {

    constructor(
        baseUrl = "https://smartcart-api-507566008088.us-central1.run.app/api/v1"
    ) {
        this.baseUrl = baseUrl;
    }

    async getOffers(brand, model) {

        if (!brand || !model) {
            console.error("Missing brand or model.");
            return null;
        }

        try {

            const url = `${this.baseUrl}/compare`;

            const response = await fetch(url, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Accept": "application/json"
                },
                body: JSON.stringify({
                    product: {
                        brand: brand,
                        model: model
                    }
                })
            });

            if (!response.ok) {
                throw new Error(
                    `API returned status ${response.status}`
                );
            }

            const data = await response.json();

            // New API response:
            // {
            //   sourceModel: "...",
            //   comparisons: [...]
            // }

            if (!data || !Array.isArray(data.comparisons)) {
                console.error("Invalid API response:", data);
                return null;
            }

            return data;

        } catch (error) {

            console.error("API communication error:", error);
            return null;
        }
    }
}

