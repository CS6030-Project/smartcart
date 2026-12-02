
export class PopupView {

    constructor() {
        this.urlElement = document.getElementById("scanned-url");
        this.brandElement = document.getElementById("scanned-brand");
        this.modelElement = document.getElementById("scanned-model");
        this.offersElement = document.getElementById("offers");

        this.scannedInfoElement = document.getElementById("scanned-info");
        this.bookmarkButton = document.getElementById("bookmarkButton");

        this.currentProduct = null;
        this.currentOffers = [];

        // Hide scanned information initially
        if (this.scannedInfoElement) {
            this.scannedInfoElement.style.display = "none";
        }

        // Hide bookmark button initially
        if (this.bookmarkButton) {
            this.bookmarkButton.style.display = "none";

            this.bookmarkButton.addEventListener("click", () => {
                this.bookmarkProduct();
            });
        }
    }


    // UPDATE SCANNED PRODUCT INFORMATION

    updateProduct(product) {

        if (!product || (!product.url && !product.brand && !product.model)) {
            return;
        }

        this.currentProduct = product;

        // Show scanned information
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

        // Show bookmark button
        if (this.bookmarkButton) {
            this.bookmarkButton.style.display = "inline-block";
            this.bookmarkButton.textContent = "☆ Bookmark";

            // Disable until bookmark status is checked
            this.bookmarkButton.disabled = true;

            this.updateBookmarkState();
        }
    }


    // UPDATE OFFERS

    updateOffers(offers) {

        this.currentOffers = offers || [];

        if (!this.offersElement) return;

        this.offersElement.replaceChildren();

        if (!offers || offers.length === 0) {
            this.offersElement.textContent = "No offers found.";
            return;
        }

        const table = document.createElement("table");
        table.id = "offers-table";

        // Create table header
        const thead = document.createElement("thead");
        const headerRow = document.createElement("tr");

        ["Retailer", "Price", "Discount", "Used"].forEach(header => {
            const th = document.createElement("th");
            th.textContent = header;
            headerRow.appendChild(th);
        });

        thead.appendChild(headerRow);
        table.appendChild(thead);

        // Create table body
        const tbody = document.createElement("tbody");

        offers.forEach(offer => {

            const row = document.createElement("tr");

            [
                offer.retailer,
                offer.price,
                offer.discount,
                offer.used
            ].forEach(value => {

                const td = document.createElement("td");
                td.textContent = value ?? "N/A";

                row.appendChild(td);
            });

            tbody.appendChild(row);
        });

        table.appendChild(tbody);
        this.offersElement.appendChild(table);
    }


    // CHECK WHETHER PRODUCT IS ALREADY BOOKMARKED

    async updateBookmarkState() {

        if (!this.currentProduct || !this.bookmarkButton) return;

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
                this.bookmarkButton.disabled = true;

            } else {

                this.bookmarkButton.textContent = "☆ Bookmark";
                this.bookmarkButton.disabled = false;

            }

        } catch (error) {

            console.error("Error checking bookmarks:", error);

            this.bookmarkButton.textContent = "☆ Bookmark";
            this.bookmarkButton.disabled = false;
        }
    }


    // CHECK PRODUCT IDENTITY

    isSameProduct(product1, product2) {

        if (product1.url && product2.url) {

            return product1.url.replace(/\/+$/, "").toLowerCase() ===
                   product2.url.replace(/\/+$/, "").toLowerCase();

        }

        const brand1 = (product1.brand || "").trim().toLowerCase();
        const model1 = (product1.model || "").trim().toLowerCase();

        const brand2 = (product2.brand || "").trim().toLowerCase();
        const model2 = (product2.model || "").trim().toLowerCase();

        return !!(brand1 || model1) &&
               brand1 === brand2 &&
               model1 === model2;
    }


    // SAVE BOOKMARK

    async bookmarkProduct() {

        if (!this.currentProduct || !this.bookmarkButton) return;

        // Prevent multiple clicks
        this.bookmarkButton.disabled = true;

        try {

            const result = await chrome.storage.local.get({
                bookmarks: []
            });

            const bookmarks = result.bookmarks;

            // Check for duplicates
            const alreadyBookmarked = bookmarks.some(saved =>
                this.isSameProduct(saved, this.currentProduct)
            );

            if (alreadyBookmarked) {

                this.bookmarkButton.textContent = "✓ Bookmarked";
                return;
            }

            // Prepare product information
            const productToSave = {
                ...this.currentProduct,
                offers: this.currentOffers,
                savedAt: new Date().toISOString()
            };

            // Add product to bookmarks
            bookmarks.push(productToSave);

            // Save to Chrome local storage
            await chrome.storage.local.set({
                bookmarks: bookmarks
            });

            // Update button
            this.bookmarkButton.textContent = "✓ Bookmarked";
            this.bookmarkButton.disabled = true;

            console.log("Product bookmarked successfully!");

        } catch (error) {

            console.error("Error bookmarking product:", error);

            this.bookmarkButton.textContent = "☆ Bookmark";
            this.bookmarkButton.disabled = false;
        }
    }


    // DISPLAY ERRORS

    showError(message) {

        console.error(message);
    }

}

