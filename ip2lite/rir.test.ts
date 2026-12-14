import { expect } from 'chai';
import 'mocha';
import { parseRIR, setRIRTable, getRIR, getRIRWhoisHost, getStatusCounts, getStatusRanges, STATUS_AVAILABLE } from "./rir";
import { IPv4 } from "../ipv4/ipv4";

const ip = (s: string) => IPv4.newIPv4FromString(s).pVal;

const SAMPLE = `2|nro|20261212|5|19821213|20261212|+0000
nro|*|ipv4|*|5|summary
iana|ZZ|ipv4|0.0.0.0|16777216|19810901|reserved|ietf|iana
apnic|AU|ipv4|1.0.0.0|16777216|20110811|assigned|A91872ED|e-stats
arin|US|ipv4|2.0.0.0|8388608|19910101|assigned|X|e-stats
ripencc|FR|ipv4|2.128.0.0|8388608|20100101|assigned|Y|e-stats
ripencc|ZZ|asn|0|1|20140311|reserved|ietf|iana
lacnic|BR|ipv4|3.0.0.0|256|20200101|assigned|Z|e-stats
`;

describe("RIR delegations", function () {
    beforeEach(() => setRIRTable(parseRIR(SAMPLE)));
    after(() => setRIRTable(null));

    it("ignores the header, summary and non ipv4 lines", function () {
        expect(parseRIR(SAMPLE).start.length).to.equal(5);
    });
    it("finds the registry of a single IP", function () {
        expect(getRIR(ip("1.2.3.4"), ip("1.2.3.4"))).to.equal("APNIC");
        expect(getRIR(ip("2.200.0.1"), ip("2.200.0.1"))).to.equal("RIPE");
        expect(getRIR(ip("3.0.0.255"), ip("3.0.0.255"))).to.equal("LACNIC");
    });
    it("returns an empty name for IANA space", function () {
        expect(getRIR(ip("0.1.2.3"), ip("0.1.2.3"))).to.equal("");
    });
    it("picks the registry with the most addresses in a block", function () {
        // 2.0.0.0/8: half ARIN, half RIPE -> first one wins on a tie
        expect(getRIR(ip("2.0.0.0"), ip("2.255.255.255"))).to.equal("ARIN");
        // 2.64.0.0 - 2.255.255.255: 1/3 ARIN, 2/3 RIPE
        expect(getRIR(ip("2.64.0.0"), ip("2.255.255.255"))).to.equal("RIPE");
    });
    it("returns null outside the table or without table", function () {
        expect(getRIR(ip("9.9.9.9"), ip("9.9.9.9"))).to.equal(null);
        setRIRTable(null);
        expect(getRIR(ip("1.2.3.4"), ip("1.2.3.4"))).to.equal(null);
    });
    it("gives the whois server of a registry", function () {
        expect(getRIRWhoisHost("LACNIC")).to.equal("whois.lacnic.net");
        expect(getRIRWhoisHost("")).to.equal(null);
        expect(getRIRWhoisHost(null)).to.equal(null);
    });
});

describe("RIR pools", function () {
    const POOLS = `apnic|ZZ|ipv4|103.0.0.0|1024|20261212|available||e-stats
apnic|ZZ|ipv4|103.0.4.0|1024|20261212|available||e-stats
apnic|ZZ|ipv4|103.1.0.0|256|20261212|reserved||e-stats
afrinic|ZZ|ipv4|102.0.0.0|256|20261212|available||e-stats
arin|US|ipv4|8.0.0.0|256|19921201|allocated|X|e-stats
`;
    beforeEach(() => setRIRTable(parseRIR(POOLS)));
    after(() => setRIRTable(null));

    it("counts available and reserved space per registry", function () {
        const c = getStatusCounts();
        const apnic = c.filter((r) => r.name === "APNIC")[0];
        expect(apnic).to.deep.equal({ name: "APNIC", available: 2048, reserved: 256, delegated: 0 });
        expect(c.filter((r) => r.name === "ARIN")[0].delegated).to.equal(256);
    });
    it("lists available ranges, contiguous ones merged", function () {
        expect(getStatusRanges(STATUS_AVAILABLE, "APNIC")).to.deep.equal([ip("103.0.0.0"), ip("103.0.7.255")]);
        expect(getStatusRanges(STATUS_AVAILABLE, null)).to.have.length(4);
    });
});
