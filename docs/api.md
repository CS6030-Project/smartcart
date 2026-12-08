# Comparison API

`POST /api/v1/compare` (`application/json`). `GET /api/v1/health` returns 200 when catalog view access succeeds, otherwise 503. Use the [Postman collection](SmartCart.postman_collection.json) for executable examples. The default base URL is `http://127.0.0.1:3000` after running `bash start.sh`; the hosted Gateway is `https://smartcart-gateway-6h67p2c8.uc.gateway.dev` and requires a valid Firebase ID token.

## Request

Minimum: `{"product":{"brand":"LG","model":"OLED65C6PUA"}}`. At least one identifier: brand + manufacturer model, valid GTIN or known HTTPS product URL. A URL-only request resolves only a catalog-known URL; no synchronous scraping or arbitrary URL fetch. Preferred extension request:

```json
{"product":{"brand":"LG","model":"OLED65C6PUA","url":"https://www.walmart.com/ip/18196407846","price":1399.99}}
```

Price, category, retailer, GTIN, title, currency (USD), seller, availability, condition and specifications are optional. Send only reliable values. URL infers supported retailer; category/specifications enriched from catalog; known canonical fields take precedence over page hints. Keep current displayed price separate from catalog prices; page-reported price is not independently verified. Never send raw HTML or secrets.

## Response

```json
{
  "status":"RESOLVED",
  "currency":"USD",
  "product":{"brand":"LG","model":"OLED65C6PUA","category":"television","title":"LG OLED65C6PUA — 65 in OLED 4K TV","retailer":"walmart","price":1399.99,"priceFresh":true,"priceOrigin":"PAGE_REPORTED","specifications":{"screenInches":65,"displayType":"OLED","resolution":"4K","operatingSystem":"webOS"}},
  "exactMatches":{"total":7,"nextOffset":5,"items":[{"retailer":"pcrichard","url":"https://www.pcrichard.com/lg-flat-panel-television-oled65c6/OLED65C6.html","price":1349.99,"priceDifference":-50,"priceFresh":true,"observedAt":"2026-12-07T02:38:15Z","availability":"instock"}]},
  "similarProducts":{"total":18,"nextOffset":5,"items":[{"brand":"Samsung","model":"QN65S85HAEXZA","title":"Samsung QN65S85HAEXZA — 65 in OLED 4K TV","similarity":94.12,"coverage":85,"offerCount":2,"offer":{"retailer":"pcrichard","url":"https://www.pcrichard.com/samsung-65-class-s85h-series-oled-4k-uhd-smart-tizen-tv/QN65S85H.html","price":999.99,"priceDifference":-400,"priceFresh":true,"availability":"instock"},"specifications":{"screenInches":65,"displayType":"OLED","resolution":"4K","operatingSystem":"Tizen"},"changes":{"operatingSystem":"DIFFERENT","nativeRefreshHz":"UNKNOWN"}}]}
}
```

Illustrative abbreviated response, not a live price quote. Optional null fields omitted. Status: RESOLVED, UNLISTED (source supplied with specifications), NOT_FOUND, AMBIGUOUS_IDENTITY, CONFLICTING_IDENTITY. Exact matches are offers for the source variant; similar products are different variants with one preferred offer and total eligible offer count. No internal IDs or repeated exact specs. Show availability; out-of-stock exact offers are ranked last and not promoted as purchasable. `observedAt` is observation time, not row creation. `priceFresh` means <=48 hours for catalog observations; PAGE_REPORTED means the extension reported a displayed price. `priceDifference` is candidate minus source, omitted for stale/unknown/ineligible prices. Label historical prices and verify on retailer pages. Use safe text rendering. Source and alternative specs share keys. `changes` maps changed, close or unknown attributes to DIFFERENT/CLOSE/UNKNOWN; compare source/candidate values by key. Missing is unknown, not zero. Keep both scores available in detail; similarity is conditional on comparable attributes, not an identity probability.

## Pagination and sorting

Default 5 per group. Offset 0–10000, limit 0–20. `nextOffset` absent means no next page or group disabled. `total` remains available when limit=0. Use same product and sorts for all pages; reset pagination when sort/source changes. Stable catalog required for stable offsets.

```json
{"product":{"brand":"LG","model":"OLED65C6PUA"},"sortExact":"PRICE","sortSimilar":"RECOMMENDED","pagination":{"exact":{"offset":5,"limit":5},"similar":{"limit":0}}}
```

Exact sorts RECOMMENDED (default) / PRICE; similar RECOMMENDED / SIMILARITY / PRICE. Price sort prioritizes recent eligible offers, then historical offers; never claims stale price is current. Similarity sort uses evidence-adjusted relevance.

## Matching

Identity: normalized brand/model/category, validated GTIN/known URL, no contradictory identity evidence. Preserve full model suffixes; ambiguous identities are not guessed. Exclude same variant, normalized aliases and shared validated GTIN from similar results, group duplicate alternative identities. Catalog observations are reconciled by attribute (rounding tolerance, terminology, omit material conflicts); reviewed manufacturer corrections are stored with evidence on variants. Raw offers are retained. For exact offers return one common specification set.

Similar: same category, essential evidence, no known hard incompatibilities, weighted known-attribute similarity S >=0.65 and coverage C >=0.50. Relevance R=S*(0.4+0.6*C). When source price is fresh, ranking is 0.85*R+0.15*V, where V=clamp(0.5-(candidate-source)/source,0,1) for eligible fresh prices, otherwise neutral 0.5. When source price is unavailable/stale, use R. Price never bypasses compatibility. Weights/tolerances in `service/ProductMatcher.java` are heuristics, not learned preferences. Unknown compatibility is flagged; no installation guarantee.

| Category | Essential | Hard checks when known |
|---|---|---|
| TV | Size, panel, resolution | Same category |
| Refrigerator | Capacity, configuration | Configuration, counter depth |
| Dishwasher | Width, noise | Width within 1 inch |
| Washer | Capacity, loading type | Loading type |
| AC | BTU, equipment type | Equipment type, voltage |

Portable AC BTU requires comparable rating basis (SACC/DOE vs ASHRAE). Current implementation reads a bounded relevant category snapshot (10,000 listings max); larger scale requires indexed canonical candidate retrieval and measured load tests.

## Security

Valid Firebase project ID token for guest or registered user; no Gmail or email allowlist. JWT issuer/audience/signature/time/subject checks; Cloud Run IAM-private. API Gateway authenticates GET health and POST compare and forwards the original signed JWT; backend validates it independently. Use the Gateway HTTPS endpoint and Authorization: Bearer <Firebase ID token>; OPTIONS preflight does not require a token. Direct Cloud Run health requires IAM invocation. Explicit CORS origins, 32 KiB body cap, parameterized queries, read-only JDBC, per-instance 30/min burst 10 subject limiter (bounded memory, not distributed). Local-test bypass is loopback-only and rejected on Cloud Run. 400 invalid request, 401 missing/invalid JWT, 403 disallowed origin, 413 body too large, 415 unsupported type/encoding, 429 throttle, 503 catalog unavailable. See [architecture and operations](architecture.md) for deployment and security boundaries. A brand/model-only search identifies a catalog variant; it does not imply a source retailer or source price. The actual offer prices are in `exactMatches` and `similarProducts`.
