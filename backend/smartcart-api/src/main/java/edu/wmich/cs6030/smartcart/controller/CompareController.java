package edu.wmich.cs6030.smartcart.controller;

import edu.wmich.cs6030.smartcart.dto.ComparisonDto;
import edu.wmich.cs6030.smartcart.dto.CompareRequest;
import edu.wmich.cs6030.smartcart.service.MatchingService;

import org.springframework.web.bind.annotation.*;

@RestController
public class CompareController {
    private static final org.slf4j.Logger LOG=org.slf4j.LoggerFactory.getLogger(CompareController.class);
    private final MatchingService matching;
    public CompareController(MatchingService matching) { this.matching = matching; }

    @PostMapping(value = "/api/v1/compare", consumes = "application/json", produces = "application/json")
    public ComparisonDto compare(@RequestBody CompareRequest request, jakarta.servlet.http.HttpServletRequest http, jakarta.servlet.http.HttpServletResponse response) {
        long start=System.nanoTime();
        String requestId=java.util.UUID.randomUUID().toString();
        response.setHeader("X-Request-Id",requestId);
        String trace=http.getHeader("X-Cloud-Trace-Context");
        var event=LOG.atInfo().addKeyValue("requestId",requestId);
        if(trace!=null && trace.matches("[0-9a-f]{32}(/[^ ]{1,32})?")) {
            String project=System.getenv("GOOGLE_CLOUD_PROJECT");
            if(project!=null && project.matches("[a-z0-9-]+")) event.addKeyValue("logging.googleapis.com/trace","projects/"+project+"/traces/"+trace.substring(0,32));
        }
        var timing=new java.util.concurrent.atomic.AtomicReference<MatchingService.Timing>();
        var result=matching.compare(request,timing::set);
        var elapsed=timing.get();
        event.addKeyValue("event","comparison_completed")
                .addKeyValue("category",result.sourceProduct().category())
                .addKeyValue("retailer",edu.wmich.cs6030.smartcart.service.ProductMatcher.RETAILERS.contains(java.util.Objects.toString(result.sourceProduct().retailer(),""))?result.sourceProduct().retailer():"unknown")
                .addKeyValue("databaseMs",elapsed.databaseMs()).addKeyValue("matchingMs",elapsed.matchingMs())
                .addKeyValue("resolution",result.status()).addKeyValue("exactCount",result.exactMatches().total())
                .addKeyValue("similarCount",result.similarProducts().total())
                .addKeyValue("durationMs",(System.nanoTime()-start)/1_000_000).log("Comparison completed");
        return ComparisonDto.from(result);
    }

}
