-- One-time catalog reconciliation, based on the exported Dec 6, 2026 EST cloud catalog.
-- Already reviewed and applied to that catalog. Retained for reproducibility; not a routine migration.
-- Preview first: this script ends in ROLLBACK. After checking output, rerun entire
-- script with the final ROLLBACK replaced by COMMIT.
-- Execute in one database session while scheduled ingestion is paused.
-- No price, URL, collected_at, raw_object_uri, variant ID or listing ID is changed.
-- Manual observations are not re-scraped or re-verified for current price/availability.
-- New observations remain unchanged. Evidence for model-level enrichment follows.
BEGIN;
LOCK TABLE catalog.ingestion_runs, catalog.retailer_listings IN SHARE ROW EXCLUSIVE MODE;
CREATE TEMP TABLE smartcart_enrichment (
    brand_key text, model_key text, category text, expected_count integer,
    specs jsonb, PRIMARY KEY (brand_key, model_key, category)
) ON COMMIT DROP;
-- FFCD2413US: 3 older offers; new listing IDs [321, 186]
-- FHWW083WBE: 2 older offers; new listing IDs []
-- Evidence: https://www.frigidaire.ca/Owner-Centre/Product-Support/FHWW083WBE
-- FHWW104TE1: 2 older offers; new listing IDs [247, 276]
-- FRFS2823AS: 4 older offers; new listing IDs [426]
-- FRSS2623AS: 2 older offers; new listing IDs [265, 215, 264, 263]
-- Observed conflicts (not blindly copied): {"counterDepth": [false, true], "widthInches": [36.0, 36.13]}
-- Evidence: https://www.frigidaire.com/en/p/Kitchen/Refrigerators/Side-by-Side-Refrigerators/FRSS2623AS
-- GDT550PYRFS: 4 older offers; new listing IDs []
-- Evidence: https://www.geappliances.com/appliance/GE-ENERGY-STAR-Top-Control-with-Plastic-Interior-Dishwasher-with-Sanitize-Cycle-Dry-Boost-GDT550PYRFS?bvstate=pg%3A2%2Fct%3Ar
-- Evidence: https://www.homedepot.com/p/317761281
-- GDT650SYVFS: 3 older offers; new listing IDs [182, 269, 267, 268, 270]
-- Observed conflicts (not blindly copied): {"finish": ["Fingerprint Resistant Stainless Steel", "Stainless Steel"]}
-- Evidence: https://www.geappliances.com/appliance/GE-ENERGY-STAR-Fingerprint-Resistant-Top-Control-with-Stainless-Steel-Interior-Dishwasher-with-Sanitize-Cycle-GDT650SYVFS
-- GTS18HYNRFS: 4 older offers; new listing IDs []
-- Evidence: https://www.geappliances.com/appliance/GE-17-5-Cu-Ft-Top-Freezer-Refrigerator-GTS18HYNRFS?bvstate=pg%3A13%2Fct%3Ar
-- Evidence: https://www.lowes.com/pd/ge-17-5-cu-ft-top-freezer-refrigerator-stainless-steel/5013700891
-- GTW485ASWWB: 3 older offers; new listing IDs [218, 405]
-- Observed conflicts (not blindly copied): {"maxSpinRpm": [700, 750]}
-- Evidence: https://www.geappliances.com/appliance/GE-4-5-cu-ft-Capacity-Washer-with-Stainless-Steel-Basket-Cold-Plus-and-Wash-Boost-GTW485ASWWB
-- LDFN3432T: 3 older offers; new listing IDs []
-- Evidence: https://www.lg.com/us/dishwashers/lg-ldfn3432t-front-control-dishwasher
-- Evidence: https://www.lg.com/us/support/product/lg-LDFN3432T.ASTEEUS
-- LP1419IVSM: 3 older offers; new listing IDs []
-- Evidence: https://www.lg.com/us/air-conditioners/lg-lp1419ivsm-portable-air-conditioner
-- Evidence: https://www.abt.com/LG-10-000-BTU-U.S.-DOE-115V-White-DUAL-Inverter-Smart-Wi-Fi-Portable-Air-Conditioner-LP1419IVSM/p/131598.html
-- 10,000 BTU is SACC/DOE; 14,000 BTU is ASHRAE. Do not compare across rating bases.
-- LW1022IVSM: 2 older offers; new listing IDs [241, 302]
-- Observed conflicts (not blindly copied): {"ceer": [10.9, 15.0]}
-- Evidence: https://www.lg.com/us/air-conditioners/lg-lw1022ivsm-window-air-conditioner
-- Evidence: https://qualifiedproducts.dcseu.com/dcseu/products/details/1180197?productTechnologyId=4&searchGroup=Room+Air+Conditioners
-- LW1222IVSM: 2 older offers; new listing IDs [244, 336]
-- Observed conflicts (not blindly copied): {"ceer": [10.9, 15.0]}
-- Evidence: https://qualifiedproducts.dcseu.com/dcseu/products/details/1180198?productTechnologyId=4&searchGroup=Room+Air+Conditioners
-- LW6024R: 2 older offers; new listing IDs [252, 325]
-- LW8024RSM: 3 older offers; new listing IDs []
-- Evidence: https://www.lg.com/us/air-conditioners/lg-lw8024rsm-window-air-conditioner
-- Evidence: https://www.abt.com/LG-Window-Air-Conditioner-8-000-BTU-115V-Smart-Wi-Fi-Enabled-LW8024RSM/p/203104.html
-- OLED42C6PUA: 3 older offers; new listing IDs [279, 157, 278]
-- OLED48C6PUA: 3 older offers; new listing IDs [161, 292]
-- OLED55C6PUA: 3 older offers; new listing IDs [165, 304]
-- OLED65C6PUA: 3 older offers; new listing IDs [261, 169, 260, 258, 259]
-- OLED77C6HUP: 3 older offers; new listing IDs [173, 327]
-- WM4000HBA: 2 older offers; new listing IDs [274, 226, 272, 273]
-- Observed conflicts (not blindly copied): {"finish": ["Black Stainless Steel", "Black Steel"]}
-- Evidence: https://www.lg.com/us/support/product/lg-WM4000HBA.ABLEVUS
-- WM4000HWA: 3 older offers; new listing IDs [222, 312]
-- WT8200CW: 3 older offers; new listing IDs []
-- Evidence: https://www.lg.com/us/washers-dryers/lg-wt8200cw-top-load-washer
-- WT8405CW: 3 older offers; new listing IDs []
-- Evidence: https://www.lg.com/us/washers-dryers/lg-wt8405cw-top-load-washer
-- WA45T3200AW: 3 older offers; new listing IDs []
-- Evidence: https://www.bestbuy.com/product/p/6416175
-- Evidence: https://www.samsung.com/us/laundry/washers/top-load-wa3000j-top-loading-smart-care-self-clean-soft-close-lid-4-5-cu-ft-white-sku-wa45t3200aw-a4/
-- WDT730HAMZ: 5 older offers; new listing IDs []
-- Evidence: https://www.whirlpool.com/kitchen/dishwasher-and-cleaning/dishwashers/built-in-hidden-control-console/p.whirlpool-24-inch-top-control-dishwasher-with-3rd-rack-and-adjustable-2nd-rack-51-dba.wdt730hamz.html
-- WRB329DMBM: 4 older offers; new listing IDs []
-- Evidence: https://www.whirlpool.com/kitchen/refrigeration/refrigerators/bottom-freezer/p.19-cu-ft-bottom-freezer-refrigerator.wrb329dmbm.html
-- WRS325SDHZ: 4 older offers; new listing IDs [330, 197, 329]
-- Observed conflicts (not blindly copied): {"capacityCubicFeet": [24.5, 24.55], "counterDepth": [false, true], "finish": ["Fingerprint Resistant Stainless Steel", "Stainless Steel"], "widthInches": [35.88, 38.0]}
-- Evidence: https://www.whirlpool.com/kitchen/refrigeration/refrigerators/side-by-side/p.25-cu.ft-side-by-side-refrigerator.wrs325sdhz.html
-- Evidence: https://www.ajmadison.com/cgi-bin/ajmadison/wrs325sdhz.html
INSERT INTO smartcart_enrichment VALUES
    ('frigidaire', 'FFCD2413US', 'dishwasher', 3, '{"finish":"Stainless Steel","noiseDb":55,"placeSettings":14,"tubMaterial":"plastic","widthInches":24.0}'::jsonb),
    ('frigidaire', 'FHWW083WBE', 'air_conditioner', 2, '{"ceer":12,"coolingBtu":8000,"coverageSqFt":350,"eer":12,"equipmentType":"window","finish":"White","voltage":115}'::jsonb),
    ('frigidaire', 'FHWW104TE1', 'air_conditioner', 2, '{"ceer":10.9,"coolingBtu":10000,"coverageSqFt":450,"equipmentType":"window","finish":"White","voltage":115}'::jsonb),
    ('frigidaire', 'FRFS2823AS', 'refrigerator', 4, '{"capacityCubicFeet":27.8,"configuration":"french_door","counterDepth":false,"iceMaker":true,"waterDispenser":true}'::jsonb),
    ('frigidaire', 'FRSS2623AS', 'refrigerator', 2, '{"capacityCubicFeet":25.6,"configuration":"side_by_side","counterDepth":false,"finish":"Stainless Steel","iceMaker":true,"waterDispenser":true}'::jsonb),
    ('ge', 'GDT550PYRFS', 'dishwasher', 4, '{"controlLocation":"top","finish":"Stainless Steel","noiseDb":52,"tubMaterial":"plastic","widthInches":23.75}'::jsonb),
    ('ge', 'GDT650SYVFS', 'dishwasher', 3, '{"controlLocation":"top","finish":"Fingerprint Resistant Stainless Steel","noiseDb":47,"placeSettings":16,"thirdRack":true,"tubMaterial":"stainless_steel","widthInches":23.75}'::jsonb),
    ('ge', 'GTS18HYNRFS', 'refrigerator', 4, '{"capacityCubicFeet":17.5,"configuration":"top_freezer","finish":"Fingerprint Resistant Stainless Steel"}'::jsonb),
    ('ge', 'GTW485ASWWB', 'washing_machine', 3, '{"capacityCubicFeet":4.5,"finish":"White","loadingType":"top_load","maxSpinRpm":700,"steam":false,"washCycles":10,"widthInches":27.0}'::jsonb),
    ('lg', 'LDFN3432T', 'dishwasher', 3, '{"controlLocation":"front","finish":"Stainless Steel","noiseDb":50,"placeSettings":15,"tubMaterial":"stainless_steel","widthInches":24}'::jsonb),
    ('lg', 'LP1419IVSM', 'air_conditioner', 3, '{"coolingBtu":10000,"coverageSqFt":450,"equipmentType":"portable"}'::jsonb),
    ('lg', 'LW1022IVSM', 'air_conditioner', 2, '{"ceer":15.0,"coolingBtu":10000,"coverageSqFt":450,"equipmentType":"window","finish":"White","voltage":115}'::jsonb),
    ('lg', 'LW1222IVSM', 'air_conditioner', 2, '{"ceer":15.0,"coolingBtu":12000,"coverageSqFt":550,"equipmentType":"window","finish":"White","voltage":115}'::jsonb),
    ('lg', 'LW6024R', 'air_conditioner', 2, '{"ceer":11.5,"coolingBtu":6000,"coverageSqFt":250,"eer":11.5,"equipmentType":"window","finish":"White","voltage":115}'::jsonb),
    ('lg', 'LW8024RSM', 'air_conditioner', 3, '{"coolingBtu":8000,"coverageSqFt":350,"equipmentType":"window","voltage":115}'::jsonb),
    ('lg', 'OLED42C6PUA', 'television', 3, '{"displayType":"OLED","finish":"Black","hdmiPorts":4,"nativeRefreshHz":120,"operatingSystem":"webOS","resolution":"4K","screenInches":42}'::jsonb),
    ('lg', 'OLED48C6PUA', 'television', 3, '{"displayType":"OLED","finish":"Black","hdmiPorts":4,"nativeRefreshHz":120,"operatingSystem":"webOS","resolution":"4K","screenInches":48}'::jsonb),
    ('lg', 'OLED55C6PUA', 'television', 3, '{"displayType":"OLED","finish":"Black","hdmiPorts":4,"nativeRefreshHz":120,"operatingSystem":"webOS","resolution":"4K","screenInches":55}'::jsonb),
    ('lg', 'OLED65C6PUA', 'television', 3, '{"displayType":"OLED","finish":"Black","hdmiPorts":4,"maxVrrHz":165,"nativeRefreshHz":120,"operatingSystem":"webOS","resolution":"4K","screenInches":65}'::jsonb),
    ('lg', 'OLED77C6HUP', 'television', 3, '{"displayType":"OLED","finish":"Black","hdmiPorts":4,"nativeRefreshHz":120,"operatingSystem":"webOS","resolution":"4K","screenInches":77}'::jsonb),
    ('lg', 'WM4000HBA', 'washing_machine', 2, '{"capacityCubicFeet":4.5,"finish":"Black Steel","loadingType":"front_load","maxSpinRpm":1300,"steam":true,"washCycles":12,"widthInches":27.0}'::jsonb),
    ('lg', 'WM4000HWA', 'washing_machine', 3, '{"capacityCubicFeet":4.5,"finish":"White","loadingType":"front_load","maxSpinRpm":1300,"steam":true,"washCycles":12,"widthInches":27.0}'::jsonb),
    ('lg', 'WT8200CW', 'washing_machine', 3, '{"capacityCubicFeet":5.0,"loadingType":"top_load"}'::jsonb),
    ('lg', 'WT8405CW', 'washing_machine', 3, '{"capacityCubicFeet":5.3,"loadingType":"top_load","maxSpinRpm":950,"widthInches":27}'::jsonb),
    ('samsung', 'WA45T3200AW', 'washing_machine', 3, '{"capacityCubicFeet":4.5,"finish":"White","loadingType":"top_load"}'::jsonb),
    ('whirlpool', 'WDT730HAMZ', 'dishwasher', 5, '{"controlLocation":"top","finish":"Fingerprint Resistant Stainless Steel","noiseDb":51,"thirdRack":true,"widthInches":24}'::jsonb),
    ('whirlpool', 'WRB329DMBM', 'refrigerator', 4, '{"capacityCubicFeet":18.7,"configuration":"bottom_freezer","finish":"Monochromatic Stainless Steel"}'::jsonb),
    ('whirlpool', 'WRS325SDHZ', 'refrigerator', 4, '{"capacityCubicFeet":24.55,"configuration":"side_by_side","counterDepth":false,"finish":"Fingerprint Resistant Stainless Steel","iceMaker":true,"waterDispenser":true,"widthInches":35.875}'::jsonb);

