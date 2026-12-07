package edu.wmich.cs6030.smartcart.service;

import edu.wmich.cs6030.smartcart.repository.CandidateProductService;
import edu.wmich.cs6030.smartcart.dto.ProductRequest;
import edu.wmich.cs6030.smartcart.dto.CompareRequest;
import edu.wmich.cs6030.smartcart.model.CompareResponse;
import edu.wmich.cs6030.smartcart.model.CatalogOffer;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.util.*;
import java.util.stream.Collectors;
import java.util.function.Function;

import static edu.wmich.cs6030.smartcart.model.CompareResponse.*;

/** Resolve identity, enrich from compatible observations, rank, and paginate. */
public final class MatchingService {
    private final CandidateProductService catalog;
    private final Clock clock;
    public MatchingService(CandidateProductService catalog) { this(catalog, Clock.systemUTC()); }
    MatchingService(CandidateProductService catalog, Clock clock) { this.catalog = catalog; this.clock = clock; }

    private record Variant(long id, String brand, String model, String category, List<CatalogOffer> offers,
                           Set<String> gtins, ProductMatcher.Consensus consensus) {}
    private record Ranked(SimilarProduct product, double rank, CatalogOffer offer) {}

    public record Timing(long databaseMs,long matchingMs) {}
    public CompareResponse compare(CompareRequest request) { return compare(request,ignored -> {}); }
    public CompareResponse compare(CompareRequest request,java.util.function.Consumer<Timing> telemetry) {
        long start=System.nanoTime();
        return compareInternal(request,telemetry,start);
    }
    private CompareResponse compareInternal(CompareRequest request,java.util.function.Consumer<Timing> telemetry,long start) {
        if (request == null) throw new IllegalArgumentException("Request body is required");
        ProductRequest p = ProductMatcher.normalize(request.product());
        var exactWindow = request.exactWindow(); var similarWindow = request.similarWindow();
        exactWindow.validate(); similarWindow.validate();
        String sortExact = sort(request.sortExact(),Set.of("RECOMMENDED","PRICE"));
        String sortSimilar = sort(request.sortSimilar(),Set.of("RECOMMENDED","SIMILARITY","PRICE"));
        Instant now = clock.instant();
        List<CatalogOffer> rows = catalog.findCandidates(p).stream()
                .filter(o -> o.variantId() > 0 && ProductMatcher.CATEGORIES.contains(o.category()))
                .filter(MatchingService::eligibleCondition)
                .filter(o -> ProductMatcher.safeUrl(o.url())).toList();
        long dbEnd=System.nanoTime();
        try {
        List<Variant> variants = variants(rows);
        List<String> warnings = new ArrayList<>();
        List<Variant> identity = variants.stream().filter(v -> identityCandidate(p,v)).toList();
        // A known URL must not contradict the submitted identity. GTIN and model cannot override a conflict.
        boolean contradiction = identity.stream().anyMatch(v -> (hasUrl(p,v) || p.gtin()!=null && v.gtins().contains(p.gtin())) && !compatibleIdentity(p,v));
        List<Variant> matches = identity.stream().filter(v -> compatibleIdentity(p,v)).toList();
        if (contradiction || (matches.isEmpty() && !identity.isEmpty())) {
            return empty("CONFLICTING_IDENTITY", source(p,null,null,now,Map.of(),null), exactWindow,similarWindow,
                    List.of("Submitted product identity conflicts with catalog evidence"));
        }
        // A known page URL can disambiguate category if no conflicting identifier is present.
        List<Variant> urlMatches = matches.stream().filter(v -> hasUrl(p,v)).toList();
        if (!urlMatches.isEmpty()) matches = urlMatches;
        if (matches.size() > 1) return empty("AMBIGUOUS_IDENTITY",source(p,null,null,now,Map.of(),null),exactWindow,similarWindow,
                List.of("More than one catalog variant matches; supply category or exact product URL"));
        Variant resolved = matches.isEmpty() ? null : matches.getFirst();
        if (resolved != null && p.url()!=null && p.gtin()!=null && resolved.offers().stream().anyMatch(o ->
                p.url().equals(o.url()) && ProductMatcher.validGtin(o.gtin())!=null && !p.gtin().equals(ProductMatcher.validGtin(o.gtin())))) {
            return empty("CONFLICTING_IDENTITY",source(p,null,null,now,Map.of(),null),exactWindow,similarWindow,List.of("Submitted GTIN contradicts the known page offer"));
        }
        if (resolved != null && resolved.gtins().size()>1) {
            if (p.gtin()==null) return empty("AMBIGUOUS_IDENTITY",source(p,null,null,now,Map.of(),null),exactWindow,similarWindow,
                    List.of("Catalog variant has conflicting GTINs; supply the verified product GTIN"));
            List<CatalogOffer> selected = resolved.offers().stream().filter(o -> p.gtin().equals(ProductMatcher.validGtin(o.gtin()))).toList();
            if (selected.isEmpty()) return empty("CONFLICTING_IDENTITY",source(p,null,null,now,Map.of(),null),exactWindow,similarWindow,List.of("GTIN is not corroborated"));
            resolved = variants(selected).getFirst();
            warnings.add("Only observations corroborated by the submitted GTIN are used");
        }
        String category = resolved == null ? p.category() : resolved.category();
        Map<String,Object> observed = ProductMatcher.cleanSpecs(category,p.specifications());
        Map<String,Object> sourceSpecs = new LinkedHashMap<>();
        if (resolved != null) {
            if (ProductMatcher.identityConflict(category,observed,resolved.consensus().specifications()))
                return empty("CONFLICTING_IDENTITY",source(p,resolved,null,now,observed,null),exactWindow,similarWindow,
                        List.of("Submitted specifications contradict the identified product"));
            sourceSpecs.putAll(resolved.consensus().specifications());
            if (!resolved.consensus().conflicts().isEmpty()) warnings.add("Conflicting catalog attributes omitted unless supplied by the current page: " + String.join(", ", resolved.consensus().conflicts()));
            if (resolved.gtins().size()>1) warnings.add("Catalog variant has conflicting GTINs; uncorroborated exact offers excluded");
        }
        observed.forEach(sourceSpecs::putIfAbsent);
        CatalogOffer current = currentOffer(p,resolved);
        String sourceGtin = p.gtin() != null ? p.gtin() : resolved != null && resolved.gtins().size()==1 ? resolved.gtins().iterator().next() : null;
        SourceProduct source = source(p,resolved,current,now,sourceSpecs,sourceGtin);
        List<ExactMatch> exact = new ArrayList<>();
        if (resolved != null) {
            // Filter contradictory observations and the current offer, then consolidate identical seller offers.
            Variant sourceVariant = resolved;
            List<CatalogOffer> offers = resolved.offers().stream()
                    .filter(o -> exactEvidence(sourceVariant,o,sourceGtin,sourceSpecs))
                    .filter(o -> !sameCurrent(p,current,o))
                    .sorted(sortExact.equals("PRICE")?priceOrder():offerOrder()).toList();
            for (CatalogOffer o : deduplicate(offers)) {
                List<String> reasons = new ArrayList<>(List.of("Same canonical manufacturer model and category"));
                if (sourceGtin != null && sourceGtin.equals(ProductMatcher.validGtin(o.gtin()))) reasons.add("Matching validated GTIN");
                if (!o.fresh()) reasons.add("Historical price observation; verify at retailer");
                exact.add(new ExactMatch(o.variantId(),o.brand(),o.model(),o.category(),o.title(),"EXACT",
                        offer(o,source),Map.copyOf(sourceSpecs),List.copyOf(reasons)));
            }
        }
        List<Ranked> ranked = new ArrayList<>();
        if (category != null && !sourceSpecs.isEmpty()) {
            for (Variant v : variants) {
                if (!category.equals(v.category()) || resolved != null && resolved.id()==v.id()) continue;
                // Never call a second record of the same submitted identifier a similar product.
                if (sameModel(p,v) || resolved!=null && sameVariantIdentity(resolved,v) || sourceGtin!=null && v.gtins().contains(sourceGtin) || v.gtins().size()>1) continue;
                Map<String,Object> specs = v.consensus().specifications();
                ProductMatcher.Similarity s = ProductMatcher.compare(category,sourceSpecs,specs);
                if (!s.eligible()) continue;
                List<CatalogOffer> available = deduplicate(v.offers().stream().filter(o -> !unavailable(o))
                        .filter(o -> !ProductMatcher.identityConflict(category,specs,correctedSpecs(o)))
                        .sorted(sortSimilar.equals("PRICE")?priceOrder():offerOrder()).toList());
                if (available.isEmpty()) continue;
                CatalogOffer best = available.getFirst();
                List<String> reasons = new ArrayList<>(s.reasons());
                if (!v.consensus().conflicts().isEmpty()) reasons.add("Conflicting attributes omitted: " + String.join(", ",v.consensus().conflicts()));
                if (!best.fresh()) reasons.add("Historical price observation; verify at retailer");
                SimilarProduct item = new SimilarProduct(v.id(),v.brand(),v.model(),category,best.title(),"SIMILAR",
                        round(s.score()*100),round(s.coverage()*100),offer(best,source),available.size(),specs,s.differences(),List.copyOf(reasons));
                double relevance=s.score()*(.4+.6*s.coverage());
                // Neutral contribution when price comparison is unavailable, rather than rewarding missing data.
                double value=.5;
                if (item.bestOffer().priceDifference()!=null && source.price().signum()>0)
                    value=Math.max(0,Math.min(1,.5-item.bestOffer().priceDifference().doubleValue()/source.price().doubleValue()));
                double rank=source.priceFresh()? .85*relevance+.15*value : relevance;
                ranked.add(new Ranked(item,rank,best));
            }
        }
        Comparator<Ranked> recommendation=Comparator.comparingDouble(Ranked::rank).reversed();
        if (sortSimilar.equals("PRICE")) recommendation=Comparator.comparing(Ranked::offer,priceOrder());
        else if (sortSimilar.equals("SIMILARITY")) recommendation=Comparator.comparingDouble((Ranked x)->x.product().similarityScore()*(.4+.6*x.product().evidenceCoverage()/100)).reversed();
        ranked.sort(recommendation.thenComparing(Ranked::offer,offerOrder()).thenComparingLong(x -> x.product().variantId()));
        Set<String> alternativeKeys=new HashSet<>(), alternativeGtins=new HashSet<>();
        List<SimilarProduct> similar=new ArrayList<>();
        Map<Long,Variant> byId=variants.stream().collect(Collectors.toMap(Variant::id,Function.identity()));
        for (Ranked x:ranked) {
            Variant v=byId.get(x.product().variantId());
            String key=ProductMatcher.brandKey(v.brand())+"|"+ProductMatcher.modelKey(v.model())+"|"+v.category();
            if (alternativeKeys.contains(key)||v.gtins().stream().anyMatch(alternativeGtins::contains)) continue;
            alternativeKeys.add(key); alternativeGtins.addAll(v.gtins()); similar.add(x.product());
        }
        if (source.price()!=null && !source.priceFresh()) warnings.add("Source price is historical; savings are not calculated");
        if (sourceSpecs.isEmpty()) warnings.add("No comparable source specifications found");
        else if (similar.isEmpty()) warnings.add("No alternative passed compatibility, similarity and evidence requirements");
        String status = resolved != null ? "RESOLVED" : category != null && !sourceSpecs.isEmpty() ? "UNLISTED" : "NOT_FOUND";
        return new CompareResponse(status,source,Page.of(exact,exactWindow),Page.of(similar,similarWindow),List.copyOf(warnings));
        } finally { telemetry.accept(new Timing((dbEnd-start)/1_000_000,(System.nanoTime()-dbEnd)/1_000_000)); }
    }

