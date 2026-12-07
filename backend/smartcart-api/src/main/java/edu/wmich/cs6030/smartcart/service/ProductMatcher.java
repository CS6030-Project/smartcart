package edu.wmich.cs6030.smartcart.service;

import edu.wmich.cs6030.smartcart.dto.ProductRequest;
import edu.wmich.cs6030.smartcart.model.CompareResponse;
import edu.wmich.cs6030.smartcart.model.CatalogOffer;

import java.net.URI;
import java.util.*;
import java.util.regex.Pattern;

/** Identity rules and weighted, category-specific specification comparison. */
public final class ProductMatcher {
    private ProductMatcher() {}

    public static final Set<String> CATEGORIES = Set.of("television", "refrigerator", "dishwasher", "washing_machine", "air_conditioner");
    public static final Set<String> RETAILERS = Set.of("abt", "abcwarehouse", "brandsmart", "electronicexpress", "pcrichard", "walmart", "bestbuy", "homedepot", "lowes", "nfm");
    private static final Map<String, String> BRAND_ALIASES = Map.ofEntries(
            Map.entry("lgelectronics", "lg"), Map.entry("lgstudio", "lg"), Map.entry("lgsignature", "lg"),
            Map.entry("generalelectric", "ge"), Map.entry("geappliances", "ge"), Map.entry("geprofile", "ge"),
            Map.entry("samsungelectronics", "samsung"), Map.entry("frigidairegallery", "frigidaire"),
            Map.entry("frigidaireprofessional", "frigidaire"));
    private static final Map<String, String> DOMAINS = Map.of(
            "abt.com", "abt", "abcwarehouse.com", "abcwarehouse", "brandsmartusa.com", "brandsmart",
            "electronicexpress.com", "electronicexpress", "pcrichard.com", "pcrichard", "walmart.com", "walmart",
            "bestbuy.com", "bestbuy", "homedepot.com", "homedepot", "lowes.com", "lowes", "nfm.com", "nfm");
    private static final Pattern NUMERIC = Pattern.compile("[0-9]+(?:\\.[0-9]+)?");
    private enum Kind { NUMBER, TEXT, FLAG }
    private record Rule(String key, String label, String unit, int weight, Kind kind,
                        double min, double max, double scale, double tolerance,
                        boolean essential, boolean hard, boolean identity) {}

    private static Rule n(String key, String label, String unit, int weight, double min, double max,
                          double scale, double tolerance, boolean essential, boolean hard, boolean identity) {
        return new Rule(key, label, unit, weight, Kind.NUMBER, min, max, scale, tolerance, essential, hard, identity);
    }
    private static Rule t(String key, String label, int weight, boolean essential, boolean hard, boolean identity) {
        return new Rule(key, label, null, weight, Kind.TEXT, 0, 0, 0, 0, essential, hard, identity);
    }
    private static Rule b(String key, String label, int weight, boolean hard) {
        return new Rule(key, label, null, weight, Kind.FLAG, 0, 0, 0, 0, false, hard, hard);
    }

