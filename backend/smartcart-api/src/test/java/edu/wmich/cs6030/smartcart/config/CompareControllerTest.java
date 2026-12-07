package edu.wmich.cs6030.smartcart.config;

import edu.wmich.cs6030.smartcart.controller.*;
import edu.wmich.cs6030.smartcart.repository.CandidateProductService;
import edu.wmich.cs6030.smartcart.service.ProductMatcherTest;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.security.oauth2.jwt.Jwt;
import java.time.Instant;
import java.util.List;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@WebMvcTest({CompareController.class, HealthController.class})
@Import(SecurityConfig.class)
@TestPropertySource(properties={"smartcart.auth-project-id=smartcart-test", "smartcart.cors-origins=https://dashboard.example.test"})
class CompareControllerTest {
    @Autowired MockMvc mvc;
    @MockitoBean CandidateProductService catalog;
    private static final String BODY="{\"product\":{\"brand\":\"LG\",\"model\":\"OLED65C6PUA\"}}";

    private org.springframework.test.web.servlet.request.RequestPostProcessor authorized() {
        return jwt().jwt(j -> j.subject("guest-uid").claim("firebase",java.util.Map.of("sign_in_provider","anonymous")));
    }
    @Test void deniesUnauthenticatedRequest() throws Exception {
        mvc.perform(post("/api/v1/compare").contentType("application/json").content(BODY)).andExpect(status().isUnauthorized());
    }
    @Test void acceptsGuestAndRegisteredUsersWithoutEmailAllowlist() throws Exception {
        when(catalog.findCandidates(any())).thenReturn(List.of());
        mvc.perform(post("/api/v1/compare").with(authorized()).contentType("application/json").content(BODY)).andExpect(status().isOk());
        mvc.perform(post("/api/v1/compare").with(jwt().jwt(j->j.subject("registered-user").claim("email","any@example.test"))).contentType("application/json").content(BODY)).andExpect(status().isOk());
    }
    @Test void tokenBucketLimitsAndRefills() {
        var limiter=new SecurityConfig.GuestRateLimit();
        long now=1_000_000L;
        for(int i=0;i<10;i++) org.junit.jupiter.api.Assertions.assertTrue(limiter.allow("guest",now));
        org.junit.jupiter.api.Assertions.assertFalse(limiter.allow("guest",now));
        org.junit.jupiter.api.Assertions.assertTrue(limiter.allow("another",now));
        org.junit.jupiter.api.Assertions.assertTrue(limiter.allow("guest",now+2_000_000_000L));
    }
    @Test void excessiveGuestRequestsReturn429() throws Exception {
        when(catalog.findCandidates(any())).thenReturn(List.of());
        boolean throttled=false;
        for(int i=0;i<30;i++) {
            var result=mvc.perform(post("/api/v1/compare").with(jwt().jwt(j->j.subject("rate-limit-fixture"))).contentType("application/json").content(BODY)).andReturn().getResponse();
            if(result.getStatus()==429) { org.junit.jupiter.api.Assertions.assertEquals("2",result.getHeader("Retry-After")); throttled=true; break; }
            org.junit.jupiter.api.Assertions.assertEquals(200,result.getStatus());
        }
        org.junit.jupiter.api.Assertions.assertTrue(throttled);
    }
    @Test void validRequestReturnsPagedGroups() throws Exception {
        when(catalog.findCandidates(any())).thenReturn(List.of(ProductMatcherTest.row(1,1,"LG","OLED65C6PUA","television","abt",ProductMatcherTest.TV,"1399.99",true)));
        mvc.perform(post("/api/v1/compare").with(authorized()).contentType("application/json").content(BODY))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("RESOLVED"))
                .andExpect(jsonPath("$.exactMatches.items[0].retailer").value("abt"))
                .andExpect(jsonPath("$.product.variantId").doesNotExist()).andExpect(jsonPath("$.exactMatches.items[0].listingId").doesNotExist());
    }
    @Test void invalidInputAndBodyLimits() throws Exception {
        mvc.perform(post("/api/v1/compare").with(authorized()).contentType("application/json").content("{\"product\":{}}"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("INVALID_REQUEST"));
        mvc.perform(post("/api/v1/compare").with(authorized()).contentType("application/json").content("{broken"))
                .andExpect(status().isBadRequest());
        mvc.perform(post("/api/v1/compare").with(authorized()).contentType("application/json").content(" ".repeat(SecurityConfig.MAX_BODY_BYTES+1)))
                .andExpect(status().isPayloadTooLarge());
    }
    @Test void corsOnlyExplicitOrigins() throws Exception {
        mvc.perform(options("/api/v1/compare").header("Origin","https://dashboard.example.test").header("Access-Control-Request-Method","POST").header("Access-Control-Request-Headers","authorization,content-type"))
                .andExpect(status().isOk()).andExpect(header().string("Access-Control-Allow-Origin","https://dashboard.example.test"));
        mvc.perform(options("/api/v1/compare").header("Origin","https://other.example.test").header("Access-Control-Request-Method","POST"))
                .andExpect(status().isForbidden());
    }
    @Test void readinessReportsDatabaseFailureWithoutDetails() throws Exception {
        when(catalog.ready()).thenReturn(true,false);
        mvc.perform(get("/api/v1/health")).andExpect(status().isOk()).andExpect(jsonPath("$.catalog").value("UP"));
        mvc.perform(get("/api/v1/health")).andExpect(status().isServiceUnavailable()).andExpect(jsonPath("$.catalog").value("UNAVAILABLE"));
    }
    @Test void jwtValidationRequiresFirebaseClaims() {
        Instant now=Instant.now();
        Jwt valid=Jwt.withTokenValue("test").header("alg","RS256").issuer("https://securetoken.google.com/smartcart-test")
                .subject("uid").audience(List.of("smartcart-test")).issuedAt(now.minusSeconds(60)).expiresAt(now.plusSeconds(300))
                .claim("auth_time",now.minusSeconds(120).getEpochSecond()).claim("email","allowed@example.test").claim("email_verified",true).build();
        var validator=SecurityConfig.firebaseValidators("smartcart-test");
        org.junit.jupiter.api.Assertions.assertFalse(validator.validate(valid).hasErrors());
        org.junit.jupiter.api.Assertions.assertTrue(SecurityConfig.customer(valid));
        Jwt wrong=Jwt.withTokenValue("test").header("alg","RS256").issuer("https://securetoken.google.com/smartcart-test").subject("uid")
                .audience(List.of("another-project")).issuedAt(now.minusSeconds(60)).expiresAt(now.plusSeconds(300)).claim("auth_time",now.getEpochSecond()).build();
        org.junit.jupiter.api.Assertions.assertTrue(validator.validate(wrong).hasErrors());
    }
    @Test void verifiesSignedTokenAndRejectsWrongSignatureIssuerAndExpiry() throws Exception {
        var generator=java.security.KeyPairGenerator.getInstance("RSA"); generator.initialize(2048);
        var trusted=generator.generateKeyPair(); var other=generator.generateKeyPair();
        var decoder=org.springframework.security.oauth2.jwt.NimbusJwtDecoder.withPublicKey((java.security.interfaces.RSAPublicKey)trusted.getPublic()).build();
        decoder.setJwtValidator(SecurityConfig.firebaseValidators("smartcart-test"));
        Instant now=Instant.now();
        String good=signedToken(trusted,"smartcart-test","https://securetoken.google.com/smartcart-test",now.minusSeconds(60),now.plusSeconds(300));
        org.junit.jupiter.api.Assertions.assertEquals("uid",decoder.decode(good).getSubject());
        for(String bad:List.of(
                signedToken(other,"smartcart-test","https://securetoken.google.com/smartcart-test",now.minusSeconds(60),now.plusSeconds(300)),
                signedToken(trusted,"wrong-project","https://securetoken.google.com/smartcart-test",now.minusSeconds(60),now.plusSeconds(300)),
                signedToken(trusted,"smartcart-test","https://securetoken.google.com/other-project",now.minusSeconds(60),now.plusSeconds(300)),
                signedToken(trusted,"smartcart-test","https://securetoken.google.com/smartcart-test",now.minusSeconds(600),now.minusSeconds(300)))) {
            org.junit.jupiter.api.Assertions.assertThrows(org.springframework.security.oauth2.jwt.JwtException.class,()->decoder.decode(bad));
        }
    }
    private static String signedToken(java.security.KeyPair key,String audience,String issuer,Instant issued,Instant expires) throws Exception {
        var claims=new com.nimbusds.jwt.JWTClaimsSet.Builder().issuer(issuer).audience(audience).subject("uid")
                .issueTime(java.util.Date.from(issued)).expirationTime(java.util.Date.from(expires))
                .claim("auth_time",issued.getEpochSecond()).claim("email","allowed@example.test").claim("email_verified",true).build();
        var token=new com.nimbusds.jwt.SignedJWT(new com.nimbusds.jose.JWSHeader(com.nimbusds.jose.JWSAlgorithm.RS256),claims);
        token.sign(new com.nimbusds.jose.crypto.RSASSASigner((java.security.interfaces.RSAPrivateKey)key.getPrivate()));
        return token.serialize();
    }

}