-- Guard against changes to the exported batch; rerunning after successful commit is safe.
DO $$
BEGIN
    IF (SELECT count(*) FROM catalog.retailer_listings
        WHERE last_run_id = 'one-time-100-priced-offers-20261202-v1') <> 84 THEN
        RAISE EXCEPTION 'Expected 84 legacy rows; export again before reconciling';
    END IF;
    IF EXISTS (
        SELECT 1 FROM smartcart_enrichment e
        WHERE e.expected_count <> (
            SELECT count(*) FROM catalog.retailer_listings l
            JOIN catalog.product_variants v ON v.id=l.variant_id
            WHERE l.last_run_id='one-time-100-priced-offers-20261202-v1'
              AND v.brand_key=e.brand_key AND v.model_key=e.model_key
              AND v.category=e.category
              AND l.category=v.category AND l.model=v.manufacturer_model
              AND l.extraction_method='manual_web_review'
              AND l.source_type IN ('scrape','manual')
              AND l.specifications IN ('{}'::jsonb,e.specs)
        )
    ) THEN
        RAISE EXCEPTION 'Identity, provenance, specification or row-count mismatch; no changes committed';
    END IF;
END $$;

UPDATE catalog.retailer_listings l
SET specifications=e.specs, source_type='manual', updated_at=now()
FROM catalog.product_variants v
JOIN smartcart_enrichment e
  ON e.brand_key=v.brand_key AND e.model_key=v.model_key AND e.category=v.category
