import { expect } from "chai";
import { buildASNIndex, searchASN, getASNBlocks, rangeToCidrs } from "./asnIndex";

describe("asnIndex", () => {
    before(() => {
        buildASNIndex([
            { start: 0, end: 16777215, asn: "-", name: "-" },
            { start: 134744064, end: 134744319, asn: "15169", name: "Google LLC" },      // 8.8.8.0/24
            { start: 134744320, end: 134744575, asn: "15169", name: "Google LLC" },      // 8.8.9.0/24, contiguous
            { start: 16777216, end: 16777471, asn: "13335", name: "Cloudflare Inc" },    // 1.0.0.0/24
            { start: 28536832, end: 28538879, asn: "396982", name: "Google LLC" },       // /21
        ]);
    });

    it("finds a network by number", () => {
        expect(searchASN("AS15169").map((r) => r.asn)).to.deep.equal([15169]);
        expect(searchASN("13335")[0].name).to.equal("Cloudflare Inc");
        expect(searchASN("AS1")).to.deep.equal([]);
    });

    it("finds networks by name, largest first", () => {
        expect(searchASN("google").map((r) => r.asn)).to.deep.equal([396982, 15169]);
        expect(searchASN("google llc")).to.have.length(2);
        expect(searchASN("-")).to.deep.equal([]);
    });

    it("merges contiguous ranges into CIDR blocks", () => {
        const b = getASNBlocks(15169);
        expect(b.count).to.equal(512);
        expect(b.ranges).to.equal(1);
        expect(b.blocks).to.deep.equal([[134744064, 23]]);
        expect(b.largest).to.deep.equal(["8.8.8.0/23"]);
        expect(getASNBlocks(1)).to.equal(null);
    });

    it("splits a range into aligned blocks", () => {
        expect(rangeToCidrs(0, 255)).to.deep.equal([[0, 24]]);
        expect(rangeToCidrs(1, 6)).to.deep.equal([[1, 32], [2, 31], [4, 31], [6, 32]]);
        expect(rangeToCidrs(0, 4294967295)).to.deep.equal([[0, 0]]);
    });
});
