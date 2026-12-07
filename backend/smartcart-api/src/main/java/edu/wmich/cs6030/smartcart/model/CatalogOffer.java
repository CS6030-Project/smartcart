package edu.wmich.cs6030.smartcart.model;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.Map;

/** Internal projection of catalog.api_product_offers; no ingestion bookkeeping in the API. */
public record CatalogOffer(long listingId, long variantId, String brand, String model,
                           String brandKey, String modelKey, String category,
                           String retailer, String title, String url, String gtin,
                           BigDecimal price, String currency, String seller, String condition,
                           String availability, Instant observedAt, boolean fresh,
                           Map<String, Object> specifications, Map<String, Object> verifiedSpecifications) {
    public CatalogOffer(long listingId, long variantId, String brand, String model,
                        String brandKey, String modelKey, String category, String retailer,
                        String title, String url, String gtin, BigDecimal price, String currency,
                        String seller, String condition, String availability, Instant observedAt,
                        boolean fresh, Map<String,Object> specifications) {
        this(listingId, variantId, brand, model, brandKey, modelKey, category, retailer,
                title, url, gtin, price, currency, seller, condition, availability, observedAt,
                fresh, specifications, Map.of());
    }
}
