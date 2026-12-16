import express = require("express");
import dns = require('dns');
import net = require('net');

const router: express.Router = express.Router();

const NS_REG = /^[a-zA-Z0-9][a-zA-Z0-9-]{1,61}[a-zA-Z0-9](?:\.[a-zA-Z]{2,})+$/;

// Addresses that say something about the server's own network rather than
// the Internet (RFC 6890): never given back, so that the server's resolver
// does not reveal internal names.
const NOT_PUBLIC = new net.BlockList();
for (const [ip, prefix] of [
    ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
    ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16],
    ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as [string, number][]) {
    NOT_PUBLIC.addSubnet(ip, prefix, "ipv4");
}

export function isPublicIPv4(ip: string): boolean {
    return net.isIPv4(ip) && !NOT_PUBLIC.check(ip, "ipv4");
}

router.get("/:ns", (req: express.Request, res: express.Response) => {
    if (!NS_REG.test(req.params.ns)) {
        return res.status(204).send();
    }
    // the map only has IPv4 addresses
    dns.lookup(req.params.ns, { family: 4 }, (err, address) => {
        if (err || !isPublicIPv4(address)) {
            return res.status(204).send();
        }
        res.type("text");
        res.send(address);
    });
});

export default router;
