package edu.wmich.cs6030.smartcart.model;

import edu.wmich.cs6030.smartcart.dto.CompareRequest;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.List;
import java.util.Map;

public record CompareResponse(String status, SourceProduct sourceProduct,
                              Page<ExactMatch> exactMatches, Page<SimilarProduct> similarProducts,
                              List<String> warnings) {
    public record SourceProduct(Long variantId, String brand, String model, String category,
                                String retailer, String title, String url, String gtin,
                                String availability, String condition, String seller,
                                BigDecimal price, String currency, Instant priceObservedAt,
                                boolean priceFresh, String priceOrigin,
                                Map<String, Object> specifications) {}

    public record Offer(long listingId, String retailer, String seller, String url, BigDecimal price,
                        String currency, String condition, String availability, Instant priceObservedAt,
                        boolean priceFresh, BigDecimal priceDifference) {}

    public record ExactMatch(long variantId, String brand, String model, String category, String title,
                             String classification, Offer offer, Map<String, Object> specifications,
                             List<String> reasons) {}

    public record Difference(String attribute, String label, String unit, Object sourceValue,
                             Object candidateValue, String comparison, Double difference) {}

    public record SimilarProduct(long variantId, String brand, String model, String category, String title,
                                 String classification, double similarityScore, double evidenceCoverage,
                                 Offer bestOffer, int offerCount, Map<String, Object> specifications,
                                 List<Difference> differences, List<String> reasons) {}

    public record Page<T>(List<T> items, int total, int offset, int limit, boolean hasMore, Integer nextOffset) {
        public static <T> Page<T> of(List<T> sorted, CompareRequest.Window window) {
            int start = Math.min(window.start(), sorted.size());
            int end = Math.min(start + window.size(), sorted.size());
            boolean more = window.size() > 0 && end < sorted.size();
            return new Page<>(List.copyOf(sorted.subList(start, end)), sorted.size(), window.start(),
                    window.size(), more, more ? end : null);
        }
    }
}