    // Weights sum to 100 per category. Scale is the numeric distance at which similarity reaches zero.
    private static final Map<String, List<Rule>> RULES = Map.of(
        "television", List.of(
            n("screenInches", "Screen size", "in", 30, 20, 120, 20, .5, true, false, true),
            t("displayType", "Display technology", 25, true, false, true),
            t("resolution", "Resolution", 20, true, false, true),
            n("nativeRefreshHz", "Native refresh rate", "Hz", 12, 24, 240, 120, 0, false, false, false),
            n("hdmiPorts", "HDMI ports", null, 5, 1, 8, 4, 0, false, false, false),
            t("operatingSystem", "Operating system", 5, false, false, false),
            n("maxVrrHz", "Maximum VRR", "Hz", 3, 24, 300, 120, 0, false, false, false)),
        "refrigerator", List.of(
            t("configuration", "Door configuration", 30, true, true, true),
            n("capacityCubicFeet", "Capacity", "cu ft", 30, 8, 40, 8, .15, true, false, true),
            n("widthInches", "Width", "in", 15, 18, 48, 8, .5, false, false, true),
            b("counterDepth", "Counter depth", 10, true), b("iceMaker", "Ice maker", 5, false),
            b("waterDispenser", "Water dispenser", 5, false), t("finish", "Finish", 5, false, false, true)),
        "dishwasher", List.of(
            n("widthInches", "Width", "in", 35, 17, 25, 6, .5, true, true, true),
            n("noiseDb", "Noise level", "dBA", 25, 35, 70, 18, 0, true, false, true),
            t("controlLocation", "Control location", 10, false, false, false), b("thirdRack", "Third rack", 10, false),
            t("tubMaterial", "Tub material", 10, false, false, false),
            n("placeSettings", "Place settings", null, 5, 4, 20, 8, 0, false, false, false),
            t("finish", "Finish", 5, false, false, true)),
        "washing_machine", List.of(
            t("loadingType", "Loading type", 30, true, true, true),
            n("capacityCubicFeet", "Capacity", "cu ft", 30, 1, 7, 2, .1, true, false, true),
            n("widthInches", "Width", "in", 15, 18, 48, 6, .5, false, false, true),
            n("maxSpinRpm", "Maximum spin speed", "RPM", 10, 300, 2000, 1000, 0, false, false, false),
            n("washCycles", "Wash cycles", null, 5, 1, 50, 15, 0, false, false, false),
            b("steam", "Steam", 5, false), t("finish", "Finish", 5, false, false, true)),
        "air_conditioner", List.of(
            t("equipmentType", "Equipment type", 30, true, true, true),
            n("coolingBtu", "Cooling capacity", "BTU/h", 30, 4000, 36000, 8000, 0, true, false, true),
            n("voltage", "Voltage", "V", 15, 100, 250, 150, 0, false, true, true),
            n("coverageSqFt", "Coverage area", "sq ft", 10, 50, 2000, 600, 0, false, false, false),
            n("ceer", "CEER", null, 5, 5, 30, 10, .1, false, false, false),
            n("eer", "EER", null, 5, 5, 30, 10, .1, false, false, false),
            b("heating", "Heating", 3, false), t("finish", "Finish", 2, false, false, true)));

