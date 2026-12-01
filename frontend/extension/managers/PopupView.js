// managers/PopupView.js

export class PopupView {

    constructor() {
        this.urlElement = document.getElementById("scanned-url");
        this.brandElement = document.getElementById("scanned-brand");
        this.modelElement = document.getElementById("scanned-model");
        this.offersElement = document.getElementById("offers");
    }

    updateProduct(product) {
        if (this.urlElement) {
            this.urlElement.textContent =
                product.url || "No valid active tab";
        }

        if (this.brandElement) {
            this.brandElement.textContent =
                product.brand || "No product found";
        }

        if (this.modelElement) {
            this.modelElement.textContent =
                product.model || "No model found";
        }
    }

    updateOffers(offers) {
        if (!this.offersElement) return;

        this.offersElement.replaceChildren();

        if (!offers || offers.length === 0) {
            this.offersElement.textContent = "No offers found.";
            return;
        }

        offers.forEach(offer => {
            const element = document.createElement("p");

            element.textContent =
                `${offer.retailer}: ${offer.price} ` +
                `(discount: ${offer.discount}, used: ${offer.used})`;

            this.offersElement.appendChild(element);
        });
    }

    showError(message) {
        if (this.brandElement) {
            this.brandElement.textContent = message;
        }

        if (this.modelElement) {
            this.modelElement.textContent = message;
        }
    }
}
