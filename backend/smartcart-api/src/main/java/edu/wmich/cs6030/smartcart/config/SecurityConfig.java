package edu.wmich.cs6030.smartcart.config;

import jakarta.servlet.FilterChain;
import jakarta.servlet.DispatcherType;
import jakarta.servlet.ReadListener;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletInputStream;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.http.HttpMethod;
import org.springframework.security.authorization.AuthorizationDecision;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.core.OAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2TokenValidatorResult;
import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.jwt.*;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.security.oauth2.server.resource.web.DefaultBearerTokenResolver;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.intercept.AuthorizationFilter;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.*;


@Configuration
public class SecurityConfig {
    private static final String COMPARE = "/api/v1/compare";
    private static final String HEALTH = "/api/v1/health";
    private static final String FIREBASE_JWKS = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
    static final int MAX_BODY_BYTES = 32 * 1024;

    @Bean
    SecurityFilterChain apiSecurity(HttpSecurity http, Environment environment,
                                    @Value("${smartcart.auth-project-id:}") String project) throws Exception {
        boolean local = environment.acceptsProfiles(Profiles.of("local-test"));
        if (local && (System.getenv("K_SERVICE") != null || System.getenv("K_REVISION") != null
                || !"127.0.0.1".equals(environment.getProperty("server.address")))) {
            throw new IllegalStateException("local-test requires loopback binding and must never run on Cloud Run");
        }
        http.csrf(csrf -> csrf.disable()) // Stateless bearer API; no cookie authentication.
                .cors(Customizer.withDefaults())
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .requestCache(cache -> cache.disable())
                .formLogin(form -> form.disable()).httpBasic(basic -> basic.disable())
                .authorizeHttpRequests(auth -> {
                    auth.dispatcherTypeMatchers(DispatcherType.ERROR).permitAll();
                    auth.requestMatchers(HttpMethod.GET, HEALTH).permitAll();
                    if (local) auth.requestMatchers(HttpMethod.POST, COMPARE).permitAll();
                    else auth.requestMatchers(HttpMethod.POST, COMPARE).access((authentication, context) -> {
                        if (!(authentication.get() instanceof JwtAuthenticationToken token)) return new AuthorizationDecision(false);
                        return new AuthorizationDecision(customer(token.getToken()));
                    });
                    auth.anyRequest().denyAll();
                })
                .addFilterAfter(new RequestSizeFilter(), AuthorizationFilter.class);
        if (!local) {
            http.addFilterAfter(new GuestRateLimit(), RequestSizeFilter.class);
            DefaultBearerTokenResolver standard = new DefaultBearerTokenResolver();
            DefaultBearerTokenResolver forwarded = new DefaultBearerTokenResolver();
            forwarded.setBearerTokenHeaderName("X-Forwarded-Authorization");
            // API Gateway supplies a service identity in Authorization and forwards the original user JWT.
            // Independently verify the user JWT; never trust forwarded userinfo or unsigned claims.
            http.oauth2ResourceServer(oauth -> oauth.bearerTokenResolver(request ->
                    request.getHeader("X-Forwarded-Authorization") == null ? standard.resolve(request) : forwarded.resolve(request))
                    .jwt(jwt -> jwt.decoder(firebaseDecoder(project))));
        }
        return http.build();
    }

    static boolean customer(Jwt token) {
        return token.getSubject()!=null && !token.getSubject().isBlank();
    }

    /** Best-effort per-instance limiter: 30/min, burst 10; bounded memory, idle eviction. */
    static final class GuestRateLimit extends OncePerRequestFilter {
        private static final int MAX_IDENTITIES=10000;
        private static final long IDLE_NANOS=600_000_000_000L;
        private record Bucket(double tokens,long at) {}
        private final Map<String,Bucket> buckets=new HashMap<>();
        private long cleanupAt;
        synchronized boolean allow(String uid,long now) {
            if(now-cleanupAt>=60_000_000_000L) {
                buckets.entrySet().removeIf(e->now-e.getValue().at()>IDLE_NANOS);
                cleanupAt=now;
            }
            Bucket previous=buckets.get(uid);
            if(previous==null && buckets.size()>=MAX_IDENTITIES) return false;
            double tokens=previous==null?10:Math.min(10,previous.tokens()+Math.max(0,now-previous.at())/2_000_000_000d);
            boolean ok=tokens>=1;
            buckets.put(uid,new Bucket(ok?tokens-1:tokens,now));
            return ok;
        }
        @Override protected void doFilterInternal(HttpServletRequest request,HttpServletResponse response,FilterChain chain) throws ServletException,IOException {
            var auth=org.springframework.security.core.context.SecurityContextHolder.getContext().getAuthentication();
            if("POST".equals(request.getMethod()) && COMPARE.equals(request.getRequestURI()) && auth instanceof JwtAuthenticationToken token && !allow(token.getToken().getSubject(),System.nanoTime())) {
                org.slf4j.LoggerFactory.getLogger(GuestRateLimit.class).atWarn().addKeyValue("event","rate_limited").log("Comparison quota exceeded");
                response.setHeader("Retry-After","2"); RequestSizeFilter.error(response,429,"RATE_LIMITED"); return;
            }
            chain.doFilter(request,response);
        }
    }

