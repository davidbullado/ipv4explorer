import { expect } from "chai";
import { formatDate } from "./dataInfo";
import { rateLimit } from "../routes/limits";

describe("dataInfo", () => {
    it("formats dates", () => {
        expect(formatDate("2026-12-01T00:00:00.000Z")).to.equal("1 Dec 2026");
        expect(formatDate(null)).to.equal("unknown");
    });
});

describe("rateLimit", () => {
    it("answers 429 beyond the limit, per visitor", () => {
        const limit = rateLimit(2, 60000);
        const statuses: number[] = [];
        const call = (ip: string) => {
            let status = 200;
            const req: any = { header: (h: string) => h === "cf-connecting-ip" ? ip : undefined, socket: {} };
            const res: any = { set: () => res, status: (s: number) => { status = s; return res; }, type: () => res, send: () => res };
            limit(req, res, () => undefined);
            statuses.push(status);
        };
        call("a"); call("a"); call("a"); call("b");
        expect(statuses).to.deep.equal([200, 200, 429, 200]);
    });
});
