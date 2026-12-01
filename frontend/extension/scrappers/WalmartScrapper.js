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
                    const sleep = ms =>
                        new Promise(resolve => setTimeout(resolve, ms));

                    // WAIT FOR AN ELEMENT
                    async function waitForElement(selector, timeout = 1000) {
                        const start = Date.now();

                        while (Date.now() - start < timeout) {
                            const element = document.querySelector(selector);

                            if (element) return element;

                            await sleep(100);
                        }

                        return null;
                    }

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

                            searchSpecifications(data);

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

                    // MAIN EXTRACTION
                    let openedTrigger = null;

                    try {
                        // Get all available chevrons.
                        const chevrons = Array.from(
                            document.querySelectorAll(
                                "i.ld.ld-ChevronDown.pa0"
                            )
                        );

                        let specificationsButton = null;

                        // Try each chevron.
                        for (const chevron of chevrons) {
                            const trigger =
                                chevron.closest(
                                    "button, [role='button'], a"
                                ) || chevron;

                            trigger.click();

                            openedTrigger = trigger;

                            specificationsButton = await waitForElement(
                                ".ld_CJ.ld_CP.pl0.underline.ph3",
                                1000
                            );

                            if (specificationsButton) {
                                break;
                            }

                            // Close unsuccessful chevron.
                            trigger.click();

                            openedTrigger = null;
                        }

                        // No supported specifications section found.
                        if (!specificationsButton) {
                            return {
                                ok: true,
                                brand: "Walmart Specific page not supported",
                                model: "Walmart Specific page not supported"
                            };
                        }

                        // Open detailed specifications.
                        specificationsButton.click();

                        await sleep(200);

                        // Extract product information.
                        const rows = extractFromRows();
                        const embedded = extractFromNextData();
                        const pageText = extractFromPageText();

                        const brand =
                            rows.brand ||
                            embedded.brand ||
                            pageText.brand ||
                            null;

                        const model =
                            rows.model ||
                            embedded.model ||
                            pageText.model ||
                            null;

                        // Click button after brand extraction.
                        if (brand) {
                            const button = await waitForElement(
                                ".ld_A7.ld_A9.ld_BB",
                                500
                            );

                            if (button) {
                                button.click();
                            }
                        }

                        return {
                            ok: true,
                            brand,
                            model
                        };

                    } finally {
                        // Close the chevron we opened.
                        if (openedTrigger) {
                            openedTrigger.click();
                        }
                    }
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

