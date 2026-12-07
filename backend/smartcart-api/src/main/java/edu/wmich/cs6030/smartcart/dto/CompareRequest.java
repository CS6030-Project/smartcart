package edu.wmich.cs6030.smartcart.dto;

public record CompareRequest(ProductRequest product, Pagination pagination, String sortExact, String sortSimilar) {
    public CompareRequest(ProductRequest product, Pagination pagination) { this(product,pagination,null,null); }
    public record Pagination(Window exact, Window similar) {}

    public record Window(Integer offset, Integer limit) {
        public int start() { return offset == null ? 0 : offset; }
        public int size() { return limit == null ? 5 : limit; }
        public void validate() {
            if (start() < 0 || start() > 10_000 || size() < 0 || size() > 20)
                throw new IllegalArgumentException("Pagination requires offset 0..10000 and limit 0..20");
        }
    }

    public Window exactWindow() {
        return pagination == null || pagination.exact() == null ? new Window(0, 5) : pagination.exact();
    }
    public Window similarWindow() {
        return pagination == null || pagination.similar() == null ? new Window(0, 5) : pagination.similar();
    }
}
