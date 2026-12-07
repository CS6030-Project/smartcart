-- Non-destructive: append evidence and expose a read-only API-facing projection.
ALTER TABLE catalog.retailer_listings
    ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE catalog.ingestion_runs
    ADD COLUMN IF NOT EXISTS diagnostics JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Curated manufacturer-level corrections survive future loader runs.
-- Raw retailer observations are retained; unreviewed attributes are reconciled at read time.
ALTER TABLE catalog.product_variants
    ADD COLUMN IF NOT EXISTS verified_specifications JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS specification_evidence JSONB NOT NULL DEFAULT '{}'::jsonb;
CREATE INDEX IF NOT EXISTS idx_variants_category ON catalog.product_variants(category);

-- Evidence from the previously reviewed catalog reconciliation (2026-12-07).
WITH corrections(brand_key, model_key, category, specs, evidence) AS (VALUES
    ('whirlpool','WRS325SDHZ','refrigerator','{"capacityCubicFeet":24.55,"counterDepth":false,"widthInches":35.875,"finish":"Fingerprint Resistant Stainless Steel"}'::jsonb,'https://www.whirlpool.com/kitchen/refrigeration/refrigerators/side-by-side/p.25-cu.ft-side-by-side-refrigerator.wrs325sdhz.html'),
    ('frigidaire','FRSS2623AS','refrigerator','{"counterDepth":false}'::jsonb,'https://www.frigidaire.com/en/p/Kitchen/Refrigerators/Side-by-Side-Refrigerators/FRSS2623AS'),
    ('ge','GDT650SYVFS','dishwasher','{"finish":"Fingerprint Resistant Stainless Steel"}'::jsonb,'https://www.geappliances.com/appliance/GE-ENERGY-STAR-Fingerprint-Resistant-Top-Control-with-Stainless-Steel-Interior-Dishwasher-with-Sanitize-Cycle-GDT650SYVFS'),
    ('ge','GTW485ASWWB','washing_machine','{"maxSpinRpm":700}'::jsonb,'https://www.geappliances.com/appliance/GE-4-5-cu-ft-Capacity-Washer-with-Stainless-Steel-Basket-Cold-Plus-and-Wash-Boost-GTW485ASWWB'),
    ('lg','WM4000HBA','washing_machine','{"finish":"Black Steel"}'::jsonb,'https://www.lg.com/us/support/product/lg-WM4000HBA.ABLEVUS'),
    ('lg','LW1022IVSM','air_conditioner','{"ceer":15}'::jsonb,'https://www.lg.com/us/air-conditioners/lg-lw1022ivsm-window-air-conditioner'),
    ('lg','LW1222IVSM','air_conditioner','{"ceer":15}'::jsonb,'https://qualifiedproducts.dcseu.com/dcseu/products/details/1180198?productTechnologyId=4&searchGroup=Room+Air+Conditioners')
)
UPDATE catalog.product_variants v
SET verified_specifications = c.specs || v.verified_specifications,
    specification_evidence = (SELECT jsonb_object_agg(k,c.evidence) FROM jsonb_object_keys(c.specs) AS keys(k)) || v.specification_evidence
FROM corrections c
WHERE v.brand_key=c.brand_key AND v.model_key=c.model_key AND v.category=c.category
  AND NOT (v.verified_specifications ?& ARRAY(SELECT jsonb_object_keys(c.specs)));

-- This is a VIEW, not another copy of your products/offers.
-- Verified manual and automated observations share the same contract.
CREATE OR REPLACE VIEW catalog.api_product_offers AS
SELECT
    l.id AS listing_id,
    l.variant_id,
    v.brand AS manufacturer,
    v.manufacturer_model,
    v.brand_key,
    v.model_key,
    v.category,
    l.retailer,
    l.source_listing_id,
    l.title,
    l.description,
    l.specifications,
    l.gtin,
    l.price_usd,
    l.currency,
    l.seller,
    l.product_condition,
    l.availability,
    l.source_url,
    l.extraction_method,
    l.collected_at,
    (l.collected_at >= now() - interval '48 hours') AS is_fresh,
    v.verified_specifications
FROM catalog.retailer_listings AS l
JOIN catalog.product_variants AS v ON v.id = l.variant_id;
