package edu.wmich.cs6030.smartcart.exception;

import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.annotation.*;
import java.util.Map;

@RestControllerAdvice
public class ApiExceptionHandler {
    @ExceptionHandler(IllegalArgumentException.class)
    public ResponseEntity<Map<String,String>> invalid(IllegalArgumentException e) {
        return ResponseEntity.badRequest().body(Map.of("error","INVALID_REQUEST","message",e.getMessage()));
    }
    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<Map<String,String>> malformed() {
        return ResponseEntity.badRequest().body(Map.of("error","INVALID_JSON","message","Invalid comparison request JSON"));
    }
    @ExceptionHandler(DataAccessException.class)
    public ResponseEntity<Map<String,String>> unavailable(DataAccessException e) {
        org.slf4j.LoggerFactory.getLogger(ApiExceptionHandler.class).atWarn().addKeyValue("event","catalog_unavailable").log("Catalog unavailable: {}", e.getClass().getSimpleName());
        return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE).body(Map.of("error","CATALOG_UNAVAILABLE","message","Catalog temporarily unavailable"));
    }
}
