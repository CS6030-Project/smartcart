
const container = document.getElementById("bookmarks-container");
const productCount = document.getElementById("product-count");


// LOAD BOOKMARKS

async function loadBookmarks() {

    try {

        const result = await chrome.storage.local.get({
            bookmarks: []
        });

        renderBookmarks(result.bookmarks);

    } catch (error) {

        console.error("Error loading bookmarks:", error);
        container.textContent = "Unable to load bookmarks.";

    }
}


// RENDER BOOKMARKS

function renderBookmarks(bookmarks) {

    container.replaceChildren();

    productCount.textContent =
        `${bookmarks.length} saved product${bookmarks.length !== 1 ? "s" : ""}`;

    if (bookmarks.length === 0) {

        const empty = document.createElement("div");
        empty.className = "empty-state";

        const icon = document.createElement("span");
        icon.textContent = "☆";

        const title = document.createElement("h3");
        title.textContent = "No bookmarks yet";

        const description = document.createElement("p");
        description.textContent =
            "Scan a product and bookmark it to see it here.";

        empty.append(icon, title, description);
        container.appendChild(empty);

        return;
    }

    bookmarks.forEach((product, index) => {

        const card = document.createElement("article");
        card.className = "product-card";

        const title = document.createElement("h3");

        title.textContent =
            `${product.brand || "Unknown brand"} ${product.model || ""}`;

        const info = document.createElement("div");
        info.className = "product-info";

        const brand = document.createElement("p");
        brand.innerHTML = "<strong>Brand:</strong> ";
        brand.append(document.createTextNode(product.brand || "N/A"));

        const model = document.createElement("p");
        model.innerHTML = "<strong>Model:</strong> ";
        model.append(document.createTextNode(product.model || "N/A"));

        const savedDate = document.createElement("p");
        savedDate.innerHTML = "<strong>Saved:</strong> ";

        savedDate.append(
            document.createTextNode(
                product.savedAt
                    ? new Date(product.savedAt).toLocaleDateString()
                    : "Unknown"
            )
        );

        info.append(brand, model, savedDate);
        card.append(title, info);

        // SOURCE PRODUCT URL

        if (product.url) {

            const link = document.createElement("a");

            link.className = "product-url";
            link.textContent = "Visit scanned product ↗";
            link.href = product.url;
            link.target = "_blank";
            link.rel = "noopener noreferrer";

            card.appendChild(link);
        }

        // NEW API COMPARISONS + LEGACY SUPPORT

        const comparisonData = product.comparisonData;

        const comparisons = comparisonData &&
            Array.isArray(comparisonData.comparisons)
            ? comparisonData.comparisons
            : Array.isArray(product.offers)
                ? product.offers
                : [];

        if (comparisons.length > 0) {

            const sourceTitle = document.createElement("h4");

            sourceTitle.textContent =
                `Comparisons (${comparisons.length})`;

            if (comparisonData?.sourceModel) {
                sourceTitle.textContent +=
                    ` — ${comparisonData.sourceModel}`;
            }

            card.appendChild(sourceTitle);

            // SEPARATE EXACT AND OTHER MATCHES

            const exactMatches = comparisons.filter(
                offer => offer.classification === "EXACT"
            );

            const otherMatches = comparisons.filter(
                offer => offer.classification !== "EXACT"
            );

            // EXACT MATCHES - OPEN BY DEFAULT

            if (exactMatches.length > 0) {

                const exactSection = createSection(
                    `Exact matches (${exactMatches.length})`,
                    true
                );

                renderComparisons(
                    exactMatches,
                    exactSection.content,
                    true
                );

                card.appendChild(exactSection.element);
            }

            // OTHER CLASSIFICATIONS - CLOSED BY DEFAULT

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

                    const section = createSection(
                        `${formatClassification(classification)} (${offers.length})`,
                        false
                    );

                    renderComparisons(
                        offers,
                        section.content,
                        false
                    );

                    card.appendChild(section.element);
                });
            }
        }

        // REMOVE BUTTON

        const removeButton = document.createElement("button");

        removeButton.className = "remove-btn";
        removeButton.textContent = "Remove bookmark";

        removeButton.addEventListener("click", () => {
            removeBookmark(index);
        });

        card.appendChild(removeButton);

        container.appendChild(card);
    });
}


// CREATE COLLAPSIBLE SECTION

