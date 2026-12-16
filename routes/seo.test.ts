import * as assert from "assert";
import {securityTxt} from "./seo";

describe("security.txt", () => {
    it("gives a contact, an expiry half a year ahead and its own address", () => {
        const txt = securityTxt("https://ipv4.dev.sarl", new Date("2026-12-16T10:00:00Z"));
        assert.ok(/^Contact: mailto:security@ipv4\.dev\.sarl$/m.test(txt));
        assert.ok(/^Expires: 2027-06-16T00:00:00Z$/m.test(txt), txt);
        assert.ok(/^Canonical: https:\/\/ipv4\.dev\.sarl\/\.well-known\/security\.txt$/m.test(txt));
    });
});
