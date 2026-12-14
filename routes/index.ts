/*
 * GET home page.
 */
import express = require('express');
import { IPv4 } from '../ipv4/index';
import { IPv4Range } from '../ipv4/ipv4';
import { getBlockInfo, IBlockInfo } from '../build-tiles/blockInfo';
import { getASNBlocks, getNameBlocks } from '../ip2lite/asnIndex';
import { getCountryBlocks } from '../ip2lite/stats';

const SITE_DESCRIPTION = 'All 4,294,967,296 IPv4 addresses on one map: registries, countries '
    + 'and networks, from the whole Internet down to a single address.';
const IP_REG = /^(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)(\.(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)){3}$/;

function blockSummary(info: IBlockInfo): string {
    const parts: string[] = [];
    if (info.asns.length && info.asns[0].name !== 'No network announced') {
        parts.push(info.asns[0].name + (info.asnTotal > 1 ? ` and ${info.asnTotal - 1} more networks` : ''));
    }
    if (info.countries.length && info.countries[0].name !== '-') {
        parts.push(info.countries[0].name + (info.countryTotal > 1 ? ` and ${info.countryTotal - 1} more countries` : ''));
    }
    if (info.rir) {
        parts.push(info.rir);
    }
    return parts.join(', ');
}

/** title and description of a shared selection (@ip=...), for link previews */
function describe(selection: string): { title: string, description: string } {
    try {
        const asn = /^AS([0-9]{1,10})$/i.exec(selection);
        if (asn) {
            const net = getASNBlocks(Number(asn[1]), 0);
            if (net) {
                return { title: `AS${net.asn} ${net.name}`,
                    description: `${net.name} (AS${net.asn}): ${net.count.toLocaleString('en-US')} IPv4 addresses `
                        + `in ${net.ranges.toLocaleString('en-US')} ranges, highlighted on the map of the IPv4 space.` };
            }
        }
        const country = /^country:([A-Za-z]{2})$/.exec(selection);
        if (country) {
            const c = getCountryBlocks(country[1], 0);
            if (c) {
                return { title: c.name,
                    description: `${c.name}: ${c.count.toLocaleString('en-US')} IPv4 addresses (IP2Location LITE geolocation), `
                        + 'highlighted on the map of the IPv4 space.' };
            }
        }
        if (/^name:/.test(selection)) {
            const net = getNameBlocks(selection.slice(5).replace(/\+/g, ' '), 0);
            if (net) {
                return { title: net.name,
                    description: `${net.name}: ${net.networks.length} networks, ${net.count.toLocaleString('en-US')} IPv4 addresses `
                        + 'highlighted on the map of the IPv4 space.' };
            }
        }
        const range = IPv4Range.newIPv4RangeFromString(selection);
        if (range && range.pRange <= 32) {
            const size = Math.pow(2, 32 - range.pRange);
            const ip = range.pIpStart.pVal;
            const info = getBlockInfo(new IPv4(ip - (ip % size)), range.pRange);
            return { title: info.cidr, description: `${info.cidr} (${info.count.toLocaleString('en-US')} addresses): ${blockSummary(info)}.` };
        }
        if (IP_REG.test(selection)) {
            const info = getBlockInfo(IPv4.newIPv4FromString(selection), 32);
            return { title: selection, description: `${selection}: ${blockSummary(info)}.` };
        }
    } catch (e) {
        // no details: generic description
    }
    return { title: selection, description: SITE_DESCRIPTION };
}

function renderShared(req: express.Request, res: express.Response) {
    const ip = String(req.params.ip).slice(0, 200);
    const d = describe(ip);
    res.render('index', { title: d.title + ' · IPv4 Explorer', description: d.description,
        myip: ip, zoomlevel: req.params.zoom });
}

const router = express.Router();


function myIp(req) {
    const ips = req.header('x-forwarded-for') ;
    const tabIp = ips ? ips.split(', ') : [] ;
    for (let i=0; i < tabIp.length; i++){
        if (req.header('x-real-ip') !== tabIp[i]) {
            return tabIp[i] ;
        }
    }
    return req.connection.remoteAddress;
}


router.get('/', (req: express.Request, res: express.Response) => {
    /*
    let renderIndex = () => res.render('index', { title: 'IPv4 Explorer', myip: req.header('x-forwarded-for') || req.connection.remoteAddress });

    if (!ip2lite.default.ipArray) {
        ip2lite.start(renderIndex);
        
    } else {
        //res.render('index', { title: 'Express', myip: req.header('x-forwarded-for') || req.connection.remoteAddress });
        renderIndex();
    }
    */
    res.render('index', { title: 'IPv4 Explorer', description: SITE_DESCRIPTION, myip: myIp(req)});
    
});

router.get('/@zoom=:zoom&ip=:ip', renderShared);
// no selection, only the zoom level (e.g. after zooming on the home page)
router.get('/@zoom=:zoom', (req: express.Request, res: express.Response) => {
    res.render('index', { title: 'IPv4 Explorer', description: SITE_DESCRIPTION, myip: myIp(req),
        zoomlevel: req.params.zoom });
});
router.get('/@ip=:ip&zoom=:zoom', renderShared);

router.get('/ip', (req: express.Request, res: express.Response) => {
    // the visitor's address (IPv4 or IPv6), used by the "You are here" button
    res.set('Cache-Control', 'no-store');
    res.type('text').send(myIp(req));
});

export default router;