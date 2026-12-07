package edu.wmich.cs6030.smartcart.service;

import edu.wmich.cs6030.smartcart.dto.*;
import edu.wmich.cs6030.smartcart.model.*;

import org.junit.jupiter.api.Test;
import java.math.BigDecimal;
import java.time.*;
import java.util.*;

/** Tests the production matcher and service without HTTP, networking or a database. */
public class ProductMatcherTest {
    public static final Instant NOW = Instant.parse("2026-12-07T03:20:00Z");
    public static final Map<String,Object> TV = Map.of("screenInches",65,"displayType","OLED","resolution","4K","nativeRefreshHz",120);
    public static final Map<String,Object> TV55 = Map.of("screenInches",55,"displayType","OLED","resolution","4K","nativeRefreshHz",120);
    public static final Map<String,Object> FRIDGE = Map.of("capacityCubicFeet",25.0,"configuration","side_by_side","counterDepth",false,"widthInches",36);
    public static final Map<String,Object> DISH = Map.of("widthInches",24,"noiseDb",47,"thirdRack",true);
    public static final Map<String,Object> WASHER = Map.of("capacityCubicFeet",4.5,"loadingType","front_load","widthInches",27);
    public static final Map<String,Object> AC = Map.of("coolingBtu",8000,"equipmentType","window","voltage",115);

    public static ProductRequest request(String brand,String model,String category,String retailer,String url,Map<String,Object> specs,String gtin,BigDecimal price) {
        return new ProductRequest(retailer,url,brand,model,category,price,"USD",specs,gtin,null,null,null,null);
    }
    public static CatalogOffer row(long id,long variant,String brand,String model,String category,String retailer,Map<String,Object> specs,String price,boolean fresh) {
        return new CatalogOffer(id,variant,brand,model,ProductMatcher.brandKey(brand),ProductMatcher.modelKey(model),category,
                retailer,brand+" "+model,"https://"+retailer+".com/product/"+id,null,new BigDecimal(price),"USD",retailer,"new","instock",
                NOW.minusSeconds(fresh?300:72*3600),fresh,specs);
    }
    public static CatalogOffer withGtin(CatalogOffer o,String gtin) {
        return new CatalogOffer(o.listingId(),o.variantId(),o.brand(),o.model(),o.brandKey(),o.modelKey(),o.category(),o.retailer(),o.title(),o.url(),gtin,o.price(),o.currency(),o.seller(),o.condition(),o.availability(),o.observedAt(),o.fresh(),o.specifications());
    }
    public static MatchingService service(List<CatalogOffer> rows) { return new MatchingService(ignored -> rows,Clock.fixed(NOW,ZoneOffset.UTC)); }
    public static CompareResponse run(List<CatalogOffer> rows, ProductRequest p) { return service(rows).compare(new CompareRequest(p,null)); }
    public static void check(boolean ok,String message) { if (!ok) throw new AssertionError(message); }
    public static void eq(Object expected,Object actual) { check(Objects.equals(expected,actual),"Expected "+expected+", got "+actual); }
    public static void invalid(Runnable action) { try { action.run(); } catch (IllegalArgumentException expected) { return; } throw new AssertionError("Expected invalid request"); }

