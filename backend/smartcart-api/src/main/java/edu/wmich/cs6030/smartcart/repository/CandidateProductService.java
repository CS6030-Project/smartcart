package edu.wmich.cs6030.smartcart.repository;

import edu.wmich.cs6030.smartcart.dto.ProductRequest;
import edu.wmich.cs6030.smartcart.model.CatalogOffer;

import java.util.List;

public interface CandidateProductService {
    List<CatalogOffer> findCandidates(ProductRequest source);
    default boolean ready() { return true; }
}
