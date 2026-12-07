package edu.wmich.cs6030.smartcart.dto;

import edu.wmich.cs6030.smartcart.model.CompareResponse;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.*;

/** Public contract; internal identity and ranking objects never cross the HTTP boundary. */
public record ComparisonDto(String status, Product product, Page<Offer> exactMatches,
                            Page<Alternative> similarProducts, String currency, List<String> warnings) {
    public record Product(String brand,String model,String category,String title,String retailer,String url,
                          BigDecimal price,boolean priceFresh,String priceOrigin,Instant observedAt,String availability,String condition,
                          Map<String,Object> specifications) {}
    public record Offer(String retailer,String seller,String url,BigDecimal price,boolean priceFresh,
                        Instant observedAt,String availability,String condition,BigDecimal priceDifference) {}
    public record Alternative(String brand,String model,String title,double similarity,double coverage,int offerCount,
                              Offer offer,Map<String,Object> specifications,Map<String,String> changes,List<String> warnings) {}
    public record Page<T>(List<T> items,int total,Integer nextOffset) {}
    public static ComparisonDto from(CompareResponse result) {
        var s=result.sourceProduct();
        Product product=new Product(s.brand(),s.model(),s.category(),title(s.brand(),s.model(),s.category(),s.specifications()),s.retailer(),s.url(),s.price(),s.priceFresh(),s.priceOrigin(),s.priceObservedAt(),s.availability(),s.condition(),s.specifications());
        var exact=result.exactMatches(); var similar=result.similarProducts();
        return new ComparisonDto(result.status(),product,new Page<>(exact.items().stream().map(x->offer(x.offer())).toList(),exact.total(),exact.nextOffset()),
                new Page<>(similar.items().stream().map(x->{
                    Map<String,String> changes=new LinkedHashMap<>();
                    x.differences().stream().filter(d->!"SAME".equals(d.comparison())).forEach(d->changes.put(d.attribute(),d.comparison()));
                    Set<String> fields=new TreeSet<>(s.specifications().keySet()); fields.addAll(x.specifications().keySet());
                    for(String field:fields) {
                        if(x.differences().stream().anyMatch(d->field.equals(d.attribute()))) continue;
                        Object left=s.specifications().get(field),right=x.specifications().get(field);
                        if(left==null || right==null) changes.put(field,"UNKNOWN");
                        else if(!Objects.equals(left,right)) changes.put(field,"DIFFERENT");
                    }
                    List<String> warnings=x.reasons().stream().filter(v->!v.matches("[0-9]+ matching and [0-9]+ differing observed specifications")).toList();
                    return new Alternative(x.brand(),x.model(),title(x.brand(),x.model(),x.category(),x.specifications()),x.similarityScore(),x.evidenceCoverage(),x.offerCount(),offer(x.bestOffer()),x.specifications(),changes,warnings.isEmpty()?null:warnings);
                }).toList(),similar.total(),similar.nextOffset()),"USD",result.warnings().isEmpty()?null:result.warnings());
    }
    private static Offer offer(CompareResponse.Offer o) {
        return new Offer(o.retailer(),o.seller(),o.url(),o.price(),o.priceFresh(),o.priceObservedAt(),o.availability(),o.condition(),o.priceDifference());
    }
    private static String title(String brand,String model,String category,Map<String,Object> specs) {
        String identity=String.join(" ",java.util.stream.Stream.of(brand,model).filter(Objects::nonNull).toList());
        if(category==null) return identity;
        String description=switch(category){
            case "television" -> join(unit(specs,"screenInches","in"),specs.get("displayType"),specs.get("resolution"),"TV");
            case "refrigerator" -> join(unit(specs,"capacityCubicFeet","cu ft"),specs.get("configuration"),"refrigerator");
            case "dishwasher" -> join(unit(specs,"widthInches","in"),unit(specs,"noiseDb","dBA"),"dishwasher");
            case "washing_machine" -> join(unit(specs,"capacityCubicFeet","cu ft"),specs.get("loadingType"),"washer",specs.get("finish"));
            case "air_conditioner" -> join(unit(specs,"coolingBtu","BTU/h"),specs.get("equipmentType"),"AC");
            default -> category;
        };
        return (identity+" — "+description).replace('_',' ');
    }
    private static String unit(Map<String,Object> specs,String key,String suffix) {
        return specs.get(key)==null?null:specs.get(key)+" "+suffix;
    }
    private static String join(Object... values) {
        return String.join(" ",Arrays.stream(values).filter(Objects::nonNull).map(Object::toString).toList());
    }
}
