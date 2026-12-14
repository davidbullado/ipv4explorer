import express = require("express");
import path = require("path");
import whois = require('whois');
import dns = require('dns');
import { execFile } from 'child_process';
import {IPv4} from "../ipv4";
import {IPv4Range} from "../ipv4/ipv4";
import {filterOnIpWhois} from "../build-tiles/ipDetails";
import {IWhois} from "../ip2lite/ip2lite";
import { getRIR, getRIRWhoisHost } from "../ip2lite/rir";

const router: express.Router = express.Router();

// thanks https://stackoverflow.com/questions/4460586/javascript-regular-expression-to-check-for-ip-addresses
const IP_PART = "(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)";
const FULL_REG = new RegExp("^" + IP_PART + "\\." + IP_PART + "\\." + IP_PART + "\\." + IP_PART + "(/[0-9]{1,2})?$");
const NS_REG = /^[a-zA-Z0-9][a-zA-Z0-9-]{1,61}[a-zA-Z0-9](?:\.[a-zA-Z]{2,})+$/;
const HOST_REG = /^[a-zA-Z0-9][a-zA-Z0-9.-]*$/;
// answers meaning "nothing registered with exactly this query" (ARIN, RIPE-like databases)
const NO_MATCH = /No match found|no entries found|%ERROR:101/i;
// servers the visitor can pick (?server=...); any other value means "automatic"
export const WHOIS_SERVERS: string[] = [
    "whois.arin.net", "whois.ripe.net", "whois.apnic.net", "whois.lacnic.net",
    "whois.afrinic.net", "whois.iana.org", "whois.radb.net",
];

function chosenServer(req: express.Request): string {
    const server = typeof req.query.server === "string" ? req.query.server : "";
    return WHOIS_SERVERS.indexOf(server) >= 0 ? server : null;
}

router.get("/:ip", (req: express.Request, res: express.Response) => {
    let ip = req.params.ip.replace('_-_','/');

    if (FULL_REG.test(ip)) {
        // standard CIDR notation: a.b.c.d/n is 2^(32-n) addresses
        let iprange: IPv4[];
        const cidr = IPv4Range.newIPv4RangeFromString(ip);
        if (cidr) {
            iprange = [cidr.pIpStart, cidr.pIpEnd];
        } else {
            const myip = IPv4.newIPv4FromString(ip);
            iprange = [myip, myip];
        }
        // whois server of the registry managing this range (NRO delegations),
        // or of the IANA /8 table as fallback
        let host: string = chosenServer(req) || getRIRWhoisHost(getRIR(iprange[0].pVal, iprange[1].pVal));
        if (!host) {
            const iWhois: IWhois[] = filterOnIpWhois(iprange[0], iprange[1]);
            host = iWhois.length > 0 ? iWhois[0].host : null;
        }
        // execFile: no shell, arguments are passed as-is (no command injection)
        const server: string[] = host && HOST_REG.test(host) ? ["-h", host] : [];
        const lookup = (query: string, done: (out: string) => void) =>
            execFile("whois", server.concat([query]), { timeout: 15000 }, (error, stdout) => done(stdout || ""));
        const send = (out: string) => {
            // the server that answered, shown above the record
            res.set("X-Whois-Server", server.length ? server[1] : "default");
            res.type("text");
            res.send(out);
        };
        lookup(ip, (out: string) => {
            // ARIN only matches a block registered exactly as asked
            // ("No match found for 114.59.0.0/18"): ask again with the first
            // address, which returns the network containing it
            if (cidr && NO_MATCH.test(out)) {
                lookup(cidr.pIpStart.toString(), send);
            } else {
                send(out);
            }
        });
        /*
        whois.lookup(req.params.ip, function(err, data) {
            res.type("text");
            res.send(data);
        });
        */
    } else if (NS_REG.test(ip)) {
        dns.lookup(ip, function(err, data) {
            if (err) {
                return res.status(204).send();
            }
            const server = chosenServer(req);
            const options = server ? { server } : {};
            whois.lookup(data, options, function(err, data) {
                res.set("X-Whois-Server", server || "default");
                res.type("text");
                res.send(data);
            });
        });
    } else {
        res.status(204).send();
    }
});

export default router;