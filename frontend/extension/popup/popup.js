// popup.js

import { Scrapper } from "../scrappers/Scrapper.js";
import { WalmartScrapper } from "../scrappers/WalmartScrapper.js";

import { ApiClient } from "../managers/ApiClient.js";
import { PopupView } from "../managers/PopupView.js";

document.addEventListener("DOMContentLoaded", () => {

    const button = document.getElementById("myButton");
    const dashboardButton = document.getElementById("dashboardButton");

    const apiClient = new ApiClient();
    const popupView = new PopupView();

    // Available scrappers
    const scrappers = [
        new WalmartScrapper()
    ];

    // Abrir dashboard
    if (dashboardButton) {
        dashboardButton.addEventListener("click", () => {
            chrome.tabs.create({
                url: chrome.runtime.getURL("../extensionDashboard/dashboard.html")
            });
        });
    }

    if (!button) {
        console.error("Button not found.");
        return;
    }

    button.addEventListener("click", async () => {

        try {
            // Get active tab
            const [url, tabId] = await Scrapper.getUrlId();

            if (!url || tabId == null) {
                throw new Error("No valid active tab.");
            }

            // Find the appropriate scrapper
            const scrapper = scrappers.find(
                item => item.supportsUrl(url)
            );

            if (!scrapper) {
                throw new Error("Unsupported website.");
            }

            // Extract product information
            const product = await scrapper.run(url, tabId);

            // Send product information to the HTML manager
            popupView.updateProduct(product);

            // Get offers from API
            const offers = await apiClient.getOffers(
                product.brand,
                product.model
            );

            // Send offers to the HTML manager
            popupView.updateOffers(offers);

        } catch (error) {
            console.error("Controller error:", error);

            popupView.showError(error.message);
            popupView.updateOffers(null);
        }
    });
});
