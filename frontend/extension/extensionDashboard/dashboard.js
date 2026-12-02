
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

        // PRODUCT URL

        if (product.url) {

            const link = document.createElement("a");

            link.className = "product-url";
            link.textContent = "Visit product ↗";
            link.href = product.url;
            link.target = "_blank";
            link.rel = "noopener noreferrer";

            card.appendChild(link);
        }

        // OFFERS

        if (product.offers && product.offers.length > 0) {

            const offersTitle = document.createElement("h4");
            offersTitle.textContent = "Available offers";

            card.appendChild(offersTitle);

            product.offers.forEach(offer => {

                const offerRow = document.createElement("div");
                offerRow.className = "offer-item";

                const retailer = document.createElement("span");
                retailer.textContent = offer.retailer || "Unknown retailer";

                const price = document.createElement("span");
                price.className = "offer-price";
                price.textContent = offer.price || "N/A";

                offerRow.append(retailer, price);

                card.appendChild(offerRow);
            });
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

