package edu.wmich.cs6030.smartcart.repository;

import edu.wmich.cs6030.smartcart.dto.ProductRequest;
import edu.wmich.cs6030.smartcart.model.CatalogOffer;

import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Repository;
import java.util.List;

@Repository
@Profile("local & !db")
public class DefaultCandidateProductService implements CandidateProductService {
    @Override
    public List<CatalogOffer> findCandidates(ProductRequest source) { return List.of(); }
    @Override
    public boolean ready() { return false; }
}
