import * as assert from "assert";
import {parseInfoParams} from "./info";

describe("/info parameters", () => {
    it("accepts map points and zoom levels", () => {
        assert.deepStrictEqual(parseInfoParams({x: "0", y: "0", z: "0"}), {x: 0, y: 0, z: 0});
        assert.deepStrictEqual(parseInfoParams({x: "65535", y: "65535", z: "16"}), {x: 1024, y: 1024, z: 16});
    });
    it("refuses what would hang or crash the server", () => {
        for (const z of ["Infinity", "-1", "17", "1e3", "NaN", "", "2.5"]) {
            assert.strictEqual(parseInfoParams({x: "0", y: "0", z}), null, z);
        }
        for (const v of ["Infinity", "-1", "65536", "1e4", "0x10"]) {
            assert.strictEqual(parseInfoParams({x: v, y: "0", z: "4"}), null, v);
            assert.strictEqual(parseInfoParams({x: "0", y: v, z: "4"}), null, v);
        }
    });
});