    public static String brandKey(String brand) {
        String key = brand == null ? "" : brand.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]", "");
        return BRAND_ALIASES.getOrDefault(key, key);
    }
    public static String modelKey(String model) {
        return model == null ? "" : model.toUpperCase(Locale.ROOT).replaceAll("[^A-Z0-9]", "");
    }
    static String token(String s) {
        return s == null ? "" : s.trim().toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]", "");
    }
    static String category(String value) {
        if (value == null || value.isBlank()) return null;
        return switch (token(value)) {
            case "tv", "tvs", "television", "televisions" -> "television";
            case "fridge", "fridges", "refrigerator", "refrigerators" -> "refrigerator";
            case "dishwasher", "dishwashers" -> "dishwasher";
            case "washer", "washers", "washingmachine", "washingmachines" -> "washing_machine";
            case "ac", "airconditioner", "airconditioners" -> "air_conditioner";
            default -> throw new IllegalArgumentException("Unsupported category");
        };
    }
    static String text(String v, int max) {
        if (v == null || v.isBlank()) return null;
        if (v.length() > max || v.codePoints().anyMatch(Character::isISOControl))
            throw new IllegalArgumentException("Invalid text field");
        return v.strip();
    }
    static String gtin(String raw) {
        if (raw == null || raw.isBlank()) return null;
        String s = raw.strip();
        if (!s.matches("[0-9]{8}|[0-9]{12}|[0-9]{13}|[0-9]{14}") || s.chars().allMatch(c -> c == '0'))
            throw new IllegalArgumentException("Invalid GTIN");
        int sum = 0;
        for (int i = s.length() - 2, k = 0; i >= 0; i--, k++) sum += (s.charAt(i) - '0') * (k % 2 == 0 ? 3 : 1);
        if ((10 - sum % 10) % 10 != s.charAt(s.length()-1) - '0') throw new IllegalArgumentException("Invalid GTIN check digit");
        return "0".repeat(14 - s.length()) + s;
    }
    static String validGtin(String raw) {
        try { return gtin(raw); } catch (IllegalArgumentException e) { return null; }
    }
    static boolean safeUrl(String url) {
        if (url == null || url.length() > 4096) return false;
        try {
            URI u = URI.create(url);
            return "https".equalsIgnoreCase(u.getScheme()) && u.getHost() != null && u.getUserInfo() == null
                    && (u.getPort() == -1 || u.getPort() == 443);
        } catch (IllegalArgumentException e) { return false; }
    }
    static String retailerForUrl(String url) {
        if (!safeUrl(url)) return null;
        String host = URI.create(url).getHost().toLowerCase(Locale.ROOT);
        return DOMAINS.entrySet().stream().filter(e -> host.equals(e.getKey()) || host.endsWith("." + e.getKey()))
                .map(Map.Entry::getValue).findFirst().orElse(null);
    }
    static String retailerKey(String retailer) {
        if (retailer == null) return null;
        String key = token(retailer);
        return switch (key) {
            case "pcrichardandson", "pcrichardson" -> "pcrichard";
            case "brandsmartusa" -> "brandsmart";
            case "nebraskafurnituremart" -> "nfm";
            default -> key;
        };
    }
    public static ProductRequest normalize(ProductRequest p) {
        if (p == null) throw new IllegalArgumentException("product is required");
        String brand = text(p.brand(), 120), model = text(p.model(), 120), url = text(p.url(), 4096);
        if ((brand != null && brandKey(brand).isEmpty()) || (model != null && modelKey(model).isEmpty()))
            throw new IllegalArgumentException("Invalid manufacturer or model");
        String gtin = gtin(p.gtin());
        if (url != null && !safeUrl(url)) throw new IllegalArgumentException("url must be a valid HTTPS URL");
        if ((brand == null || model == null) && gtin == null && url == null)
            throw new IllegalArgumentException("Provide brand and model, a GTIN, or a product URL");
        String category = category(p.category());
        String retailer = retailerKey(text(p.retailer(), 80));
        String inferred = retailerForUrl(url);
        if (retailer != null && retailer.isBlank()) throw new IllegalArgumentException("Invalid retailer");
        if (retailer != null && inferred != null && !retailer.equals(inferred)) throw new IllegalArgumentException("Retailer does not match URL");
        if (retailer == null) retailer = inferred;
        String currency = p.currency() == null ? "USD" : p.currency().strip().toUpperCase(Locale.ROOT);
        if (!"USD".equals(currency)) throw new IllegalArgumentException("Only USD is supported");
        if (p.price() != null && (p.price().signum() <= 0 || p.price().compareTo(java.math.BigDecimal.valueOf(10_000_000)) >= 0 || p.price().scale() > 2))
            throw new IllegalArgumentException("Invalid price; expected positive USD amount with at most two decimals");
        Map<String, Object> specs = p.specifications() == null ? Map.of() : p.specifications();
        if (specs.size() > 40) throw new IllegalArgumentException("Too many specification fields");
        for (var e : specs.entrySet()) {
            if (e.getKey() == null || e.getKey().length() > 60 || (e.getValue() != null && !(e.getValue() instanceof Number || e.getValue() instanceof Boolean || e.getValue() instanceof String))
                    || (e.getValue() instanceof String s && s.length() > 160))
                throw new IllegalArgumentException("Specifications must contain scalar values");
        }
        return new ProductRequest(retailer, url, brand, model, category, p.price(), currency,
                category == null ? specs : cleanSpecs(category, specs), gtin, text(p.title(), 500),
                text(p.availability(),80), text(p.condition(),80), text(p.seller(),160));
    }

    static Map<String, Object> cleanSpecs(String category, Map<String, Object> raw) {
        Map<String, Object> cleaned = new LinkedHashMap<>();
        if (raw == null || category == null) return cleaned;
        for (Rule rule : RULES.getOrDefault(category, List.of())) {
            Object v = normalized(rule, raw.get(rule.key));
            if (v != null) cleaned.put(rule.key, v);
        }
        // Preserve comparable optional TV finish for display/identity without changing score weights.
        if ("television".equals(category) && raw.get("finish") instanceof String s && !s.isBlank() && s.length() <= 80)
            cleaned.put("finish", s.strip());
        if ("air_conditioner".equals(category) && raw.get("coolingBtuBasis") instanceof String s) {
            String basis = token(s);
            if (Set.of("sacc", "doe", "ashrae").contains(basis)) cleaned.put("coolingBtuBasis", basis.equals("doe") ? "SACC" : basis.toUpperCase(Locale.ROOT));
        }
        return cleaned;
    }

    private static Object normalized(Rule rule, Object raw) {
        if (raw == null) return null;
        return switch (rule.kind) {
            case NUMBER -> {
                double val;
                try {
                    if (raw instanceof Number number) val = number.doubleValue();
                    else if (raw instanceof String s && NUMERIC.matcher(s.strip()).matches()) val = Double.parseDouble(s.strip());
                    else yield null;
                } catch (NumberFormatException e) { yield null; }
                if (!Double.isFinite(val) || val < rule.min || val > rule.max) yield null;
                if (val == Math.rint(val)) yield (int) val;
                yield val;
            }
            case FLAG -> {
                if (raw instanceof Boolean b) yield b;
                if (raw instanceof String s) {
                    if (s.equalsIgnoreCase("true") || s.equalsIgnoreCase("yes")) yield true;
                    if (s.equalsIgnoreCase("false") || s.equalsIgnoreCase("no")) yield false;
                }
                yield null;
            }
            case TEXT -> raw instanceof String s && !s.isBlank() && s.length() <= 100 && !Set.of("unknown", "na", "notavailable", "unspecified").contains(token(s)) ? canonicalText(rule.key, s) : null;
        };
    }
    private static String canonicalText(String key, String s) {
        String v = token(s);
        return switch (key) {
            case "configuration" -> switch (v) { case "sidebyside" -> "side_by_side"; case "frenchdoor" -> "french_door"; case "topfreezer" -> "top_freezer"; case "bottomfreezer" -> "bottom_freezer"; default -> null; };
            case "loadingType" -> switch (v) { case "frontload", "frontloading" -> "front_load"; case "topload", "toploading" -> "top_load"; default -> null; };
            case "equipmentType" -> switch (v) { case "window" -> "window"; case "portable" -> "portable"; case "throughwall", "throughthewall", "wall" -> "through_wall"; default -> null; };
            case "displayType" -> switch (v) { case "oled", "qdoled" -> "OLED"; case "miniled" -> "Mini LED"; case "qled" -> "QLED"; case "qned" -> "QNED"; case "led", "lcd" -> "LED"; default -> null; };
            case "resolution" -> switch (v) { case "4k", "uhd", "2160p", "3840x2160" -> "4K"; case "8k", "7680x4320" -> "8K"; case "1080p", "fullhd", "1920x1080" -> "1080p"; default -> null; };
            case "controlLocation" -> switch (v) { case "top", "topcontrol" -> "top"; case "front", "frontcontrol" -> "front"; default -> null; };
            case "tubMaterial" -> switch (v) { case "stainlesssteel" -> "stainless_steel"; case "plastic" -> "plastic"; default -> null; };
            default -> s.strip();
        };
    }

    private static boolean same(Object a, Object b) {
        if (a instanceof Number x && b instanceof Number y) return Double.compare(x.doubleValue(), y.doubleValue()) == 0;
        if (a instanceof String x && b instanceof String y) return token(x).equals(token(y));
        return Objects.equals(a, b);
    }
    private static String finishFamily(Object x) {
        String s = token(String.valueOf(x));
        if (s.contains("black")) return "black";
        if (s.contains("stainless")) return "stainless";
        return s;
    }
    private static boolean compatibleVoltage(Object a, Object b) {
        int x = ((Number)a).intValue(), y = ((Number)b).intValue();
        return x == y || (Set.of(115, 120).contains(x) && Set.of(115, 120).contains(y))
                || (Set.of(230, 240).contains(x) && Set.of(230, 240).contains(y));
    }
    private static boolean close(Rule r, Object a, Object b) {
        if (same(a,b)) return true;
        if ("voltage".equals(r.key)) return compatibleVoltage(a,b);
        if (a instanceof Number x && b instanceof Number y) return Math.abs(x.doubleValue()-y.doubleValue()) <= r.tolerance + 1e-9;
        return false;
    }
    static boolean portable(Map<String,Object> s) { return "portable".equals(s.get("equipmentType")); }
    static boolean coolingBasisComparable(Map<String,Object> a, Map<String,Object> b) {
        if (!portable(a) && !portable(b)) return true;
        return a.get("coolingBtuBasis") != null && same(a.get("coolingBtuBasis"), b.get("coolingBtuBasis"));
    }

    /** Reconcile observations without majority voting away a conflicting manufacturer attribute. */
    public record Consensus(Map<String,Object> specifications, List<String> conflicts) {}
    static Consensus consensus(String category, List<CatalogOffer> offers) {
        Map<String, List<Object>> observed = new LinkedHashMap<>();
        for (CatalogOffer offer : offers) cleanSpecs(category, offer.specifications()).forEach((k,v) -> observed.computeIfAbsent(k, ignored -> new ArrayList<>()).add(v));
        Map<String,Object> values = new LinkedHashMap<>(); List<String> conflicts = new ArrayList<>();
        observed.forEach((key,list) -> {
            Rule rule = RULES.getOrDefault(category,List.of()).stream().filter(r -> r.key.equals(key)).findFirst().orElse(null);
            Object first = list.getFirst();
            boolean consistent = list.stream().allMatch(a -> list.stream().allMatch(b -> rule == null ? same(a,b) : close(rule,a,b)));
            // A voltage label difference is electrically compatible, not necessarily the same nameplate rating.
            if ("voltage".equals(key) && list.stream().anyMatch(a -> !same(first,a))) consistent = false;
            if (consistent) values.put(key, first);
            else if ("finish".equals(key) && list.stream().allMatch(a -> finishFamily(a).equals(finishFamily(first))))
                values.put(key, list.stream().map(String::valueOf).sorted(Comparator.comparingInt(String::length).reversed().thenComparing(Comparator.naturalOrder())).findFirst().orElseThrow());
            else conflicts.add(key);
        });
        // These fields are explicitly reviewed at variant level, not inferred from provenance.
        Map<String,Object> verified = offers.isEmpty()?Map.of():cleanSpecs(category,offers.getFirst().verifiedSpecifications());
        values.putAll(verified);
        conflicts.removeAll(verified.keySet());
        return new Consensus(Map.copyOf(values), List.copyOf(conflicts));
    }

    static boolean identityConflict(String category, Map<String,Object> a, Map<String,Object> b) {
        if (category == null) return false;
        for (Rule r : RULES.getOrDefault(category,List.of())) {
            Object x = a.get(r.key), y = b.get(r.key);
            if (!r.identity || x == null || y == null) continue;
            if ("coolingBtu".equals(r.key) && !coolingBasisComparable(a,b)) continue;
            if ("finish".equals(r.key)) { if (!finishFamily(x).equals(finishFamily(y))) return true; }
            else if (!close(r,x,y)) return true;
        }
        Object x = a.get("finish"), y = b.get("finish");
        return x != null && y != null && !finishFamily(x).equals(finishFamily(y));
    }

    public record Similarity(boolean eligible, double score, double coverage,
                             List<CompareResponse.Difference> differences, List<String> reasons) {}
    public static Similarity compare(String category, Map<String,Object> left, Map<String,Object> right) {
        Map<String,Object> a = cleanSpecs(category,left), b = cleanSpecs(category,right);
        if (category == null || !CATEGORIES.contains(category)) return new Similarity(false,0,0,List.of(),List.of("Unsupported category"));
        List<CompareResponse.Difference> differences = new ArrayList<>(); List<String> reasons = new ArrayList<>();
        double weighted = 0, known = 0; boolean essential = true, compatible = true; int sameCount = 0, changed = 0;
        for (Rule r : RULES.get(category)) {
            Object x = a.get(r.key), y = b.get(r.key);
            boolean comparable = x != null && y != null;
            if ("coolingBtu".equals(r.key) && comparable && !coolingBasisComparable(a,b)) {
                comparable = false; reasons.add("Portable AC cooling rating basis is not established as comparable");
            }
            if (!comparable) {
                if (r.essential) essential = false;
                if (r.hard) reasons.add(r.label + " compatibility is unverified");
                if (x != null || y != null || r.essential || r.hard)
                    differences.add(new CompareResponse.Difference(r.key,r.label,r.unit,x,y,"UNKNOWN",null));
                continue;
            }
            known += r.weight;
            boolean exact = same(x,y), near = close(r,x,y);
            Double delta = x instanceof Number p && y instanceof Number q ? Math.round((q.doubleValue()-p.doubleValue())*10000d)/10000d : null;
            double similarity;
            if (near) similarity = 1;
            else if (delta != null) similarity = Math.max(0,1-Math.abs(delta)/r.scale);
            else similarity = 0;
            weighted += r.weight * similarity;
            if (exact) sameCount++; else changed++;
            if (r.hard && !("widthInches".equals(r.key) ? Math.abs(delta) <= 1 : near)) {
                compatible = false; reasons.add("Incompatible " + r.label.toLowerCase(Locale.ROOT));
            }
            differences.add(new CompareResponse.Difference(r.key,r.label,r.unit,x,y,exact?"SAME":near?"CLOSE":"DIFFERENT",delta));
        }
        double score = known == 0 ? 0 : weighted/known, coverage = known/100d;
        if (!essential) reasons.add("Essential comparable specifications are missing");
        if (coverage < .50) reasons.add("Less than half of weighted attributes can be compared");
        if (score < .65) reasons.add("Specification similarity is below 65%");
        reasons.add(sameCount + " matching and " + changed + " differing observed specifications");
        return new Similarity(essential && compatible && coverage >= .50 && score >= .65, score, coverage,
                List.copyOf(differences), List.copyOf(reasons));
    }
}
