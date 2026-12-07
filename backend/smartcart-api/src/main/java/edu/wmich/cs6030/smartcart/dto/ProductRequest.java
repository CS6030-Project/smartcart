package edu.wmich.cs6030.smartcart.dto;

import java.math.BigDecimal;
import java.util.Map;

public record ProductRequest(String retailer, String url, String brand, String model,
                             String category, BigDecimal price, String currency,
                             Map<String, Object> specifications, String gtin, String title,
                             String availability, String condition, String seller) {
}