    @Test void manufacturerAliasesAndFullModelSuffix() {
        eq("ge",ProductMatcher.brandKey("GE Profile")); eq("lg",ProductMatcher.brandKey("LG Electronics"));
        eq("RS27T5200SRAA",ProductMatcher.modelKey("RS27T5200SR/AA"));
        check(!ProductMatcher.modelKey("RS27T5200SR/AA").equals(ProductMatcher.modelKey("RS27T5200SR")),"Suffix preserved");
        eq("00036000291452",ProductMatcher.gtin("036000291452")); invalid(() -> ProductMatcher.gtin("036000291453"));
    }
    @Test void exactAndCrossBrandAlternativesFromMinimalRequest() {
        var rows = List.of(row(1,1,"LG","TV65","television","abt",TV,"1400",true),
                row(2,1,"LG","TV65","television","walmart",Map.of(),"1300",true),
                row(3,2,"Sony","OLED65","television","abt",TV,"1500",true),
                row(4,3,"LG","TV55","television","abt",TV55,"1000",true));
        var result=run(rows,request("LG Electronics","TV-65",null,null,null,Map.of(),null,null));
        eq("RESOLVED",result.status()); eq(2,result.exactMatches().total()); eq(2,result.similarProducts().total());
        eq("Sony",result.similarProducts().items().getFirst().brand());
        eq(65,result.sourceProduct().specifications().get("screenInches"));
        eq("walmart",result.exactMatches().items().getFirst().offer().retailer());
        eq("EXACT",result.exactMatches().items().getFirst().classification());
    }
    @Test void allFiveCategoriesAndCompatibility() {
        for (var entry: Map.of("television",TV,"refrigerator",FRIDGE,"dishwasher",DISH,"washing_machine",WASHER,"air_conditioner",AC).entrySet()) {
            var result=ProductMatcher.compare(entry.getKey(),entry.getValue(),entry.getValue());
            check(result.eligible(),entry.getKey()+" should be eligible"); eq(1d,result.score());
        }
        check(!ProductMatcher.compare("air_conditioner",AC,Map.of("coolingBtu",8000,"equipmentType","window","voltage",230)).eligible(),"Voltage mismatch");
        check(!ProductMatcher.compare("washing_machine",WASHER,Map.of("capacityCubicFeet",4.5,"loadingType","top_load","widthInches",27)).eligible(),"Washer configuration mismatch");
        check(!ProductMatcher.compare("dishwasher",DISH,Map.of("widthInches",18,"noiseDb",47,"thirdRack",true)).eligible(),"Dishwasher fit mismatch");
        check(!ProductMatcher.compare("refrigerator",FRIDGE,Map.of("capacityCubicFeet",25,"configuration","french_door","counterDepth",false)).eligible(),"Door type mismatch");
    }
    @Test void portableRatingsRequireCommonBasis() {
        Map<String,Object> x=Map.of("coolingBtu",10000,"equipmentType","portable","voltage",115);
        check(!ProductMatcher.compare("air_conditioner",x,x).eligible(),"Unknown portable rating basis");
        Map<String,Object> y=new HashMap<>(x); y.put("coolingBtuBasis","SACC");
        check(ProductMatcher.compare("air_conditioner",y,y).eligible(),"Comparable DOE/SACC basis");
    }
    @Test void missingEvidenceNeverInflatesSimilarity() {
        var onlyOne=ProductMatcher.compare("television",Map.of("screenInches",65),Map.of("screenInches",65));
        eq(1d,onlyOne.score()); check(!onlyOne.eligible(),"One matching attribute is insufficient");
        eq(.3,onlyOne.coverage());
        check(!ProductMatcher.compare("television",TV,Map.of("screenInches",65,"displayType","unknown","resolution","4K")).eligible(),"Unknown isn't a match");
    }
    @Test void numericDifferencesAndRounding() {
        var s=ProductMatcher.compare("television",TV,TV55);
        check(s.eligible(),"55-inch OLED is a reasonable alternative");
        var change=s.differences().stream().filter(d -> d.attribute().equals("screenInches")).findFirst().orElseThrow();
        eq("DIFFERENT",change.comparison()); eq(-10d,change.difference());
        var d=ProductMatcher.compare("dishwasher",DISH,Map.of("widthInches",23.75,"noiseDb",47,"thirdRack",true));
        check(d.eligible(),"Nominal vs measured dishwasher width");
        eq("CLOSE",d.differences().getFirst().comparison());
    }
    @Test void conflictConsensusOmitsRatherThanVotes() {
        var rows=List.of(row(1,1,"LG","X","television","abt",TV,"100",true),
                row(2,1,"LG","X","television","walmart",TV55,"100",true));
        var c=ProductMatcher.consensus("television",rows);
        check(c.conflicts().contains("screenInches"),"Conflict reported"); check(!c.specifications().containsKey("screenInches"),"Conflicting value omitted");
        eq("OLED",c.specifications().get("displayType"));
        var result=run(rows,request("LG","X","television",null,null,TV,null,null));
        eq(1,result.exactMatches().total());
    }
    @Test void rejectsConflictingPageAndIdentifier() {
        var rows=List.of(row(1,1,"LG","TV65","television","abt",TV,"100",true),row(2,2,"LG","TV55","television","abt",TV55,"100",true));
        var r=run(rows,request("LG","TV55","television","abt",rows.getFirst().url(),Map.of(),null,null));
        eq("CONFLICTING_IDENTITY",r.status()); eq(0,r.exactMatches().total());
        eq("CONFLICTING_IDENTITY",run(rows,request("LG","TV65","television",null,null,TV55,null,null)).status());
    }
    @Test void ambiguousCategoryAndKnownGtin() {
        var rows=List.of(withGtin(row(1,1,"LG","A1","television","abt",TV,"100",true),"036000291452"),
                row(2,2,"LG","A1","refrigerator","abt",FRIDGE,"200",true));
        eq("AMBIGUOUS_IDENTITY",run(rows,request("LG","A1",null,null,null,Map.of(),null,null)).status());
        eq("television",run(rows,request(null,null,null,null,null,Map.of(),"036000291452",null)).sourceProduct().category());
        eq("refrigerator",run(rows,request("LG","A1","fridge",null,null,Map.of(),null,null)).sourceProduct().category());
        eq("CONFLICTING_IDENTITY",run(rows,request("LG","OTHER",null,null,null,Map.of(),"036000291452",null)).status());
    }
    @Test void contradictoryGtinsDoNotBecomeExact() {
        var a=withGtin(row(1,1,"LG","TV65","television","abt",TV,"100",true),"036000291452");
        var b=withGtin(row(2,1,"LG","TV65","television","walmart",TV,"110",true),"012345678905");
        eq("AMBIGUOUS_IDENTITY",run(List.of(a,b),request("LG","TV65",null,null,null,Map.of(),null,null)).status());
        var selected=run(List.of(a,b),request("LG","TV65",null,null,null,Map.of(),"036000291452",null));
        eq(1,selected.exactMatches().total()); eq(1L,selected.exactMatches().items().getFirst().offer().listingId());
        eq("CONFLICTING_IDENTITY",run(List.of(a,b),request("LG","TV65",null,"walmart",b.url(),Map.of(),"036000291452",null)).status());
    }
    @Test void excludesCurrentOfferButIncludesSameStoreAlternative() {
        var a=row(1,1,"LG","TV65","television","abt",TV,"1400",true);
        var b=row(2,1,"LG","TV65","television","walmart",TV,"1300",true);
        var c=row(3,2,"LG","TV55","television","abt",TV55,"1100",true);
        var r=run(List.of(a,b,c),request("LG","TV65",null,"abt",a.url(),Map.of(),null,null));
        eq(1,r.exactMatches().total()); eq("walmart",r.exactMatches().items().getFirst().offer().retailer());
        eq("abt",r.similarProducts().items().getFirst().bestOffer().retailer()); eq(new BigDecimal("-100"),r.exactMatches().items().getFirst().offer().priceDifference());
    }
    @Test void stalePricesNeverGenerateSavings() {
        var rows=List.of(row(1,1,"LG","TV65","television","abt",TV,"1200",false),
                row(2,1,"LG","TV65","television","walmart",TV,"1400",true));
        var r=run(rows,request("LG","TV65",null,null,null,Map.of(),null,new BigDecimal("1500")));
        eq("walmart",r.exactMatches().items().getFirst().offer().retailer());
        eq(null,r.exactMatches().items().get(1).offer().priceDifference());
        eq("PAGE_REPORTED",r.sourceProduct().priceOrigin());
        var staleSource=run(rows,request("LG","TV65",null,"abt",rows.getFirst().url(),Map.of(),null,null));
        check(!staleSource.sourceProduct().priceFresh(),"Historical source"); eq(null,staleSource.exactMatches().items().getFirst().offer().priceDifference());
    }
    @Test void independentPaginationAfterRankingAndGrouping() {
        List<CatalogOffer> rows=new ArrayList<>();
        for(int i=1;i<=8;i++) rows.add(row(i,1,"LG","TV65","television","retailer"+i,TV,"1"+(10+i),true));
        for(int i=2;i<=9;i++) { rows.add(row(20+i,i,"Brand"+i,"TV"+i,"television","abt",TV,"500",true)); rows.add(row(40+i,i,"Brand"+i,"TV"+i,"television","walmart",TV,"550",true)); }
        var p=request("LG","TV65",null,null,null,Map.of(),null,null); var service=service(rows);
        var first=service.compare(new CompareRequest(p,null)); eq(5,first.exactMatches().items().size()); eq(8,first.exactMatches().total()); eq(8,first.similarProducts().total()); eq(5,first.similarProducts().items().size()); eq(5,first.exactMatches().nextOffset());
        var second=service.compare(new CompareRequest(p,new CompareRequest.Pagination(new CompareRequest.Window(5,5),new CompareRequest.Window(0,0))));
        eq(3,second.exactMatches().items().size()); eq(0,second.similarProducts().items().size()); eq(8,second.similarProducts().total());
        check(second.exactMatches().items().stream().noneMatch(first.exactMatches().items()::contains),"No repeated exact page items");
        var next=service.compare(new CompareRequest(p,new CompareRequest.Pagination(new CompareRequest.Window(0,0),new CompareRequest.Window(5,5))));
        eq(3,next.similarProducts().items().size()); check(next.similarProducts().items().stream().noneMatch(first.similarProducts().items()::contains),"No repeated alternative variants");
        check(first.similarProducts().items().stream().allMatch(x->x.offerCount()==2),"Group by variant before pagination");
    }
    @Test void unlistedProductWithSpecsCanGetRecommendations() {
        var rows=List.of(row(1,1,"Sony","A1","television","abt",TV,"1000",true));
        var r=run(rows,request("Unknown","UNKNOWN1","television",null,null,TV,null,null));
        eq("UNLISTED",r.status()); eq(0,r.exactMatches().total()); eq(1,r.similarProducts().total());
        eq("NOT_FOUND",run(rows,request("Unknown","UNKNOWN1",null,null,null,Map.of(),null,null)).status());
    }
    @Test void inputValidationAndBounds() {
        invalid(() -> ProductMatcher.normalize(request(null,null,null,null,null,Map.of(),null,null)));
        invalid(() -> ProductMatcher.normalize(request("LG","X","laptop",null,null,Map.of(),null,null)));
        invalid(() -> ProductMatcher.normalize(request("LG","X",null,null,"javascript:alert(1)",Map.of(),null,null)));
        invalid(() -> ProductMatcher.normalize(request("LG","X",null,"walmart","https://abt.com/a",Map.of(),null,null)));
        invalid(() -> ProductMatcher.normalize(request("LG","X",null,null,null,Map.of("bad",List.of(1)),null,null)));
        invalid(() -> new CompareRequest.Window(-1,5).validate()); invalid(() -> new CompareRequest.Window(0,21).validate());
    }

