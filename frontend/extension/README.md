# SmartCart Chrome extension

1. Open `chrome://extensions`, enable Developer mode, and Load unpacked from `frontend/extension` (or the extracted release ZIP). Reload the existing installation to keep bookmarks.
2. Open a retailer product page, click SmartCart, then Scan. For source builds, enter the Firebase project's public web API key once. Release ZIPs include it.
3. Expand Exact matches / Similar products; sort by Recommended or Lowest price, or select Show more. Ordinary retailer-link clicks open background tabs. Reopening the popup on the same tab and URL restores the scan until navigation, tab closure, browser restart or extension reload. Bookmark a result and open Dashboard to revisit, sort, show more, refresh or remove it. Saved prices are snapshots, not live quotes; dashboard sorting and paging refresh snapshots before requesting additional offers.

Gateway: `https://smartcart-gateway-6h67p2c8.uc.gateway.dev`. Firebase project: `smartcart-cs6030`. The worker uses anonymous ID tokens and refreshes them; no database or service-account credentials belong in the extension. Scan reads the active page on demand, without navigating or background scraping.

Retailer extraction: shared JSON-LD and labelled specification reader; Walmart retains its passive retailer-specific fallback. Configured domains: Walmart, Best Buy, Home Depot, Lowe's, ABT, Electronic Express, ABC Warehouse, P.C. Richard, BrandsMart and NFM. Fixture coverage is not proof of live retailer compatibility; unknown products may resolve only by a catalog-known URL.

## Test and release

- `cd frontend/extension && npm test` (Node 22; no install required).
- Add the public web key as repository Actions variable `FIREBASE_WEB_API_KEY` (Firebase Console → Project settings → General → Your apps). CI validates and packages the extension; main CI injects the key.
- After main CI passes, dispatch **10 · CD / Release** on main with `scope=frontend`, `execute_ingestion=false`, `schema_confirmed=false`, blank release SHA. Download and extract the extension artifact. No GCP deployment or ingestion runs in that scope.
- If the live API rejects an extension Origin with 403, add that installation's exact `chrome-extension://<id>` to the existing `CORS_ORIGINS` variable (retain other allowed origins), review Ops plan, apply, and verify the API. Do not make Cloud Run public.
- Browser smoke: scan a known Walmart product and one product from each accessible retailer; check identity, price/availability, pagination, bookmark, refresh and removal. Catalog prices can be historical. For rejected pages, record the retailer and product URL; do not invent match evidence.

Azure deployment is a separate phase. The existing dashboard remains extension-local for now.
