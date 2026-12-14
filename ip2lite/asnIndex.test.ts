import { expect } from "chai";
import { buildASNIndex, searchASN, getASNBlocks, getNameBlocks, rangeToCidrs, toBlocks, topNetworks, topOrganisations } from "./asnIndex";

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
        expect(searchASN("AS15169").map((r) => r.asns)).to.deep.equal([[15169]]);
        expect(searchASN("13335")[0].name).to.equal("Cloudflare Inc");
        expect(searchASN("AS1")).to.deep.equal([]);
    });

    it("groups networks with the same name, largest first", () => {
        const r = searchASN("google");
        expect(r).to.have.length(1);
        expect(r[0].asns).to.deep.equal([396982, 15169]);
        expect(r[0].count).to.equal(2048 + 512);
        expect(searchASN("inc").map((g) => g.name)).to.deep.equal(["Cloudflare Inc"]);
        expect(searchASN("-")).to.deep.equal([]);
    });

    it("merges the blocks of every network with a name", () => {
        const b = getNameBlocks("GOOGLE LLC");
        expect(b.networks.map((n) => n.asn)).to.deep.equal([396982, 15169]);
        expect(b.count).to.equal(2560);
        expect(b.blocks).to.deep.equal([[134744064, 23, 0], [28536832, 21, 0]].sort((x, y) => x[0] - y[0]));
        expect(getNameBlocks("nobody")).to.equal(null);
    });

    it("merges contiguous ranges into CIDR blocks", () => {
        const b = getASNBlocks(15169);
        expect(b.count).to.equal(512);
        expect(b.ranges).to.equal(1);
        expect(b.blocks).to.deep.equal([[134744064, 23, 0]]);
        expect(b.largest).to.deep.equal(["8.8.8.0/23"]);
        expect(getASNBlocks(1)).to.equal(null);
    });

    it("keeps the largest blocks when there are too many", () => {
        // 0.0.0.1 (/32), 0.0.0.2-3 (/31), 0.0.1.0-255 (/24)
        const b = toBlocks([1, 3, 256, 511], 2);
        expect(b.truncated).to.equal(true);
        expect(b.blocks).to.deep.equal([[2, 31, 0], [256, 24, 0]]);
        expect(toBlocks([1, 3], 10).truncated).to.equal(false);
    });

    it("ranks networks and organisations", () => {
        expect(topNetworks(2).map((n) => n.asn)).to.deep.equal([396982, 15169]);
        const orgs = topOrganisations(5);
        expect(orgs[0]).to.deep.equal({ name: "Google LLC", networks: 2, count: 2560 });
    });

    it("splits a range into aligned blocks", () => {
        expect(rangeToCidrs(0, 255)).to.deep.equal([[0, 24]]);
        expect(rangeToCidrs(1, 6)).to.deep.equal([[1, 32], [2, 31], [4, 31], [6, 32]]);
        expect(rangeToCidrs(0, 4294967295)).to.deep.equal([[0, 0]]);
    });
});

import { parseRIR, setRIRTable } from "./rir";

describe("toBlocks registries", () => {
    after(() => setRIRTable(null));
    it("gives the registry of each block", () => {
        setRIRTable(parseRIR("arin|US|ipv4|0.0.0.0|256|20200101|allocated|X|e-stats\n"
            + "ripencc|FR|ipv4|0.0.1.0|256|20200101|allocated|Y|e-stats\n"));
        expect(toBlocks([0, 511], 10).blocks).to.deep.equal([[0, 23, 1]]);
        expect(toBlocks([0, 255, 256, 300], 10).blocks.map((b) => b[2])).to.deep.equal([1, 2, 2, 2, 2]);
    });
});
