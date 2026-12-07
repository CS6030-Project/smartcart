import { Scrapper } from "./Scrapper.js";

export class WalmartScrapper extends Scrapper {

    constructor() {
        super();
    }

    // IDENTIFY WALMART
    supportsUrl(url) {
        try {
            const hostname = new URL(url).hostname.toLowerCase();

            return (
                hostname === "walmart.com" ||
                hostname.endsWith(".walmart.com")
            );

        } catch {
            return false;
        }
    }

    // EXTRACT WALMART PRODUCT

    async extractProduct(tabId) {
        try {
            const injections = await chrome.scripting.executeScript({
                target: { tabId },

                func: async () => {
                    // CLEAN VALUES
                    function cleanValue(value) {
                        if (value == null) return null;

                        if (typeof value === "object") {
                            if (value.name) return cleanValue(value.name);
                            if (value.value) return cleanValue(value.value);
                            return null;
                        }

                        return String(value).replace(/\s+/g, " ").trim() || null;
                    }

                    function normalizeLabel(value) {
                        return String(value || "")
                            .replace(/[:\s]+/g, " ")
                            .trim()
                            .toLowerCase();
                    }

                    // EXTRACT FROM TABLES AND SPECIFICATIONS
                    function extractFromRows() {
                        let brand = null;
                        let model = null;

                        const rows = document.querySelectorAll(
                            "tr, [role='row']"
                        );

                        for (const row of rows) {
                            const cells = Array.from(
                                row.querySelectorAll(
                                    "th, td, [role='cell'], [role='gridcell']"
                                )
                            );

                            if (cells.length < 2) continue;

                            const label = normalizeLabel(cells[0].innerText);

                            const value = cleanValue(
                                cells.slice(1)
                                    .map(cell => cell.innerText)
                                    .join(" ")
                            );

                            if (label === "brand" && value) {
                                brand = value;
                            }

                            if (
                                ["model", "model number"].includes(label) &&
                                value
                            ) {
                                model = value;
                            }
                        }

                        // Definition lists
                        for (const term of document.querySelectorAll("dt")) {
                            const label = normalizeLabel(term.innerText);

                            const value = cleanValue(
                                term.nextElementSibling?.innerText
                            );

                            if (label === "brand" && value) {
                                brand = value;
                            }

                            if (
                                ["model", "model number"].includes(label) &&
                                value
                            ) {
                                model = value;
                            }
                        }

                        // Visible label/value pairs
                        const elements = document.querySelectorAll(
                            "span, div, p, dt, strong"
                        );

                        for (const element of elements) {
                            const label = normalizeLabel(element.innerText);

                            if (
                                !["brand", "model", "model number"].includes(label)
                            ) {
                                continue;
                            }

                            const value = cleanValue(
                                element.nextElementSibling?.innerText
                            );

                            if (label === "brand" && value && !brand) {
                                brand = value;
                            }

                            if (
                                ["model", "model number"].includes(label) &&
                                value &&
                                !model
                            ) {
                                model = value;
                            }
                        }

                        return { brand, model };
                    }

                    // EXTRACT FROM WALMART EMBEDDED JSON
                    function extractFromNextData() {
                        const script = document.getElementById("__NEXT_DATA__");

                        if (!script) {
                            return { brand: null, model: null };
                        }

                        try {
                            const json = JSON.parse(script.textContent);

                            const data =
                                json?.props?.pageProps?.initialData?.data;

                            const product = data?.product || {};

                            let brand = cleanValue(product.brand);
                            let model = cleanValue(product.model);

                            function searchSpecifications(obj, depth = 0) {
                                if (
                                    !obj ||
                                    typeof obj !== "object" ||
                                    depth > 15
                                ) {
                                    return;
                                }

                                if (Array.isArray(obj)) {
                                    for (const item of obj) {
                                        searchSpecifications(item, depth + 1);
                                    }

                                    return;
                                }

                                const label =
                                    obj.name ??
                                    obj.label ??
                                    obj.key ??
                                    obj.attributeName;

                                const value =
                                    obj.value ??
                                    obj.values ??
                                    obj.attributeValue;

                                const normalized = normalizeLabel(label);

                                if (normalized === "brand" && !brand) {
                                    brand = cleanValue(value);
                                }

                                if (
                                    ["model", "model number"].includes(normalized) &&
                                    !model
                                ) {
                                    model = cleanValue(value);
                                }

                                for (const key of Object.keys(obj)) {
                                    searchSpecifications(obj[key], depth + 1);
                                }
                            }

                            searchSpecifications(product);

                            return { brand, model };

                        } catch {
                            return { brand: null, model: null };
                        }
                    }

                    // EXTRACT FROM VISIBLE PAGE TEXT
                    function extractFromPageText() {
                        const lines = (document.body.innerText || "")
                            .replace(/\r/g, "")
                            .split("\n")
                            .map(line => line.trim())
                            .filter(Boolean);

                        let brand = null;
                        let model = null;

                        for (let i = 0; i < lines.length; i++) {
                            const brandMatch = lines[i].match(
                                /^Brand\s*:?\s*(.*)$/i
                            );

                            const modelMatch = lines[i].match(
                                /^Model(?:\sname)?\s*:?\s*(.*)$/i
                            );

                            if (brandMatch) {
                                brand =
                                    cleanValue(brandMatch[1]) ||
                                    cleanValue(lines[i + 1]);
                            }

                            if (modelMatch) {
                                model =
                                    cleanValue(modelMatch[1]) ||
                                    cleanValue(lines[i + 1]);
                            }
                        }

                        return { brand, model };
                    }

                    // Passive fallback: use explicit labelled evidence without opening or clicking the page.
                    if (!/^\/ip\//i.test(location.pathname)) return {ok:false,error:'Open an individual Walmart product page.'};
                    const candidates = [extractFromNextData(), extractFromRows(), extractFromPageText()];
                    const complete = candidates.filter(p=>p.brand && p.model);
                    const identities = new Set(complete.map(p=>`${p.brand.toLowerCase()}|${p.model.toLowerCase()}`));
                    const match = identities.size === 1 ? complete[0] : null;
                    return {ok:true,brand:match?.brand || null,model:match?.model || null};
                }
            });

            const result = injections?.[0]?.result;

            if (!result?.ok) {
                throw new Error(
                    result?.error || "Walmart extraction failed."
                );
            }

            return {
                brand: result.brand || null,
                model: result.model || null
            };

        } catch (error) {
            console.error("Walmart extraction error:", error);

            return {
                brand: null,
                model: null
            };
        }
    }

}