    // Also runnable using only Java 21 in an environment without Maven/JUnit dependencies.
    public static void main(String[] args) throws Exception {
        var suite=new ProductMatcherTest(); int passed=0;
        for (var method: ProductMatcherTest.class.getDeclaredMethods()) {
            if (method.isAnnotationPresent(Test.class)) { method.invoke(suite); System.out.println("PASS "+method.getName()); passed++; }
        }
        System.out.println("Core tests passed: "+passed);
    }

    @Test void verifiedCorrectionsAndCompactResponse() {
        var raw=row(1,1,"Whirlpool","FR1","refrigerator","abt",Map.of("capacityCubicFeet",25,"configuration","side_by_side","counterDepth",true,"widthInches",38),"1000",true);
        var reviewed=new CatalogOffer(raw.listingId(),raw.variantId(),raw.brand(),raw.model(),raw.brandKey(),raw.modelKey(),raw.category(),raw.retailer(),raw.title(),raw.url(),raw.gtin(),raw.price(),raw.currency(),raw.seller(),raw.condition(),raw.availability(),raw.observedAt(),raw.fresh(),raw.specifications(),Map.of("counterDepth",false,"widthInches",36));
        var result=run(List.of(reviewed),request("Whirlpool","FR1",null,null,null,Map.of(),null,null));
        eq(false,result.sourceProduct().specifications().get("counterDepth"));
        eq(36,result.sourceProduct().specifications().get("widthInches"));
        eq(1,result.exactMatches().total());
        var dto=ComparisonDto.from(result);
        eq("abt",dto.exactMatches().items().getFirst().retailer());
        check(!dto.product().title().contains("Product Recommendations"),"Clean display title");
    }
    @Test void disabledPaginationDoesNotAdvertiseNextPage() {
        var result=service(List.of(row(1,1,"LG","TV65","television","abt",TV,"1400",true)))
                .compare(new CompareRequest(request("LG","TV65",null,null,null,Map.of(),null,null),new CompareRequest.Pagination(new CompareRequest.Window(0,0),null)));
        eq(1,result.exactMatches().total()); eq(0,result.exactMatches().items().size());
        eq(null,result.exactMatches().nextOffset()); check(!result.exactMatches().hasMore(),"Disabled page");
    }
    @Test void knownUrlNeverRecommendsSameVariantAlias() {
        String gtin="00036000291452";
        var source=withGtin(row(1,1,"LG","TV65","television","abt",TV,"1400",true),gtin);
        var alias=withGtin(row(2,2,"LG","TV65-ALT","television","bestbuy",TV,"1300",true),gtin);
        var result=run(List.of(source,alias),request(null,null,null,null,source.url(),Map.of(),null,null));
        eq("RESOLVED",result.status()); eq(0,result.similarProducts().total());
    }
    @Test void sortPriceAndEvidenceAdjustedRank() {
        var source=row(1,1,"LG","TV65","television","abt",TV,"1400",true);
        var a=row(2,2,"Sony","S65","television","abt",TV,"2300",true);
        var cheaper=row(3,3,"Samsung","S65B","television","walmart",TV,"999",true);
        var p=request("LG","TV65",null,"abt",null,Map.of(),null,new BigDecimal("1400"));
        var service=service(List.of(source,a,cheaper));
        eq("Samsung",service.compare(new CompareRequest(p,null)).similarProducts().items().getFirst().brand());
        eq("Samsung",service.compare(new CompareRequest(p,null,"PRICE","PRICE")).similarProducts().items().getFirst().brand());
        invalid(()->service.compare(new CompareRequest(p,null,"UNKNOWN",null)));
    }
}
