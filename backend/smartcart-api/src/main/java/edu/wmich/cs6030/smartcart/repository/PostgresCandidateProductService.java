package edu.wmich.cs6030.smartcart.repository;

import edu.wmich.cs6030.smartcart.dto.ProductRequest;
import edu.wmich.cs6030.smartcart.model.CatalogOffer;
import edu.wmich.cs6030.smartcart.service.ProductMatcher;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.dao.DataRetrievalFailureException;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Map;

@Repository
@Profile("db")
public class PostgresCandidateProductService implements CandidateProductService {
    static final int MAX_CANDIDATES = 10_000;
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;

    public PostgresCandidateProductService(JdbcTemplate jdbc, ObjectMapper mapper) {
        this.jdbc = jdbc;
        this.mapper = mapper;
    }

    @Override
    public List<CatalogOffer> findCandidates(ProductRequest source) {
        // Resolve categories using indexed identity, then score all relevant variants, including other brands.
        // One statement provides a consistent catalog snapshot. Never truncate the ranked result silently.
        String sql = """
            WITH identity_categories AS (
                SELECT DISTINCT category FROM catalog.api_product_offers
                WHERE (brand_key = ? AND model_key = ?)
                   OR gtin = ? OR source_url = ?
            )
            SELECT listing_id, variant_id, manufacturer, manufacturer_model, brand_key, model_key,
                   category, retailer, title, source_url, gtin, price_usd, currency, seller,
                   product_condition, availability, collected_at, is_fresh, specifications, verified_specifications
            FROM catalog.api_product_offers
            WHERE category IN (SELECT category FROM identity_categories) OR category = ?
            ORDER BY variant_id, listing_id
            LIMIT 10001
            """;
        List<CatalogOffer> offers = jdbc.query(sql, (rs, row) -> {
            Map<String,Object> specs;
            try {
                String json = rs.getString("specifications");
                specs = json == null ? Map.of() : mapper.readValue(json,new TypeReference<Map<String,Object>>() {});
            } catch (Exception e) {
                // A malformed optional attribute object must not bring down the whole catalog.
                specs = Map.of();
            }
            OffsetDateTime observed = rs.getObject("collected_at",OffsetDateTime.class);
            return new CatalogOffer(rs.getLong("listing_id"),rs.getLong("variant_id"),rs.getString("manufacturer"),
                    rs.getString("manufacturer_model"),rs.getString("brand_key"),rs.getString("model_key"),rs.getString("category"),
                    rs.getString("retailer"),rs.getString("title"),rs.getString("source_url"),rs.getString("gtin"),
                    rs.getBigDecimal("price_usd"),rs.getString("currency"),rs.getString("seller"),rs.getString("product_condition"),
                    rs.getString("availability"),observed==null?null:observed.toInstant(),rs.getBoolean("is_fresh"),specs, readSpecs(rs.getString("verified_specifications")));
        },ProductMatcher.brandKey(source.brand()),ProductMatcher.modelKey(source.model()),source.gtin(),source.url(),source.category());
        if (offers.size()>MAX_CANDIDATES) throw new DataRetrievalFailureException("Candidate ceiling exceeded; refine indexed retrieval before scaling");
        return offers;
    }

    private Map<String,Object> readSpecs(String json) {
        try { return json == null ? Map.of() : mapper.readValue(json,new TypeReference<Map<String,Object>>() {}); }
        catch (Exception e) { throw new DataRetrievalFailureException("Invalid reviewed specification data",e); }
    }

    @Override
    public boolean ready() {
        // Tests view access and connection without exposing data or writing to the database.
        return !jdbc.queryForList("""
                SELECT listing_id, variant_id, manufacturer, manufacturer_model, brand_key, model_key,
                       category, retailer, title, source_url, gtin, price_usd, currency, seller,
                       product_condition, availability, collected_at, is_fresh, specifications, verified_specifications
                FROM catalog.api_product_offers LIMIT 1
                """).isEmpty();
    }
}
