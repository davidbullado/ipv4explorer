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
        let host: string = getRIRWhoisHost(getRIR(iprange[0].pVal, iprange[1].pVal));
        if (!host) {
            const iWhois: IWhois[] = filterOnIpWhois(iprange[0], iprange[1]);
            host = iWhois.length > 0 ? iWhois[0].host : null;
        }
        // execFile: no shell, arguments are passed as-is (no command injection)
        const args: string[] = [];
        if (host && HOST_REG.test(host)) {
            args.push("-h", host);
        }
        args.push(ip);
        execFile("whois", args, { timeout: 15000 }, function(error, stdout, stderr){
            res.type("text");
            res.send(stdout);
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
            whois.lookup(data, function(err, data) {
                res.type("text");
                res.send(data);
            });
        });
    } else {
        res.status(204).send();
    }
});

export default router;