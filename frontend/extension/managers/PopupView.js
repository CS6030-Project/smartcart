export class PopupView {

    constructor() {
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

            this.updateBookmarkState();
        }
    }


    updateOffers(data) {

        this.currentOffers = data &&
            Array.isArray(data.comparisons)
            ? data
            : null;

        if (!this.offersElement) return;

        this.offersElement.replaceChildren();

        if (!this.currentOffers ||
            this.currentOffers.comparisons.length === 0) {

            this.showEmptyOffers();
            return;
        }

        const comparisons = this.currentOffers.comparisons;

        const summary = document.createElement("div");
        summary.className = "offers-summary";

        const title = document.createElement("h3");
        title.textContent = "Available comparisons";

        const source = document.createElement("p");
        source.textContent =
            `Source model: ${this.currentOffers.sourceModel || "N/A"}`;

        summary.append(title, source);
        this.offersElement.appendChild(summary);

        // EXACT MATCHES

        const exactMatches = comparisons.filter(
            offer => offer.classification === "EXACT"
        );

        const otherMatches = comparisons.filter(
            offer => offer.classification !== "EXACT"
        );

        if (exactMatches.length > 0) {

            const exactSection = this.createSection(
                `Exact matches (${exactMatches.length})`,
                true
            );

            this.renderOffers(exactMatches, exactSection.content, true);

            this.offersElement.appendChild(exactSection.element);
        }

        // OTHER CLASSIFICATIONS

        if (otherMatches.length > 0) {

            const groups = {};

            otherMatches.forEach(offer => {

                const classification =
                    offer.classification || "UNKNOWN";

                if (!groups[classification]) {
                    groups[classification] = [];
                }

                groups[classification].push(offer);
            });

            Object.entries(groups).forEach(([classification, offers]) => {

                const section = this.createSection(
                    `${this.formatClassification(classification)} (${offers.length})`,
                    false
                );

                this.renderOffers(offers, section.content, false);

                this.offersElement.appendChild(section.element);
            });
        }
    }


    createSection(title, open) {

        const details = document.createElement("details");
        details.open = open;

        details.style.marginBottom = "12px";
        details.style.padding = "12px";
        details.style.borderRadius = "12px";
        details.style.background = "rgba(255,255,255,0.045)";
        details.style.border = "1px solid rgba(255,255,255,0.09)";

        const summary = document.createElement("summary");
        summary.textContent = title;
        summary.style.cursor = "pointer";
        summary.style.fontWeight = "700";
        summary.style.fontSize = "13px";
        summary.style.color = "#c9baff";
        summary.style.marginBottom = "10px";

        const content = document.createElement("div");

        details.append(summary, content);

        return {
            element: details,
            content: content
        };
    }

    renderOffers(offers, container, limitExact) {

        const initialLimit = 5;

        const visibleOffers = limitExact
            ? offers.slice(0, initialLimit)
            : offers;

        const hiddenOffers = limitExact
            ? offers.slice(initialLimit)
            : [];

        const renderList = (list, target) => {

            list.forEach(offer => {

                const card = document.createElement("div");

                card.style.padding = "12px";
                card.style.marginBottom = "9px";
                card.style.borderRadius = "10px";
                card.style.background = "rgba(255,255,255,0.055)";
                card.style.border = "1px solid rgba(255,255,255,0.07)";

                const retailer = document.createElement("strong");
                retailer.textContent = this.formatRetailer(offer.retailer);
                retailer.style.display = "block";
                retailer.style.color = "#e5deff";
                retailer.style.fontSize = "12px";

                const model = document.createElement("p");
                model.textContent = offer.candidateModel || "N/A";
                model.style.color = "#aaa5c7";
                model.style.fontSize = "11px";
                model.style.marginTop = "5px";

                const price = document.createElement("strong");
                price.textContent = this.formatPrice(
                    offer.price,
                    offer.currency
                );
                price.style.display = "block";
                price.style.color = "#8cf5d0";
                price.style.marginTop = "7px";
                price.style.fontSize = "13px";

                card.append(retailer, model, price);

                if (offer.url) {

                    const link = document.createElement("a");

                    link.href = offer.url;
                    link.target = "_blank";
                    link.rel = "noopener noreferrer";
                    link.textContent = "View product ↗";

                    link.style.display = "inline-block";
                    link.style.marginTop = "8px";
                    link.style.color = "#a995ff";
                    link.style.fontSize = "11px";
                    link.style.textDecoration = "none";

                    card.appendChild(link);
                }

                if (
                    (offer.reasons && offer.reasons.length > 0) ||
                    (offer.evidence && Object.keys(offer.evidence).length > 0)
                ) {

                    const extra = document.createElement("details");
                    extra.style.marginTop = "9px";

                    const extraSummary = document.createElement("summary");
                    extraSummary.textContent = "View details";
                    extraSummary.style.cursor = "pointer";
                    extraSummary.style.color = "#b6a3ff";
                    extraSummary.style.fontSize = "11px";

                    extra.appendChild(extraSummary);

                    if (offer.reasons && offer.reasons.length > 0) {

                        const reasonsTitle = document.createElement("p");
                        reasonsTitle.textContent = "Reasons";
                        reasonsTitle.style.fontWeight = "700";
                        reasonsTitle.style.marginTop = "8px";
                        reasonsTitle.style.fontSize = "11px";

                        const reasonsList = document.createElement("ul");

                        offer.reasons.forEach(reason => {

                            const item = document.createElement("li");
                            item.textContent = reason;
                            item.style.marginLeft = "15px";
                            item.style.fontSize = "11px";
                            item.style.color = "#aaa5c7";

                            reasonsList.appendChild(item);
                        });

                        extra.append(reasonsTitle, reasonsList);
                    }

                    if (offer.evidence && Object.keys(offer.evidence).length > 0) {

                        const evidenceTitle = document.createElement("p");
                        evidenceTitle.textContent = "Evidence";
                        evidenceTitle.style.fontWeight = "700";
                        evidenceTitle.style.marginTop = "8px";
                        evidenceTitle.style.fontSize = "11px";

                        const evidenceText = document.createElement("pre");
                        evidenceText.textContent =
                            JSON.stringify(offer.evidence, null, 2);

                        evidenceText.style.whiteSpace = "pre-wrap";
                        evidenceText.style.overflowWrap = "anywhere";
                        evidenceText.style.fontSize = "10px";
                        evidenceText.style.color = "#aaa5c7";

                        extra.append(evidenceTitle, evidenceText);
                    }

                    card.appendChild(extra);
                }

                target.appendChild(card);
            });
        };

        renderList(visibleOffers, container);

        if (hiddenOffers.length > 0) {

            const hiddenContainer = document.createElement("div");
            hiddenContainer.style.display = "none";

            renderList(hiddenOffers, hiddenContainer);

            const button = document.createElement("button");

            let expanded = false;

            button.textContent = `View ${hiddenOffers.length} more`;

            button.style.width = "100%";
            button.style.padding = "10px";
            button.style.marginTop = "4px";
            button.style.borderRadius = "9px";
            button.style.border = "1px solid rgba(174,156,255,0.3)";
            button.style.background = "rgba(128,97,237,0.15)";
            button.style.color = "#c9baff";
            button.style.fontWeight = "700";
            button.style.cursor = "pointer";

            button.addEventListener("click", () => {

                expanded = !expanded;

                hiddenContainer.style.display =
                    expanded ? "block" : "none";

                button.textContent = expanded
                    ? "View less"
                    : `View ${hiddenOffers.length} more`;
            });

            container.append(hiddenContainer, button);
        }
    }

    async bookmarkProduct() {

        if (!this.currentProduct || !this.bookmarkButton) return;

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
                return;
            }

            const productToSave = {
                ...this.currentProduct,
                comparisonData: this.currentOffers,
                savedAt: new Date().toISOString()
            };

            bookmarks.push(productToSave);

            await chrome.storage.local.set({
                bookmarks: bookmarks
            });

            this.bookmarkButton.textContent = "✓ Bookmarked";
            this.bookmarkButton.disabled = true;

            console.log("Product bookmarked successfully!");

        } catch (error) {

            console.error("Error bookmarking product:", error);

            this.bookmarkButton.textContent = "☆ Bookmark";
            this.bookmarkButton.disabled = false;
        }
    }


    showError(message) {

        console.error(message);
    }
    
    async updateBookmarkState() {

        if (!this.bookmarkButton || !this.currentProduct) return;

        try {

            const result = await chrome.storage.local.get({
                bookmarks: []
            });

            const isBookmarked = result.bookmarks.some(saved =>
                this.isSameProduct(saved, this.currentProduct)
            );

            this.bookmarkButton.classList.toggle("bookmarked", isBookmarked);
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

    formatRetailer(retailer) {

        if (!retailer) return "Unknown retailer";

        return retailer.charAt(0).toUpperCase() + retailer.slice(1);
    }

    formatClassification(classification) {

        const labels = {
            EXACT: "Exact matches",
            INSUFFICIENT_EVIDENCE: "Insufficient evidence",
            SIMILAR: "Similar matches",
            DIFFERENT: "Different products",
            UNKNOWN: "Other matches"
        };

        return labels[classification] || classification || "Unknown";
    }

    formatPrice(price, currency) {

        if (price == null) return "N/A";

        try {

            return new Intl.NumberFormat("en-US", {
                style: "currency",
                currency: currency || "USD"
            }).format(price);

        } catch {

            return `${price} ${currency || ""}`.trim();
        }
    }
}