WHERE l.variant_id=v.id
  AND l.last_run_id='one-time-100-priced-offers-20261202-v1'
  AND l.extraction_method='manual_web_review'
  AND (l.specifications IS DISTINCT FROM e.specs OR l.source_type <> 'manual');

-- Correct the administrative run-level provenance, including prior superseded manual runs.
UPDATE catalog.ingestion_runs
SET source_type='manual'
WHERE source='manual_web_review' AND source_type='scrape';

-- Both sources share the same API projection; freshness is independent of provenance.
-- Also remove source-type filters in repository migrations 002 and 003 BEFORE
-- the next loader deployment/execution, or they will restore the old views.
CREATE OR REPLACE VIEW catalog.fresh_retailer_offers AS
SELECT l.* FROM catalog.retailer_listings AS l
WHERE l.collected_at >= (now() - INTERVAL '48 hours');

CREATE OR REPLACE VIEW catalog.api_product_offers AS
SELECT l.id AS listing_id, l.variant_id, v.brand AS manufacturer,
       v.manufacturer_model, v.brand_key, v.model_key, v.category,
       l.retailer, l.source_listing_id, l.title, l.description,
       l.specifications, l.gtin, l.price_usd, l.currency, l.seller,
       l.product_condition, l.availability, l.source_url,
       l.extraction_method, l.collected_at,
       (l.collected_at >= now() - interval '48 hours') AS is_fresh
FROM catalog.retailer_listings l
JOIN catalog.product_variants v ON v.id=l.variant_id;

-- Assert all 84 targeted rows are represented and enriched.
DO $$
BEGIN
    IF (SELECT count(*) FROM catalog.retailer_listings
        WHERE last_run_id='one-time-100-priced-offers-20261202-v1'
          AND source_type='manual' AND specifications <> '{}'::jsonb) <> 84 THEN
        RAISE EXCEPTION 'Legacy enrichment failed';
    END IF;
END $$;

-- Review within the same transaction.
SELECT l.source_type, count(*) AS listings,
       count(DISTINCT l.variant_id) AS variants,
       count(*) FILTER (WHERE l.specifications='{}'::jsonb) AS empty_specs,
       count(*) FILTER (WHERE l.collected_at < now()-interval '48 hours') AS older_than_48h
FROM catalog.retailer_listings l GROUP BY l.source_type ORDER BY l.source_type;
SELECT count(*) AS api_visible_listings FROM catalog.api_product_offers;
-- PREVIEW ONLY. Replace this final statement with COMMIT after reviewing results.
ROLLBACK;
