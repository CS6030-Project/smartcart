package edu.wmich.cs6030.smartcart.controller;

import edu.wmich.cs6030.smartcart.repository.CandidateProductService;

import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import java.util.Map;

@RestController
public class HealthController {
    private final CandidateProductService catalog;
    public HealthController(CandidateProductService catalog) { this.catalog = catalog; }

    @GetMapping("/api/v1/health")
    public ResponseEntity<Map<String,String>> health() {
        boolean ready;
        try { ready = catalog.ready(); } catch (DataAccessException e) { ready = false; }
        if (!ready) org.slf4j.LoggerFactory.getLogger(HealthController.class).atWarn()
                .addKeyValue("event", "catalog_unavailable").log("Catalog health check failed");
        return ResponseEntity.status(ready?HttpStatus.OK:HttpStatus.SERVICE_UNAVAILABLE)
                .body(Map.of("status",ready?"UP":"DOWN","service","smartcart-api","catalog",ready?"UP":"UNAVAILABLE"));
    }
}
