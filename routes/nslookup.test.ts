import * as assert from "assert";
import {isPublicIPv4} from "./nslookup";
import {cdata} from "../build-tiles/tilesvg";

describe("/nslookup answers", () => {
    it("gives back public addresses only", () => {
        for (const ip of ["8.8.8.8", "1.1.1.1", "104.16.0.1"]) {
            assert.strictEqual(isPublicIPv4(ip), true, ip);
        }
        for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254",
                          "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "::1", "", "nope"]) {
            assert.strictEqual(isPublicIPv4(ip), false, ip);
        }
    });
});

describe("tile labels", () => {
    it("keep a ']]>' in a name inside the text", () => {
        assert.strictEqual(cdata("Acme"), "<![CDATA[Acme]]>");
        assert.strictEqual(cdata("a]]><script>"), "<![CDATA[a]]]]><![CDATA[><script>]]>");
    });
});
