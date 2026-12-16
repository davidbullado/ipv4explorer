/*
 * GET home page.
 */
import express = require('express');
import { IPv4 } from '../ipv4/index';
import { IPv4Range } from '../ipv4/ipv4';
import { getBlockInfo, IBlockInfo } from '../build-tiles/blockInfo';
import { getASNBlocks, getNameBlocks } from '../ip2lite/asnIndex';
import { getCountryBlocks, getAvailableBlocks } from '../ip2lite/stats';
import { rateLimit } from './limits';

const SITE_DESCRIPTION = 'All 4,294,967,296 IPv4 addresses on one map: registries, countries '
    + 'and networks, from the whole Internet down to a single address.';
const HOME_TITLE = 'IPv4 Explorer: map of every IPv4 address, its registry, country and network';
const HOME_HEADING = 'IPv4 Explorer: the whole IPv4 address space on one map';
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
function describe(selection: string): { title: string, description: string, known?: boolean } {
    try {
        const asn = /^AS([0-9]{1,10})$/i.exec(selection);
        if (asn) {
            const net = getASNBlocks(Number(asn[1]), 0);
            if (net) {
                return { title: `AS${net.asn} ${net.name}`,
                    description: `${net.name} (AS${net.asn}): ${net.count.toLocaleString('en-US')} IPv4 addresses `
                        + `in ${net.ranges.toLocaleString('en-US')} ranges, highlighted on the map of the IPv4 space.`, known: true };
            }
        }
        const available = /^available:(ARIN|RIPE|APNIC|LACNIC|AFRINIC|IANA)$/.exec(selection);
        if (available) {
            const a = getAvailableBlocks(available[1], 0);
            return { title: `IPv4 addresses still available at ${available[1]}`,
                description: `${a.count.toLocaleString('en-US')} IPv4 addresses are still free in the pool of ${available[1]}, `
                    + `in ${a.ranges.toLocaleString('en-US')} ranges, highlighted on the map of the IPv4 space.`, known: true };
        }
        const country = /^country:([A-Za-z]{2})$/.exec(selection);
        if (country) {
            const c = getCountryBlocks(country[1], 0);
            if (c) {
                return { title: c.name,
                    description: `${c.name}: ${c.count.toLocaleString('en-US')} IPv4 addresses (IP2Location LITE geolocation), `
                        + 'highlighted on the map of the IPv4 space.', known: true };
            }
        }
        if (/^name:/.test(selection)) {
            const net = getNameBlocks(selection.slice(5).replace(/\+/g, ' '), 0);
            if (net) {
                return { title: net.name,
                    description: `${net.name}: ${net.networks.length} networks, ${net.count.toLocaleString('en-US')} IPv4 addresses `
                        + 'highlighted on the map of the IPv4 space.', known: true };
            }
        }
        const range = IPv4Range.newIPv4RangeFromString(selection);
        if (range && range.pRange <= 32) {
            const size = Math.pow(2, 32 - range.pRange);
            const ip = range.pIpStart.pVal;
            const info = getBlockInfo(new IPv4(ip - (ip % size)), range.pRange);
            return { title: `${info.cidr}: ${blockSummary(info)}`, description: `${info.cidr} (${info.count.toLocaleString('en-US')} addresses): ${blockSummary(info)}.`, known: true };
        }
        if (IP_REG.test(selection)) {
            const info = getBlockInfo(IPv4.newIPv4FromString(selection), 32);
            return { title: `${selection}: ${blockSummary(info)}`, description: `${selection}: ${blockSummary(info)}. `
                + 'See its registry, country, network and whois record on the map of the IPv4 space.', known: true };
        }
    } catch (e) {
        // no details: generic description
    }
    return { title: selection, description: SITE_DESCRIPTION };
}

/** zoom at which a selection is best seen: the canonical address of its page */
export function canonicalZoom(selection: string): number {
    if (IP_REG.test(selection)) {
        return 16;
    }
    const range = IPv4Range.newIPv4RangeFromString(selection);
    if (range) {
        return Math.max(1, Math.min(16, Math.floor(range.pRange / 2)));
    }
    return 2;
}

/** the page of a selection, e.g. /@ip=8.8.0.0%2F16&zoom=8 */
export function selectionPath(selection: string): string {
    return '/@ip=' + encodeURIComponent(selection) + '&zoom=' + canonicalZoom(selection);
}

function renderShared(req: express.Request, res: express.Response) {
    const ip = String(req.params.ip).slice(0, 200);
    const d = describe(ip);
    res.render('index', { title: d.title + ' · IPv4 Explorer', description: d.description,
        heading: d.title, myip: ip, zoomlevel: req.params.zoom,
        // one address per selection for search engines, whatever the zoom;
        // unknown selections are not indexed
        canonical: d.known ? res.locals.siteUrl + selectionPath(ip) : null,
        noindex: !d.known });
}

export { describe };

const router = express.Router();
// pages are rendered for each visit (not cached by Cloudflare), and a shared
// selection computes its block: at most 120 pages a minute per visitor
const pageLimit = rateLimit(120, 60000);


function myIp(req) {
    // through Cloudflare (proxy or tunnel): the visitor's address
    const cf = req.header('cf-connecting-ip');
    if (cf) {
        return cf;
    }
    const ips = req.header('x-forwarded-for') ;
    const tabIp = ips ? ips.split(', ') : [] ;
    for (let i=0; i < tabIp.length; i++){
        if (req.header('x-real-ip') !== tabIp[i]) {
            return tabIp[i] ;
        }
    }
    return req.connection.remoteAddress;
}


router.get('/', pageLimit, (req: express.Request, res: express.Response) => {
    /*
    let renderIndex = () => res.render('index', { title: 'IPv4 Explorer', myip: req.header('x-forwarded-for') || req.connection.remoteAddress });

    if (!ip2lite.default.ipArray) {
        ip2lite.start(renderIndex);
        
    } else {
        //res.render('index', { title: 'Express', myip: req.header('x-forwarded-for') || req.connection.remoteAddress });
        renderIndex();
    }
    */
    res.render('index', { title: HOME_TITLE, description: SITE_DESCRIPTION, heading: HOME_HEADING, home: true,
        canonical: res.locals.siteUrl + '/', myip: myIp(req)});
    
});

router.get('/@zoom=:zoom&ip=:ip', pageLimit, renderShared);
// no selection, only the zoom level (e.g. after zooming on the home page)
router.get('/@zoom=:zoom', pageLimit, (req: express.Request, res: express.Response) => {
    res.render('index', { title: HOME_TITLE, description: SITE_DESCRIPTION, heading: HOME_HEADING, home: true,
        canonical: res.locals.siteUrl + '/', myip: myIp(req), zoomlevel: req.params.zoom });
});
router.get('/@ip=:ip&zoom=:zoom', pageLimit, renderShared);
// a selection without a zoom level (the map did not zoom since the page loaded)
router.get('/@ip=:ip', pageLimit, (req: express.Request, res: express.Response) => {
    req.params.zoom = String(canonicalZoom(String(req.params.ip)));
    renderShared(req, res);
});

router.get('/ip', (req: express.Request, res: express.Response) => {
    // the visitor's address (IPv4 or IPv6), used by the "You are here" button
    res.set('Cache-Control', 'no-store');
    res.type('text').send(myIp(req));
});

export default router;