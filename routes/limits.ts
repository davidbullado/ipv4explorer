import express = require("express");

/**
 * Request limits, without extra dependency. The site runs behind Cloudflare and
 * nginx: Cloudflare gives the visitor's address in CF-Connecting-IP, nginx in
 * X-Real-IP (direct visits).
 */
export function clientIp(req: express.Request): string {
    return req.header("cf-connecting-ip") || req.header("x-real-ip") || req.socket.remoteAddress || "?";
}

/**
 * At most `max` requests per visitor and per `windowMs` (fixed window).
 * Answers 429 with Retry-After beyond that.
 */
export function rateLimit(max: number, windowMs: number): express.RequestHandler {
    let hits = new Map<string, number>();
    let windowStart = Date.now();
    return (req, res, next) => {
        const now = Date.now();
        if (now - windowStart >= windowMs) {
            hits = new Map();
            windowStart = now;
        }
        const ip = clientIp(req);
        const count = (hits.get(ip) || 0) + 1;
        hits.set(ip, count);
        if (count > max) {
            res.set("Retry-After", String(Math.ceil((windowStart + windowMs - now) / 1000)));
            return res.status(429).type("text").send("Too many requests, please wait a moment.");
        }
        next();
    };
}

/**
 * At most `max` requests handled at the same time, for all visitors (each
 * whois query runs a process). Answers 503 beyond that.
 */
export function concurrencyLimit(max: number): express.RequestHandler {
    let running = 0;
    return (req, res, next) => {
        if (running >= max) {
            res.set("Retry-After", "5");
            return res.status(503).type("text").send("The server is busy, please try again in a few seconds.");
        }
        running++;
        let released = false;
        const release = () => {
            if (!released) {
                released = true;
                running--;
            }
        };
        res.on("finish", release);
        res.on("close", release);
        next();
    };
}