    static OAuth2TokenValidator<Jwt> firebaseValidators(String project) {
        return new DelegatingOAuth2TokenValidator<>(JwtValidators.createDefaultWithIssuer("https://securetoken.google.com/"+project), jwt -> {
            Instant now = Instant.now().plusSeconds(60);
            Object authTime = jwt.getClaims().get("auth_time");
            boolean authTimeOk = authTime instanceof Number n && n.longValue()>0 && n.longValue()<=now.getEpochSecond()
                    || authTime instanceof Instant time && time.isAfter(Instant.EPOCH) && !time.isAfter(now);
            boolean valid = jwt.getAudience()!=null && jwt.getAudience().equals(List.of(project))
                    && jwt.getSubject()!=null && !jwt.getSubject().isBlank() && jwt.getSubject().length()<=128
                    && jwt.getExpiresAt()!=null && jwt.getIssuedAt()!=null && !jwt.getIssuedAt().isAfter(now) && authTimeOk;
            return valid ? OAuth2TokenValidatorResult.success() : OAuth2TokenValidatorResult.failure(new OAuth2Error("invalid_token","Invalid Firebase token claims",null));
        });
    }

    private static JwtDecoder firebaseDecoder(String project) {
        if (project.isBlank()) return ignored -> { throw new BadJwtException("Authentication project not configured"); };
        if (!project.matches("[a-z0-9][a-z0-9-]{2,62}")) throw new IllegalArgumentException("Invalid authentication project ID");
        NimbusJwtDecoder decoder = NimbusJwtDecoder.withJwkSetUri(FIREBASE_JWKS).build(); // RS256 only by default.
        decoder.setJwtValidator(firebaseValidators(project));
        return decoder;
    }

    @Bean
    CorsConfigurationSource corsConfigurationSource(@Value("${smartcart.cors-origins:}") String origins) {
        List<String> allowed = csv(origins);
        if (allowed.stream().anyMatch(s -> !s.matches("(?:https://[^/\\s*]+|http://(?:localhost|127\\.0\\.0\\.1)(?::[0-9]+)?|chrome-extension://[a-p]{32})")))
            throw new IllegalArgumentException("CORS origins must be explicit HTTPS, loopback HTTP or Chrome extension origins");
        CorsConfiguration cors = new CorsConfiguration();
        cors.setAllowedOrigins(allowed);
        cors.setAllowedMethods(List.of("GET","POST","OPTIONS"));
        cors.setAllowedHeaders(List.of("Authorization","Content-Type"));
        cors.setAllowCredentials(false);
        cors.setExposedHeaders(List.of("X-Request-Id","Retry-After"));
        cors.setMaxAge(600L);
        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/api/v1/**",cors);
        return source;
    }

    private static List<String> csv(String value) {
        return Arrays.stream(value.split(",")).map(String::strip).filter(s -> !s.isEmpty()).distinct().toList();
    }

    /** Bound both declared and chunked JSON bodies before Jackson reads them. */
    static final class RequestSizeFilter extends OncePerRequestFilter {
        @Override
        protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
                throws ServletException, IOException {
            if (!"POST".equals(request.getMethod()) || !COMPARE.equals(request.getServletPath().isEmpty()?request.getRequestURI():request.getServletPath())) {
                chain.doFilter(request,response); return;
            }
            String encoding = request.getHeader("Content-Encoding");
            if (encoding != null && !"identity".equalsIgnoreCase(encoding)) { error(response,415,"UNSUPPORTED_CONTENT_ENCODING"); return; }
            if (request.getContentLengthLong()>MAX_BODY_BYTES) { error(response,413,"REQUEST_TOO_LARGE"); return; }
            byte[] bytes = request.getInputStream().readNBytes(MAX_BODY_BYTES+1);
            if (bytes.length>MAX_BODY_BYTES) { error(response,413,"REQUEST_TOO_LARGE"); return; }
            HttpServletRequestWrapper buffered = new HttpServletRequestWrapper(request) {
                @Override public ServletInputStream getInputStream() {
                    ByteArrayInputStream data = new ByteArrayInputStream(bytes);
                    return new ServletInputStream() {
                        @Override public int read() { return data.read(); }
                        @Override public int read(byte[] b,int off,int len) { return data.read(b,off,len); }
                        @Override public boolean isFinished() { return data.available()==0; }
                        @Override public boolean isReady() { return true; }
                        @Override public void setReadListener(ReadListener listener) { throw new IllegalStateException("Async reading not supported"); }
                    };
                }
                @Override public BufferedReader getReader() { return new BufferedReader(new InputStreamReader(getInputStream(),StandardCharsets.UTF_8)); }
                @Override public int getContentLength() { return bytes.length; }
                @Override public long getContentLengthLong() { return bytes.length; }
            };
            chain.doFilter(buffered,response);
        }
        private static void error(HttpServletResponse response,int status,String error) throws IOException {
            response.setStatus(status); response.setContentType("application/json");
            response.getWriter().write("{\"error\":\""+error+"\"}");
        }
    }
}
