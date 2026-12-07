package edu.wmich.cs6030.smartcart.repository;

import edu.wmich.cs6030.smartcart.dto.CompareRequest;
import edu.wmich.cs6030.smartcart.service.MatchingService;
import edu.wmich.cs6030.smartcart.service.ProductMatcherTest;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.core.io.FileSystemResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import java.nio.file.Path;
import java.util.Map;
import static org.junit.jupiter.api.Assertions.*;

/** Runs only against the disposable CI PostgreSQL service, never Cloud SQL. */
@EnabledIfEnvironmentVariable(named="SMARTCART_TEST_DB_URL", matches="jdbc:postgresql://127\\.0\\.0\\.1:5432/smartcart_test")
class PostgresCandidateProductServiceTest {
    @Test void migrationsReplayAndMixedProvenanceMatching() {
        var ds=new DriverManagerDataSource(System.getenv("SMARTCART_TEST_DB_URL"),System.getenv("SMARTCART_TEST_DB_USER"),System.getenv("SMARTCART_TEST_DB_PASSWORD"));
        var jdbc=new JdbcTemplate(ds);
        var migration=new ResourceDatabasePopulator();
        Path sql=Path.of("..","..","data","ingestion","sql");
        for(String f: new String[]{"001_catalog.sql","002_real_catalog.sql","003_api_contract.sql"}) migration.addScript(new FileSystemResource(sql.resolve(f)));
        migration.execute(ds);
        jdbc.update("INSERT INTO catalog.ingestion_runs(run_id,manifest_uri,source,source_type,collected_at) VALUES ('fixture-scrape','fixture','scrape','scrape',now()),('fixture-manual','fixture','manual_web_review','manual',now()) ON CONFLICT DO NOTHING");
        jdbc.update("INSERT INTO catalog.product_variants(brand,brand_key,manufacturer_model,model_key,category) VALUES ('LG','lg','TV65','TV65','television'),('Sony','sony','S65','S65','television'),('GE','ge','FR1','FR1','refrigerator') ON CONFLICT DO NOTHING");
        String insert="""
            INSERT INTO catalog.retailer_listings(retailer,source_url,brand,model,category,title,price_usd,specifications,source_type,raw_object_uri,collected_at,last_run_id,variant_id,product_condition,availability)
            SELECT ?,?,brand,manufacturer_model,category,manufacturer_model,?,?::jsonb,?,'fixture',now() - (? * interval '1 hour'),?,id,'new','instock'
            FROM catalog.product_variants WHERE model_key=? ON CONFLICT(source_url) DO NOTHING
            """;
        String tv="{\"screenInches\":65,\"displayType\":\"OLED\",\"resolution\":\"4K\",\"nativeRefreshHz\":120}";
        jdbc.update(insert,"abt","https://abt.com/fixture",1400,tv,"scrape",0,"fixture-scrape","TV65");
        jdbc.update(insert,"walmart","https://walmart.com/fixture",1200,tv,"manual",72,"fixture-manual","TV65");
        jdbc.update(insert,"bestbuy","https://bestbuy.com/fixture",1350,tv,"manual",0,"fixture-manual","S65");
        jdbc.update(insert,"abt","https://abt.com/fr-fixture",900,"{\"capacityCubicFeet\":25,\"configuration\":\"side_by_side\"}","scrape",0,"fixture-scrape","FR1");
        // Same migrations the loader executes on each batch, after both types exist.
        migration.execute(ds);
        assertEquals(4,jdbc.queryForObject("SELECT count(*) FROM catalog.api_product_offers",Integer.class));
        assertEquals(3,jdbc.queryForObject("SELECT count(*) FROM catalog.fresh_retailer_offers",Integer.class));
        assertEquals(1,jdbc.queryForObject("SELECT count(*) FROM catalog.api_product_offers WHERE retailer='walmart' AND NOT is_fresh",Integer.class));
        assertEquals(1,jdbc.queryForObject("SELECT count(*) FROM catalog.fresh_retailer_offers WHERE source_type='manual'",Integer.class));
        var repository=new PostgresCandidateProductService(jdbc,new ObjectMapper());
        assertTrue(repository.ready());
        var request=ProductMatcherTest.request("LG","TV65",null,null,null,Map.of(),null,null);
        assertEquals(3,repository.findCandidates(request).size());
        var response=new MatchingService(repository).compare(new CompareRequest(request,null));
        assertEquals(2,response.exactMatches().total()); assertEquals(1,response.similarProducts().total());
        assertEquals("Sony",response.similarProducts().items().getFirst().brand());
        assertFalse(response.exactMatches().items().get(1).offer().priceFresh());
        assertNull(response.exactMatches().items().get(1).offer().priceDifference());
        jdbc.update("INSERT INTO catalog.product_variants(brand,brand_key,manufacturer_model,model_key,category) VALUES ('Whirlpool','whirlpool','WRS325SDHZ','WRS325SDHZ','refrigerator') ON CONFLICT DO NOTHING");
        jdbc.update(insert,"abt","https://abt.com/reviewed-fridge-fixture",1500,"{\"capacityCubicFeet\":24.55,\"configuration\":\"side_by_side\",\"counterDepth\":true}","scrape",0,"fixture-scrape","WRS325SDHZ");
        migration.execute(ds); migration.execute(ds);
        assertEquals("true",jdbc.queryForObject("SELECT specifications->>'counterDepth' FROM catalog.api_product_offers WHERE manufacturer_model='WRS325SDHZ'",String.class));
        assertEquals("false",jdbc.queryForObject("SELECT verified_specifications->>'counterDepth' FROM catalog.api_product_offers WHERE manufacturer_model='WRS325SDHZ'",String.class));
        var reviewed=new MatchingService(repository).compare(new CompareRequest(ProductMatcherTest.request("Whirlpool","WRS325SDHZ",null,null,null,Map.of(),null,null),null));
        assertEquals(false,reviewed.sourceProduct().specifications().get("counterDepth"));
        assertEquals(1,reviewed.exactMatches().total());
    }
}
