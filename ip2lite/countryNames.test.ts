import { expect } from "chai";
import { countryName } from "./countryNames";

describe("countryName", () => {
    it("uses the common English names", () => {
        expect(countryName("TW", "Taiwan (Province of China)")).to.equal("Taiwan");
        expect(countryName("KR", "Korea (the Republic of)")).to.equal("South Korea");
        expect(countryName("GB", "United Kingdom of Great Britain and Northern Ireland")).to.equal("United Kingdom");
        expect(countryName("HK", "Hong Kong")).to.equal("Hong Kong");
    });
    it("keeps the label without a country code", () => {
        expect(countryName("-", "-")).to.equal("-");
    });
});