function createSection(title, open) {

    const details = document.createElement("details");

    details.open = open;
    details.style.marginTop = "12px";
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


// RENDER COMPARISONS

function renderComparisons(offers, container, limitExact) {

    const initialLimit = 5;

    const visibleOffers = limitExact
        ? offers.slice(0, initialLimit)
        : offers;

    const hiddenOffers = limitExact
        ? offers.slice(initialLimit)
        : [];

    const renderList = (list, target) => {

        list.forEach(offer => {

            const offerRow = document.createElement("div");
            offerRow.className = "offer-item dashboard-comparison";

            const details = document.createElement("div");
            details.className = "comparison-details";

            const retailer = document.createElement("strong");

            retailer.textContent =
                formatRetailer(offer.retailer);

            const candidateModel = document.createElement("span");

            candidateModel.textContent =
                offer.candidateModel || "N/A";

            details.append(retailer, candidateModel);

            if (offer.classification) {

                const classification = document.createElement("span");

                classification.className =
                    `classification ${getClassificationClass(offer.classification)}`;

                classification.textContent =
                    formatClassification(offer.classification);

                details.appendChild(classification);
            }

            const price = document.createElement("span");

            price.className = "offer-price";
            price.textContent = formatPrice(
                offer.price,
                offer.currency
            );

            offerRow.append(details, price);

            target.appendChild(offerRow);

            // PRODUCT LINK

            if (offer.url) {

                const link = document.createElement("a");

                link.className = "product-url";

                link.textContent =
                    `View ${formatRetailer(offer.retailer)} product ↗`;

                link.href = offer.url;
                link.target = "_blank";
                link.rel = "noopener noreferrer";

                target.appendChild(link);
            }

            // COLLAPSIBLE REASONS AND EVIDENCE

            if (
                (offer.reasons && offer.reasons.length > 0) ||
                (offer.evidence &&
                    Object.keys(offer.evidence).length > 0)
            ) {

                const extra = document.createElement("details");

                extra.style.margin = "8px 0 12px";

                const summary = document.createElement("summary");

                summary.textContent = "View details";
                summary.style.cursor = "pointer";
                summary.style.color = "#b6a3ff";
                summary.style.fontSize = "11px";

                extra.appendChild(summary);

                if (offer.reasons && offer.reasons.length > 0) {

                    const reasonsTitle = document.createElement("p");

                    reasonsTitle.textContent = "Reasons";
                    reasonsTitle.style.fontWeight = "700";
                    reasonsTitle.style.marginTop = "8px";
                    reasonsTitle.style.fontSize = "11px";

                    const reasonsList = document.createElement("ul");

                    reasonsList.className = "dashboard-reasons";

                    offer.reasons.forEach(reason => {

                        const item = document.createElement("li");
                        item.textContent = reason;

                        reasonsList.appendChild(item);
                    });

                    extra.append(reasonsTitle, reasonsList);
                }

                if (
                    offer.evidence &&
                    Object.keys(offer.evidence).length > 0
                ) {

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

                target.appendChild(extra);
            }
        });
    };

    renderList(visibleOffers, container);

    // VIEW MORE / VIEW LESS

    if (hiddenOffers.length > 0) {

        const hiddenContainer = document.createElement("div");

        hiddenContainer.style.display = "none";

        renderList(hiddenOffers, hiddenContainer);

        const button = document.createElement("button");

        let expanded = false;

        button.textContent = `View ${hiddenOffers.length} more`;

        button.style.width = "100%";
        button.style.padding = "10px";
        button.style.marginTop = "8px";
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


// FORMAT RETAILER

function formatRetailer(retailer) {

    if (!retailer) return "Unknown retailer";

    return retailer.charAt(0).toUpperCase() + retailer.slice(1);
}


// FORMAT CLASSIFICATION

function formatClassification(classification) {

    const labels = {
        EXACT: "Exact matches",
        INSUFFICIENT_EVIDENCE: "Insufficient evidence",
        SIMILAR: "Similar matches",
        DIFFERENT: "Different products",
        UNKNOWN: "Other matches"
    };

    return labels[classification] || classification || "Unknown";
}


// CLASSIFICATION CSS CLASS

function getClassificationClass(classification) {

    const classes = {
        EXACT: "exact",
        INSUFFICIENT_EVIDENCE: "insufficient",
        SIMILAR: "similar",
        DIFFERENT: "different"
    };

    return classes[classification] || "unknown";
}


// FORMAT PRICE

function formatPrice(price, currency) {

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


// REMOVE BOOKMARK

async function removeBookmark(index) {

    try {

        const result = await chrome.storage.local.get({
            bookmarks: []
        });

        const bookmarks = result.bookmarks;

        bookmarks.splice(index, 1);

        await chrome.storage.local.set({
            bookmarks: bookmarks
        });

        renderBookmarks(bookmarks);

    } catch (error) {

        console.error("Error removing bookmark:", error);
    }
}


// INITIALIZE

loadBookmarks();


// UPDATE WHEN STORAGE CHANGES

chrome.storage.onChanged.addListener((changes, areaName) => {

    if (areaName === "local" && changes.bookmarks) {

        renderBookmarks(changes.bookmarks.newValue || []);
    }

});