    private static CompareResponse empty(String status, SourceProduct source, CompareRequest.Window exact, CompareRequest.Window similar,List<String> warnings) {
        return new CompareResponse(status,source,Page.of(List.of(),exact),Page.of(List.of(),similar),warnings);
    }
    private static List<Variant> variants(List<CatalogOffer> rows) {
        Map<Long,List<CatalogOffer>> groups = rows.stream().sorted(Comparator.comparingLong(CatalogOffer::listingId))
                .collect(Collectors.groupingBy(CatalogOffer::variantId,TreeMap::new,Collectors.toList()));
        return groups.entrySet().stream().map(entry -> {
            List<CatalogOffer> group = entry.getValue(); CatalogOffer first = group.getFirst();
            Set<String> gtins = group.stream().map(o -> ProductMatcher.validGtin(o.gtin())).filter(Objects::nonNull).collect(Collectors.toCollection(TreeSet::new));
            return new Variant(entry.getKey(),first.brand(),first.model(),first.category(),group,gtins,ProductMatcher.consensus(first.category(),group));
        }).toList();
    }
    private static String sort(String value,Set<String> options) {
        if(value==null) return "RECOMMENDED";
        String normalized=value.toUpperCase(Locale.ROOT);
        if(!options.contains(normalized)) throw new IllegalArgumentException("Unsupported sort option");
        return normalized;
    }
    private static boolean sameVariantIdentity(Variant a,Variant b) {
        return a.category().equals(b.category()) && (ProductMatcher.brandKey(a.brand()).equals(ProductMatcher.brandKey(b.brand())) && ProductMatcher.modelKey(a.model()).equals(ProductMatcher.modelKey(b.model())) || !Collections.disjoint(a.gtins(),b.gtins()));
    }
    private static boolean sameModel(ProductRequest p, Variant v) {
        return p.brand()!=null && p.model()!=null && ProductMatcher.brandKey(p.brand()).equals(ProductMatcher.brandKey(v.brand()))
                && ProductMatcher.modelKey(p.model()).equals(ProductMatcher.modelKey(v.model()));
    }
    private static boolean hasUrl(ProductRequest p, Variant v) { return p.url()!=null && v.offers().stream().anyMatch(o -> p.url().equals(o.url())); }
    private static boolean identityCandidate(ProductRequest p, Variant v) { return sameModel(p,v) || hasUrl(p,v) || p.gtin()!=null && v.gtins().contains(p.gtin()); }
    private static boolean compatibleIdentity(ProductRequest p, Variant v) {
        return (p.category()==null || p.category().equals(v.category()))
                && (p.brand()==null || ProductMatcher.brandKey(p.brand()).equals(ProductMatcher.brandKey(v.brand())))
                && (p.model()==null || ProductMatcher.modelKey(p.model()).equals(ProductMatcher.modelKey(v.model())))
                && (p.gtin()==null || v.gtins().isEmpty() || v.gtins().contains(p.gtin()));
    }
    private static boolean exactEvidence(Variant v,CatalogOffer o,String gtin,Map<String,Object> specs) {
        String other = ProductMatcher.validGtin(o.gtin());
        if (v.gtins().size()>1 && (gtin==null || !gtin.equals(other))) return false;
        if (gtin!=null && other!=null && !gtin.equals(other)) return false;
        Map<String,Object> observed=new LinkedHashMap<>(ProductMatcher.cleanSpecs(v.category(),o.specifications()));
        // A reviewed correction for this same manufacturer variant supersedes the erroneous observation.
        observed.putAll(ProductMatcher.cleanSpecs(v.category(),o.verifiedSpecifications()));
        return !ProductMatcher.identityConflict(v.category(),specs,observed);
    }
    private static CatalogOffer currentOffer(ProductRequest p, Variant v) {
        if (v==null) return null;
        if (p.url()!=null) return v.offers().stream().filter(o -> p.url().equals(o.url())).findFirst().orElse(null);
        if (p.retailer()==null) return null;
        List<CatalogOffer> options = v.offers().stream().filter(o -> p.retailer().equals(o.retailer())).toList();
        return options.size()==1 ? options.getFirst() : null;
    }
    private static boolean sameCurrent(ProductRequest p,CatalogOffer current,CatalogOffer o) {
        if (current!=null && current.listingId()==o.listingId() || p.url()!=null && p.url().equals(o.url())) return true;
        if (p.retailer()==null || !p.retailer().equals(o.retailer())) return false;
        // Only include a same-retailer exact offer if distinct seller is positively established.
        return current==null || ProductMatcher.token(current.seller()).isEmpty() || ProductMatcher.token(o.seller()).isEmpty()
                || ProductMatcher.token(current.seller()).equals(ProductMatcher.token(o.seller()));
    }
    private static boolean eligibleCondition(CatalogOffer o) {
        return Set.of("", "new", "unknown").contains(ProductMatcher.token(o.condition()));
    }
    private static boolean unavailable(CatalogOffer o) {
        return Set.of("outofstock","soldout","discontinued","unavailable").contains(ProductMatcher.token(o.availability()));
    }
    private static int availability(CatalogOffer o) {
        String s = ProductMatcher.token(o.availability());
        if (unavailable(o)) return 3;
        if (Set.of("instock","limitedavailability","available","onlineonly").contains(s)) return 0;
        if (Set.of("preorder","presale","backorder").contains(s)) return 2;
        return 1;
    }
    private static boolean priced(CatalogOffer o) { return o.price()!=null && o.price().signum()>0 && "USD".equalsIgnoreCase(o.currency()); }
    private static Comparator<CatalogOffer> offerOrder() {
        return Comparator.comparingInt((CatalogOffer o) -> unavailable(o)?4:o.fresh() && priced(o)?0:o.fresh()?1:priced(o)?2:3)
                .thenComparingInt(MatchingService::availability)
                .thenComparing(o -> priced(o)?o.price():null,Comparator.nullsLast(Comparator.naturalOrder()))
                .thenComparing(CatalogOffer::observedAt,Comparator.nullsLast(Comparator.reverseOrder()))
                .thenComparing(CatalogOffer::retailer).thenComparingLong(CatalogOffer::listingId);
    }
    private static List<CatalogOffer> deduplicate(List<CatalogOffer> sorted) {
        // Keep distinct verified sellers; avoid duplicate pages for one retailer/seller/condition.
        Map<String,CatalogOffer> unique = new LinkedHashMap<>();
        for (CatalogOffer o : sorted) {
            String seller = ProductMatcher.token(o.seller());
            String condition = ProductMatcher.token(o.condition());
            unique.putIfAbsent(o.retailer()+"|"+seller+"|"+condition,o);
        }
        return List.copyOf(unique.values());
    }
    private static SourceProduct source(ProductRequest p,Variant v,CatalogOffer current,Instant now,Map<String,Object> specs,String gtin) {
        BigDecimal price = p.price()!=null?p.price():current!=null&&priced(current)?current.price():null;
        boolean pagePrice = p.price()!=null;
        return new SourceProduct(v==null?null:v.id(),v==null?p.brand():v.brand(),v==null?p.model():v.model(),v==null?p.category():v.category(),
                p.retailer()!=null?p.retailer():current==null?null:current.retailer(),p.title()!=null?p.title():current==null?v==null?null:v.offers().getFirst().title():current.title(),
                p.url()!=null?p.url():current==null?null:current.url(),gtin==null?p.gtin():gtin,
                p.availability()!=null?p.availability():current==null?"unknown":current.availability(),
                p.condition()!=null?p.condition():current==null?"unknown":current.condition(),
                p.seller()!=null?p.seller():current==null?null:current.seller(),price,price==null?null:"USD",
                price==null?null:pagePrice?now:current.observedAt(),price!=null&&(pagePrice||current.fresh()),
                price==null?"UNKNOWN":pagePrice?"PAGE_REPORTED":"CATALOG",Map.copyOf(specs));
    }
    private static Offer offer(CatalogOffer o,SourceProduct source) {
        BigDecimal price = priced(o)?o.price():null;
        boolean fresh = o.fresh() && price!=null;
        BigDecimal delta = fresh && source.priceFresh() && source.price()!=null && !unavailable(o) && availability(o)<2
                && Set.of("", "new", "unknown").contains(ProductMatcher.token(source.condition()))
                && !Set.of("outofstock","soldout","discontinued","unavailable","preorder","backorder","presale").contains(ProductMatcher.token(source.availability()))
                ? price.subtract(source.price()):null;
        return new Offer(o.listingId(),o.retailer(),o.seller(),o.url(),price,price==null?null:o.currency(),
                o.condition(),o.availability(),o.observedAt(),fresh,delta);
    }
    private static Map<String,Object> correctedSpecs(CatalogOffer o) {
        Map<String,Object> result = new LinkedHashMap<>(ProductMatcher.cleanSpecs(o.category(),o.specifications()));
        result.putAll(ProductMatcher.cleanSpecs(o.category(),o.verifiedSpecifications()));
        return result;
    }
    private static Comparator<CatalogOffer> priceOrder() {
        return Comparator.comparingInt((CatalogOffer o)->unavailable(o)?3:o.fresh()&&priced(o)?0:priced(o)?1:2)
                .thenComparing(o->priced(o)?o.price():null,Comparator.nullsLast(Comparator.naturalOrder())).thenComparing(offerOrder());
    }
    private static double round(double x) { return Math.round(x*100d)/100d; }
}
