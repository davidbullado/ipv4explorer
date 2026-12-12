import express = require("express");
import path = require("path");
import whois = require('whois');
import dns = require('dns');
import { execFile } from 'child_process';
import {IPv4} from "../ipv4";
import {filterOnIpWhois} from "../build-tiles/ipDetails";
import {IWhois} from "../ip2lite/ip2lite";

const router: express.Router = express.Router();

// thanks https://stackoverflow.com/questions/4460586/javascript-regular-expression-to-check-for-ip-addresses
const IP_PART = "(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)";
const FULL_REG = new RegExp("^" + IP_PART + "\\." + IP_PART + "\\." + IP_PART + "\\." + IP_PART + "(/[0-9]{1,2})?$");
const NS_REG = /^[a-zA-Z0-9][a-zA-Z0-9-]{1,61}[a-zA-Z0-9](?:\.[a-zA-Z]{2,})+$/;
const HOST_REG = /^[a-zA-Z0-9][a-zA-Z0-9.-]*$/;

router.get("/:ip", (req: express.Request, res: express.Response) => {
    let ip = req.params.ip.replace('_-_','/');

    if (FULL_REG.test(ip)) {
        let iWhois: IWhois[];
        let iprange = IPv4.newIPv4FromRange(ip);
        if (iprange.length == 2) {
            iWhois = filterOnIpWhois(iprange[0], iprange[1]);
        } else {
            let myip = IPv4.newIPv4FromString(ip);
            iWhois = filterOnIpWhois(myip, myip);
        }
        // execFile: no shell, arguments are passed as-is (no command injection)
        const args: string[] = [];
        if (iWhois.length > 0 && HOST_REG.test(iWhois[0].host)) {
            args.push("-h", iWhois[0].host);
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