
package edu.wmich.cs6030.smartcart;

import edu.wmich.cs6030.smartcart.service.MatchingService;
import edu.wmich.cs6030.smartcart.repository.CandidateProductService;
import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;

@SpringBootApplication
public class SmartCartApplication {

    @org.springframework.context.annotation.Bean
    MatchingService matchingService(CandidateProductService catalog) { return new MatchingService(catalog); }

    public static void main(String[] args) {
        SpringApplication.run(SmartCartApplication.class, args);
    }
}

