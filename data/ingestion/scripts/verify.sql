-- Inspect genuine new-run observations without deleting older demo rows.
SELECT run_id, collected_at, accepted_count, rejected_count, diagnostics
FROM catalog.ingestion_runs ORDER BY collected_at DESC LIMIT 5;

WITH latest AS (SELECT run_id FROM catalog.ingestion_runs ORDER BY collected_at DESC LIMIT 1)
SELECT l.retailer, l.category, count(*) AS listings,
       count(l.price_usd) AS priced, count(l.gtin) AS with_gtin
FROM catalog.retailer_listings l JOIN latest ON latest.run_id=l.last_run_id
GROUP BY l.retailer,l.category ORDER BY l.retailer,l.category;

WITH latest AS (SELECT run_id FROM catalog.ingestion_runs ORDER BY collected_at DESC LIMIT 1)
SELECT v.category,v.brand,v.manufacturer_model,count(DISTINCT l.retailer) AS retailers,
       min(l.price_usd) AS low_price,max(l.price_usd) AS high_price,
       max(l.price_usd)-min(l.price_usd) AS price_spread
FROM catalog.retailer_listings l JOIN latest ON latest.run_id=l.last_run_id
JOIN catalog.product_variants v ON l.variant_id=v.id
GROUP BY v.category,v.brand,v.manufacturer_model
HAVING count(DISTINCT l.retailer)>=2
ORDER BY v.category,retailers DESC,price_spread DESC NULLS LAST;
