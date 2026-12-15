import debug = require("debug");
import express = require("express");
import path = require("path");
import fs = require('fs');
import crypto = require('crypto');

import routes from "./routes/index";
import tiles, { computeTileVersion, setTileVersion } from "./routes/tiles";
import whois from "./routes/whois";
import nslookup from "./routes/nslookup";
import info from "./routes/info";
import block from "./routes/block";
import search from "./routes/search";
import seo from "./routes/seo";
import { rateLimit, concurrencyLimit } from "./routes/limits";

import { loadData } from "./ip2lite";
import { getDataSources, formatDate, dataFingerprint } from "./ip2lite/dataInfo";
import { AddressInfo } from 'net';


//Load data from csv
loadData() ;

var app = express();

// view engine setup
app.set('views', path.join(__dirname, 'client/views'));
app.set('view engine', 'pug');

// IPv4-only address lookup (e.g. https://v4.example.org/ip), used by the page
// to place visitors who browse over IPv6
const ipv4Lookup: string = process.env.IPV4_LOOKUP_URL || "";
// version of the client bundle in its URL: browsers (and Cloudflare, which
// tells them to keep static files for hours) fetch the new one after a deploy
const bundleFile: string = path.join(__dirname, 'dist', 'bundle.js');
app.locals.assetVersion = fs.existsSync(bundleFile)
    ? crypto.createHash('sha1').update(fs.readFileSync(bundleFile)).digest('hex').slice(0, 12)
    : String(Date.now());
app.locals.dataDates = getDataSources().map((s) => formatDate(s.date));
app.locals.tileVersion = computeTileVersion([dataFingerprint()]);
setTileVersion(app.locals.tileVersion);
app.locals.ipv4Lookup = /^https:\/\/[a-zA-Z0-9.-]+\/ip$/.test(ipv4Lookup) ? ipv4Lookup : "";

// security headers: the page only runs its own bundle (no inline script), and
// loads nothing from other sites (except the IPv4 lookup)
app.disable('x-powered-by');
const lookupOrigin: string = app.locals.ipv4Lookup ? new URL(app.locals.ipv4Lookup).origin : "";
const csp: string = [
    "default-src 'self'",
    "script-src 'self'",
    // Leaflet and the bundle's CSS set inline styles
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data:",
    ("connect-src 'self' " + lookupOrigin).trim(),
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
].join("; ");
app.use((req, res, next) => {
    res.set({
        'Content-Security-Policy': csp,
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), interest-cohort=()',
    });
    if (app.get('env') === 'production') {
        res.set('Strict-Transport-Security', 'max-age=15552000');
    }
    next();
});

app.use(express.static(path.join(__dirname, 'dist')));

// Styles, fonts and icons of the libraries, served by the site itself rather
// than by CDNs, which would receive the address of every visitor. The version
// in the path lets browsers and Cloudflare keep them for a year.
const VENDOR: [string, string, string][] = [
    // [name in the URL, npm package, folder served]
    ["leaflet", "leaflet", "dist"],
    ["font-awesome", "font-awesome", ""],
    ["flag-icons", "flag-icons", ""],
    ["roboto-mono", "@fontsource/roboto-mono", ""],
];
app.locals.vendor = {};
for (const [name, pkg, folder] of VENDOR) {
    const dir = path.join(__dirname, "node_modules", pkg);
    const version: string = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")).version;
    const url = "/vendor/" + name + "-" + version;
    app.locals.vendor[name] = url;
    app.use(url, express.static(path.join(dir, folder), { index: false, immutable: true, maxAge: "365d" }));
}

// data freshness, for an uptime monitor: 503 when the daily refresh is failing
app.get('/health', (req, res) => {
    const sources = getDataSources();
    const stale = sources.some((s) => s.stale);
    res.set('Cache-Control', 'no-store');
    res.status(stale ? 503 : 200).json({ status: stale ? 'stale data' : 'ok', sources });
});

// one address per page for search engines: http visitors (Cloudflare tells
// their scheme in CF-Visitor) are sent to https
app.use((req, res, next) => {
    if (app.get('env') === 'production' && /"scheme":"http"/.test(req.header('cf-visitor') || '')) {
        return res.redirect(301, 'https://' + req.get('host') + req.originalUrl);
    }
    next();
});

// absolute address of the page, for link previews (Open Graph)
app.use((req, res, next) => {
    // Cloudflare tells the visitor's scheme (through a tunnel, the request
    // reaches the server in plain http)
    const proto = req.secure || req.header('x-forwarded-proto') === 'https'
        || /"scheme":"https"/.test(req.header('cf-visitor') || '') ? 'https' : 'http';
    res.locals.siteUrl = proto + '://' + req.get('host');
    res.locals.pageUrl = res.locals.siteUrl + req.originalUrl;
    next();
});

app.use('/', seo);
app.use('/', routes);
app.use('/tiles', tiles);
// each whois query runs a process and queries a registry: limited per
// visitor and in total; lookups and block details only per visitor
app.use('/whois', rateLimit(20, 60000), concurrencyLimit(4), whois);
app.use('/nslookup', rateLimit(60, 60000), nslookup);
app.use('/info', rateLimit(300, 60000), info);
app.use('/block', rateLimit(300, 60000), block);
app.use('/search', rateLimit(60, 60000), search);

// catch 404 and forward to error handler
app.use(function (req, res, next) {
    var err = new Error('Not Found');
    err['status'] = 404;
    next(err);
});

// error handlers

// development error handler
// will print stacktrace
if (app.get('env') === 'development') {
    app.use((err: any, req, res, next) => {
        res.status(err['status'] || 500);
        res.render('error', {
            message: err.message,
            error: err
        });
    });
}

// production error handler
// no stacktraces leaked to user
app.use((err: any, req, res, next) => {
    res.status(err.status || 500);
    res.render('error', {
        message: err.message,
        error: {}
    });
});

/*
var options = {
    key: fs.readFileSync('./server.key'),
    cert: fs.readFileSync('./server.crt')
}

http2
  .createServer(options, app)
  .listen(3000, ()=>{
    debug('Express server listening on port 3000');
  }
)*/

app.set('port', process.env.PORT || 3000);

var server = app.listen(app.get('port'), process.env.HOST || '0.0.0.0', null, function () {
    const { port } = server.address() as AddressInfo;
    debug('Express server listening on port ' + port);
    console.log('Express server listening on port ' + port);
});
