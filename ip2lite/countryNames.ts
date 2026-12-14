/**
 * Common English country names. IP2Location gives the official ISO 3166
 * short names ("Taiwan (Province of China)", "Korea (the Republic of)",
 * "United Kingdom of Great Britain and Northern Ireland"...); the names people
 * use come from the ICU data of Node.js, with a few adjustments.
 */
const OVERRIDES: { [code: string]: string } = {
    HK: "Hong Kong",
    MO: "Macao",
    CD: "DR Congo",
    CG: "Republic of the Congo",
    PS: "Palestine",
};

let names: { of(code: string): string } = null;
try {
    names = new (Intl as any).DisplayNames(["en"], { type: "region" });
} catch (e) {
    names = null;  // no ICU data: keep the names of the data
}

/** common name of a country (ISO 3166-1 alpha-2), or the given label */
export function countryName(code: string, label: string): string {
    if (!/^[A-Z]{2}$/.test(code || "")) {
        return label;
    }
    if (OVERRIDES[code]) {
        return OVERRIDES[code];
    }
    try {
        const name = names ? names.of(code) : null;
        // ICU answers the code itself when it does not know it
        return name && name !== code ? name : label;
    } catch (e) {
        return label;
    }
}
