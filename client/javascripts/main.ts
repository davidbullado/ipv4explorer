import { IPv4, Curve, setCurve } from "../../ipv4/index";
import * as L from "leaflet";
import {control, LatLngBounds} from "leaflet";
import {IPv4Range} from "../../ipv4/ipv4";
import { exportImage, ipv4Share, IRect, IView } from "./exportImage";

let mymap: L.Map = L.map("mapid").fitWorld();
// layout of the map (Z-order or Hilbert curve), remembered by the browser
const CURVE_KEY = "ipv4explorer.curve";
function readCurve(): Curve {
    try {
        return window.localStorage.getItem(CURVE_KEY) === "hilbert" ? "hilbert" : "z";
    } catch (e) {
        return "z";
    }
}
const curve: Curve = readCurve();
setCurve(curve);

const initialSelection: string = document.getElementById("ip").innerText.trim();
const initialRange: IPv4Range = IPv4Range.newIPv4RangeFromString(initialSelection);
const ipv4LookupUrl: string = document.getElementById("ipv4lookup").innerText.trim();

function isIPv4(s: string): boolean {
    return /^\d{1,3}(\.\d{1,3}){3}$/.test(s) && s.split(".").every((b) => Number(b) <= 255);
}

// the server gives the visitor's address; over IPv6 it has no place on this map
const visitorIPv6: string = !initialRange && initialSelection.indexOf(":") >= 0 ? initialSelection : null;
// the page was opened with an address in its URL (@ip=...): not the visitor's
const sharedAddress: boolean = /(^|[@&])ip=/.test(window.location.pathname.substring(1));
let myip: IPv4 = initialRange ? initialRange.pIpStart
    : isIPv4(initialSelection) ? IPv4.newIPv4FromString(initialSelection) : new IPv4(0);
let initZoomLevel = parseInt(document.getElementById("zoomlevel").innerText) || 2;

// the version changes with the data: tiles can be cached until then
const tileVersion: string = encodeURIComponent(document.getElementById("tileversion").textContent.trim());
const tileLayer: L.TileLayer = L.tileLayer((curve === "hilbert" ? "/tiles/hilbert" : "/tiles") + "/{z}/{x}/{y}.svg?v=" + tileVersion, {
	maxZoom: 16,
	// required credit for the IP2Location LITE data (CC BY-SA 4.0)
	attribution: 'Data: <a href="https://lite.ip2location.com" target="_blank" rel="noopener">IP2Location LITE</a>',
    id: "mapbox.streets",
    noWrap: true,
    bounds: [
        [-90, -180],
        [90, 180]
    ]
}).addTo(mymap);

interface IPoint {
    x: number;
    y: number;
}


function getIpVal(x: number, y: number, z: number): number {
    let ipval: number = 0;
    let point: IPoint = { x: 0, y: 0 };

    for (var i:number = z; i > 0; i--) {

        point.x = x >> (i - 1) & 1;
        point.y = y >> (i - 1) & 1;

        let m:number = point.x | (point.y << 1);
        let n: number = point.x | point.y;

        ipval += m * Math.pow(2, n * (32 - ((z - i + 1) << 1)));

    }
    return ipval;
}


function getAbsolutePoint(map: L.Map, latlng: L.LatLng ): L.Point {
    const p: L.Point = map.project(latlng, map.getZoom());
    return p.multiplyBy(Math.pow(2, map.getMaxZoom() - map.getZoom() - 8)).floor();
}


function getLatLng(map: L.Map, point: IPoint, offset: number=0): L.LatLng {
    let ret: L.LatLng;
    try {
        let p: L.Point = new L.Point(point.x + offset, point.y + offset);
        let mypoint: L.Point = p.divideBy(Math.pow(2, map.getMaxZoom() - map.getZoom() - 8));
        ret = mymap.unproject(mypoint, map.getZoom());
    } catch (e) {
        throw e;
    }
    return ret;
}


function castLPoint(p: IPoint): L.Point {
    const point: L.Point = new L.Point(p.x, p.y);
    return point;
}

/**
 * Area of the aligned block start/prefix on the map: one square (even prefix)
 * or two side by side (odd prefix), at the zoom where a tile is that big.
 * Works with both layouts: the first address is not always top-left.
 */
/** the area of a block on the map, in map points (the map is 65536 x 65536) */
function blockRect(start: IPv4, prefix: number): IRect {
    const zoom: number = Math.ceil(prefix / 2);
    const size: number = Math.pow(2, 16 - zoom);
    const end: IPv4 = new IPv4(start.pVal + Math.pow(2, 32 - prefix) - 1);
    const cell = (ip: IPv4) => ({ x: Math.floor(ip.pPoint.x / size) * size, y: Math.floor(ip.pPoint.y / size) * size });
    const a = cell(start);
    const b = cell(end);
    const x: number = Math.min(a.x, b.x);
    const y: number = Math.min(a.y, b.y);
    return { x, y, w: Math.max(a.x, b.x) + size - x, h: Math.max(a.y, b.y) + size - y };
}

function blockBounds(start: IPv4, prefix: number): L.LatLngBounds {
    const r: IRect = blockRect(start, prefix);
    return new LatLngBounds(getLatLng(mymap, { x: r.x, y: r.y }, 0), getLatLng(mymap, { x: r.x + r.w, y: r.y + r.h }, 0));
}


var popup: L.Popup = L.popup();
var marker: L.Marker;
// "You are here": kept when another block or address is selected
var visitorMarker: L.Marker;
var selection;

function onMapClick(e: any):void {

    const mypoint: L.Point = getAbsolutePoint(mymap, e.latlng);
    // click in the black area around the map: no address there
    if (mypoint.x < 0 || mypoint.y < 0 || mypoint.x > 0xFFFF || mypoint.y > 0xFFFF) {
        return;
    }

    clearSelection();

    // select the square drawn under the cursor (a single address at the deepest zoom)
    queryJson(`/block/${mypoint.x}/${mypoint.y}/${mymap.getZoom()}` + (curve === "hilbert" ? "?curve=hilbert" : ""), selectBlock);
}

function clearSelection() {
    document.getElementById("show").className = "off";
    marker && mymap.removeLayer(marker);
    selection && mymap.removeLayer(selection);
    marker = null;
    selection = null;
}

interface IShare {
    name: string;
    share: number;
    code?: string;
}

interface IBlockInfo {
    cidr: string;
    start: string;
    end: string;
    prefix: number;
    count: number;
    rir: string;
    registries: IShare[];
    designations: string[];
    countries: IShare[];
    countryTotal: number;
    asns: IShare[];
    asnTotal: number;
}

function selectBlock(block: IBlockInfo) {
    const bounds = blockBounds(IPv4.newIPv4FromString(block.start), block.prefix);
    selection = L.rectangle(bounds, { color: "#0b0b0b", weight: 3, fillColor: "#0b0b0b", fillOpacity: 0.12 }).addTo(mymap);
    showModalBlock(block);
    updateQueryParamIp(blockLabel(block));
    // once the panel is laid out, move the map if the panel hides the selection
    window.requestAnimationFrame(() => keepView || keepVisibleAbovePanel(bounds));
}

/**
 * The details panel sits at the bottom of the screen: when it covers the
 * selected block, pan the map up so that the block shows above the panel
 * (its top stays visible when it is taller than the room left).
 */
function keepVisibleAbovePanel(bounds: L.LatLngBounds) {
    const panel: HTMLElement = document.getElementById("show");
    if (panel.className === "off") {
        return;
    }
    const p = panel.getBoundingClientRect();
    const map = mymap.getContainer().getBoundingClientRect();
    const topLeft: L.Point = mymap.latLngToContainerPoint(bounds.getNorthWest());
    const bottomRight: L.Point = mymap.latLngToContainerPoint(bounds.getSouthEast());
    const block = {
        left: map.left + topLeft.x, right: map.left + bottomRight.x,
        top: map.top + topLeft.y, bottom: map.top + bottomRight.y,
    };
    const overlaps = block.right > p.left && block.left < p.right && block.bottom > p.top && block.top < p.bottom;
    if (!overlaps) {
        return;
    }
    const margin = 16;
    const minTop = map.top + 60;  // below the search bar
    // move the block's bottom just above the panel, without pushing its top under the search bar
    let dy = block.bottom - (p.top - margin);
    dy = Math.min(dy, block.top - minTop);
    if (dy > 0) {
        mymap.panBy([0, dy]);
    }
}

/** "a.b.c.d/n" for a block, just "a.b.c.d" for a single address */
function blockLabel(block: IBlockInfo): string {
    return block.count === 1 ? block.start : block.cidr;
}

function getQueryParams(): URLSearchParams {
    // Get current parameters from the address bar
    return new URLSearchParams(window.location.pathname.substring(2));
}


function setQueryParams(queryParams: URLSearchParams) {
    // Replace current parameters with the new ones
    history.replaceState(null, null, "@"+queryParams.toString());
}

function updateQueryParamIp(ip: string) {
    // Get current parameters from the address bar
    var queryParams: URLSearchParams = getQueryParams();
    // Update the parameter ip
    queryParams.set("ip", ip);
    // Replace current parameters with the new ones
    setQueryParams(queryParams);
}


function query(ip, callback: (record: string, server?: string) => void, server: string = "") {
    
    var request = new XMLHttpRequest();
    request.open('GET', '/whois/' + ip.replace('/','_-_') + (server ? '?server=' + encodeURIComponent(server) : ''), true);
    
    request.onload = function() {
      if (request.status >= 200 && request.status < 400) {
        // Success!
        var resp = request.responseText;
        updateQueryParamIp(ip);
        callback(resp, request.getResponseHeader('X-Whois-Server'));
      } else if (request.status === 429 || request.status === 503) {
        // too many requests, or server busy: the answer explains it
        callback(request.responseText);
      } else {
        callback("The whois record could not be fetched (error " + request.status + ").");
      }
    };
    
    request.onerror = function() {
      callback("The whois record could not be fetched (connection error).");
    };
    
    request.send();
}


function queryNS(ns, callback) {
    
    var request = new XMLHttpRequest();
    request.open('GET', '/nslookup/'+ns, true);
    
    request.onload = function() {
      if (request.status >= 200 && request.status < 400) {
        // Success!
        var resp = request.responseText;
        callback(resp);
      } else {
        // We reached our target server, but it returned an error
        console.log('We reached our target server, but it returned an error');
      }
    };
    
    request.onerror = function() {
      // There was a connection error of some sort
      console.log('There was a connection error of some sort');
    };
    
    request.send();
}


function queryJson(url, callback) {

    const request = new XMLHttpRequest();
    request.responseType = 'json';
    request.open('GET', url, true);

    request.onload = function() {
        if (request.status >= 200 && request.status < 400) {
            // Success!
            var resp = request.response;
            callback(resp);
        } else {
            // We reached our target server, but it returned an error
            console.log('We reached our target server, but it returned an error');
        }
    };

    request.onerror = function() {
        // There was a connection error of some sort
        console.log('There was a connection error of some sort');
    };

    request.send();
}

mymap.on("click", onMapClick);

mymap.on('zoomend', function() {
    // Get current parameters from the address bar
    var queryParams: URLSearchParams = getQueryParams();
    // Update the parameter ip
    queryParams.set("zoom", mymap.getZoom().toString());
    // Replace current parameters with the new ones
    setQueryParams(queryParams);
});



// After a layout switch, the address that was at the center of the screen is
// shown again (it moves elsewhere on the map with the other curve)
const VIEW_KEY = "ipv4explorer.view";
function takeSavedView(): { ip: number, zoom: number } {
    try {
        const saved = JSON.parse(window.sessionStorage.getItem(VIEW_KEY) || "null");
        window.sessionStorage.removeItem(VIEW_KEY);
        if (saved && typeof saved.ip === "number" && typeof saved.zoom === "number") {
            return saved;
        }
    } catch (e) {
        // no saved view
    }
    return null;
}
function saveView() {
    const p: L.Point = getAbsolutePoint(mymap, mymap.getCenter());
    const point = { x: Math.min(Math.max(p.x, 0), 0xFFFF), y: Math.min(Math.max(p.y, 0), 0xFFFF) };
    try {
        window.sessionStorage.setItem(VIEW_KEY, JSON.stringify({
            ip: IPv4.newIPv4FromPoint(point).pVal, zoom: mymap.getZoom() }));
    } catch (e) {
        // the view is not kept
    }
}
// while true, loading a selection or the visitor's position does not move the map
let keepView: boolean = false;

window.onload = function () {
    const savedView = takeSavedView();
    keepView = savedView !== null;
    if (/^AS[0-9]{1,10}$/i.test(initialSelection)) {
        // a network from a shared link (@ip=AS15169): highlight its blocks
        showNetwork(Number(initialSelection.slice(2)));
    } else if (/^available:(ARIN|RIPE|APNIC|LACNIC|AFRINIC|IANA)$/.test(initialSelection)) {
        // a registry's free blocks, from a shared link (@ip=available:APNIC)
        showAvailable(initialSelection.slice(10));
    } else if (/^country:[A-Za-z]{2}$/.test(initialSelection)) {
        // a country from a shared link (@ip=country:FR)
        showCountry(initialSelection.slice(8));
    } else if (/^name:/.test(initialSelection)) {
        // every network with a name, from a shared link (@ip=name:...)
        showNetworkName(initialSelection.slice(5).replace(/\+/g, " "));
    } else if (initialRange) {
        // a block in the URL: show and select it
        const latlng: L.LatLng = getLatLng(mymap, castLPoint(initialRange.pIpStart.pPoint), 0.5);
        mymap.setView(latlng, initZoomLevel);
        queryJson(`/block/range/${initialRange.pIpStart}/${initialRange.pRange}`, selectBlock);
    } else if (myip.toString() !== "0.0.0.0" && sharedAddress) {
        // an address from a shared link: select it, it is not the visitor's
        mymap.setView(getLatLng(mymap, castLPoint(myip.pPoint), 0.5), initZoomLevel);
        showAddressDetails(myip);
    } else if (myip.toString() !== "0.0.0.0") {
        showVisitor(myip);
    } else if (visitorIPv6) {
        findVisitorIPv4(visitorIPv6);
    }
    if (savedView) {
        mymap.setView(getLatLng(mymap, castLPoint(new IPv4(savedView.ip).pPoint), 0.5), savedView.zoom);
        // the requests above answer within a few seconds
        window.setTimeout(() => { keepView = false; }, 5000);
    }
}

// the visitor's IPv4 address, once known
let visitorIPv4: IPv4 = null;

function showVisitor(ip: IPv4, zoom: number = initZoomLevel) {
    visitorIPv4 = ip;
    const latlng: L.LatLng = getLatLng(mymap, castLPoint(ip.pPoint), 0.5);
    if (!keepView) {
        mymap.setView(latlng, zoom);
    }

    // the address is a link: it selects that address and shows its details
    const content = document.createElement("div");
    content.appendChild(document.createTextNode("You are here."));
    content.appendChild(document.createElement("br"));
    const link = document.createElement("a");
    link.href = "#";
    link.className = "visitor-ip";
    link.title = "Show the details of this address";
    link.textContent = ip.toString();
    link.addEventListener("click", (e: Event) => {
        e.preventDefault();
        showAddressDetails(ip);
    });
    content.appendChild(link);
    // magnifier: zoom in one level at a time down to the address itself
    const zoomButton = document.createElement("button");
    zoomButton.type = "button";
    zoomButton.className = "visitor-zoom";
    zoomButton.title = "Zoom in step by step down to this address";
    zoomButton.setAttribute("aria-label", zoomButton.title);
    const icon = document.createElement("i");
    icon.className = "fa fa-search-plus";
    icon.setAttribute("aria-hidden", "true");
    zoomButton.appendChild(icon);
    zoomButton.addEventListener("click", () => zoomStepByStep(ip));
    content.appendChild(zoomButton);

    visitorMarker && mymap.removeLayer(visitorMarker);
    visitorMarker = L.marker(latlng).addTo(mymap);
    visitorMarker.bindPopup(content).openPopup();
}

/** select a single address (its tile at the deepest zoom) and show its details */
// zoom in to the address in smooth glides of two levels: during a glide the
// map only scales the tiles already drawn (cheap, so it stays fluid); the
// sharp tiles of the new level load at the end of each glide, then the next
// one starts. Any action of the visitor on the map stops it.
let zoomRun: number = 0;
let flying: boolean = false;

function endFlight() {
    flying = false;
    tileLayer.options.updateWhenZooming = true;
}

function zoomStepByStep(ip: IPv4) {
    const run = ++zoomRun;
    const latlng: L.LatLng = getLatLng(mymap, castLPoint(ip.pPoint), 0.5);
    const max: number = mymap.getMaxZoom();
    const hop = () => {
        if (run !== zoomRun) {
            return;
        }
        const z: number = mymap.getZoom();
        if (z >= max) {
            endFlight();
            showAddressDetails(ip);
            return;
        }
        mymap.once("moveend", () => {
            // tiles of this level (at most 0.6 s), then the next glide
            const start = Date.now();
            const wait = () => {
                if (run !== zoomRun) {
                    return;
                }
                if ((tileLayer as any).isLoading() && Date.now() - start < 600) {
                    window.setTimeout(wait, 50);
                } else {
                    hop();
                }
            };
            wait();
        });
        mymap.flyTo(latlng, Math.min(max, z + 2), { duration: 0.9, easeLinearity: 0.5 });
    };
    flying = true;
    tileLayer.options.updateWhenZooming = false;
    hop();
}

["mousedown", "wheel", "touchstart", "keydown"].forEach((type) => {
    mymap.getContainer().addEventListener(type, (e: Event) => {
        // a click in the popup (the magnifier itself) does not stop it
        if (flying && !(e.target as HTMLElement).closest(".leaflet-popup")) {
            zoomRun++;
            endFlight();
            mymap.stop();
        }
    }, { passive: true });
});

function showAddressDetails(ip: IPv4) {
    clearSelection();
    queryJson(`/block/range/${ip}/32`, selectBlock);
}

function showNotice(text: string) {
    const notice: HTMLElement = document.getElementById("notice");
    notice.querySelector(".notice-text").textContent = text;
    notice.hidden = false;
}

/**
 * The visitor browses over IPv6: ask an IPv4-only address for their IPv4.
 * Without IPv4 connectivity (or lookup), explain why they are not on the map.
 */
function findVisitorIPv4(ipv6: string, zoom: number = initZoomLevel) {
    const noIPv4 = () => showNotice(`You are browsing over IPv6 (${ipv6}). `
        + "IPv6 addresses have no place on this IPv4 map.");
    if (!ipv4LookupUrl) {
        return noIPv4();
    }
    const request = new XMLHttpRequest();
    request.open("GET", ipv4LookupUrl, true);
    request.timeout = 5000;
    request.onload = () => {
        const ip = request.responseText.trim();
        if (request.status === 200 && isIPv4(ip)) {
            showVisitor(IPv4.newIPv4FromString(ip), zoom);
        } else {
            noIPv4();
        }
    };
    request.onerror = noIPv4;
    request.ontimeout = noIPv4;
    request.send();
}

/** "You are here" button: find the visitor's address and show it on the map */
export function locateVisitor() {
    const zoom: number = Math.max(mymap.getZoom(), initZoomLevel);
    document.getElementById("notice").hidden = true;
    if (visitorIPv4) {
        return showVisitor(visitorIPv4, zoom);
    }
    const request = new XMLHttpRequest();
    request.open("GET", "/ip", true);
    request.timeout = 5000;
    request.onload = () => {
        const ip = request.responseText.trim();
        if (request.status === 200 && isIPv4(ip)) {
            showVisitor(IPv4.newIPv4FromString(ip), zoom);
        } else if (request.status === 200 && ip.indexOf(":") >= 0) {
            findVisitorIPv4(ip, zoom);
        } else {
            showNotice("Your address could not be found.");
        }
    };
    request.onerror = request.ontimeout = () => showNotice("Your address could not be found.");
    request.send();
}

// what the panel shows ("a.b.c.d" or "a.b.c.d/n"), queried by the whois button
let panelSubject: string = "";

function setPanelTitle(title: string, subject: string) {
    document.querySelector("#show ip").textContent = title;
    panelSubject = subject;
}

function showModal (search:IPv4) {
    document.getElementById("show").className = "mini";
    setPanelTitle(search.toString(), search.toString());
    resetWhois();
    renderBlockDetails(null);
    // country and network of this address
    queryJson(`/block/range/${search}/32`, (block: IBlockInfo) => {
        if (panelSubject === search.toString()) {
            renderBlockDetails(block);
        }
    });
}

// "Back" link at the top of the panel: from a network to the search results,
// from a block to its network
interface IBack {
    label: string;
    go: () => void;
}
// back link of the next block shown (set by selectRange)
let nextBlockBack: IBack = null;

function addBackButton(container: HTMLElement, back: IBack) {
    if (!back) {
        return;
    }
    const button = document.createElement("button");
    button.type = "button";
    button.className = "panel-back";
    const icon = document.createElement("i");
    icon.className = "fa fa-arrow-left";
    icon.setAttribute("aria-hidden", "true");
    button.appendChild(icon);
    button.appendChild(document.createTextNode(" " + back.label));
    button.addEventListener("click", back.go);
    container.insertBefore(button, container.firstChild);
}

function showModalBlock (block: IBlockInfo) {
    document.getElementById("show").className = "mini";
    setPanelTitle(block.count === 1 ? block.start : `${block.start} to ${block.end}`, blockLabel(block));
    resetWhois();
    renderBlockDetails(block);
    addBackButton(document.querySelector("#show .block-details"), nextBlockBack);
    nextBlockBack = null;
}

function formatShare(share: number): string {
    if (share >= 0.9995) {
        return "100%";
    }
    if (share < 0.001) {
        return "<0.1%";
    }
    return (Math.round(share * 1000) / 10) + "%";
}

/** Build the details with textContent only: names come from external data. */
function renderBlockDetails(block: IBlockInfo) {
    const container: HTMLElement = document.querySelector("#show .block-details");
    container.textContent = "";
    if (!block) {
        return;
    }

    const section = (title: string): HTMLElement => {
        const div = document.createElement("div");
        div.className = "detail";
        const h = document.createElement("h3");
        h.textContent = title;
        div.appendChild(h);
        container.appendChild(div);
        return div;
    };

    const shareList = (parent: HTMLElement, items: IShare[], total: number, label: string) => {
        const ul = document.createElement("ul");
        for (const item of items) {
            const li = document.createElement("li");
            li.style.setProperty("--share", String(Math.max(item.share, 0.005)));
            const label = document.createElement("span");
            label.className = "label";
            const name = document.createElement("span");
            name.className = "name";
            name.textContent = item.name;
            label.appendChild(name);
            // country flag (flag-icons), only for a valid two-letter code
            if (item.code && /^[A-Z]{2}$/.test(item.code)) {
                const flag = document.createElement("span");
                flag.className = "flag fi fi-" + item.code.toLowerCase();
                flag.setAttribute("aria-hidden", "true");
                label.appendChild(flag);
            }
            const value = document.createElement("span");
            value.className = "value";
            value.textContent = formatShare(item.share);
            li.appendChild(label);
            li.appendChild(value);
            ul.appendChild(li);
        }
        parent.appendChild(ul);
        if (total > items.length) {
            const more = document.createElement("p");
            more.className = "more";
            more.textContent = `+ ${total - items.length} more ${label}`;
            parent.appendChild(more);
        }
    };

    if (block.count > 1) {
        const p = document.createElement("p");
        p.textContent = block.cidr;
        section("Range").appendChild(p);
        const count = document.createElement("p");
        count.textContent = block.count.toLocaleString("en-US");
        section("Addresses").appendChild(count);
    }

    if (block.registries && block.registries.length > 1) {
        shareList(section("Registries"), block.registries, block.registries.length, "");
    } else {
        const p = document.createElement("p");
        p.textContent = block.rir || (block.registries && block.registries[0] ? block.registries[0].name : "Unknown");
        section("Registry").appendChild(p);
    }

    if (block.designations && block.designations.length) {
        const p = document.createElement("p");
        p.textContent = block.designations.join(", ");
        section(block.designations.length > 1 ? "IANA designations" : "IANA designation").appendChild(p);
    }

    if (block.countries && block.countries.length) {
        shareList(section(block.countryTotal > 1 ? "Countries" : "Country"), block.countries, block.countryTotal, "countries");
    }

    if (block.asns && block.asns.length) {
        shareList(section(block.asnTotal > 1 ? "Networks (ASN)" : "Network (ASN)"), block.asns, block.asnTotal, "networks");
    }
}


interface IASNSummary {
    asn: number;
    name: string;
    count: number;
    ranges: number;
}

interface IASNBlocks extends IASNSummary {
    blocks: number[][];
    truncated: boolean;
    largest: string[];
}

/** networks sharing a name, as returned by the search */
interface IASNGroup {
    name: string;
    asns: number[];
    count: number;
    ranges: number;
}

interface INameBlocks {
    name: string;
    networks: { asn: number, count: number }[];
    count: number;
    ranges: number;
    blocks: number[][];
    truncated: boolean;
    largest: string[];
}

// blocks of the network found by the search, drawn on a canvas (thousands of them)
let highlight: L.FeatureGroup = null;
let highlightBlocks_: number[][] = [];
// what is highlighted, for the exported image
let highlightInfo: { label: string, count: number, ranges: number } = null;
const highlightRenderer: L.Canvas = L.canvas({ padding: 0.5 });
// a block drawn smaller than this (in pixels) is shown as a dot
const MIN_BLOCK_PX: number = 6;
// registry colors of the tiles, by the registry number of a highlighted block
// (0 unknown or IANA, 1 ARIN, 2 RIPE, 3 APNIC, 4 LACNIC, 5 AFRINIC)
const BLOCK_COLORS: string[] = ["#e1e0d9", "#eda100", "#6250d6", "#e34948", "#008300", "#1baf7a"];

// Highlight = a veil over the tiles with holes where the blocks are: one pane
// removes the colors (mix-blend-mode: saturation with a gray fill), one dims;
// the highlighted blocks keep their own colors.
mymap.createPane("veil-gray").style.zIndex = "350";
mymap.getPane("veil-gray").classList.add("veil-gray");
mymap.createPane("veil-dim").style.zIndex = "360";
const grayRenderer: L.Canvas = L.canvas({ pane: "veil-gray", padding: 0.5 });
const dimRenderer: L.Canvas = L.canvas({ pane: "veil-dim", padding: 0.5 });
// the whole IPv4 square is the whole (Web Mercator) world
const WORLD_RING: L.LatLngExpression[] = [[-85.06, -180], [85.06, -180], [85.06, 180], [-85.06, 180]];

function clearHighlight() {
    highlight && mymap.removeLayer(highlight);
    highlight = null;
    highlightBlocks_ = [];
    highlightInfo = null;
    document.getElementById("highlight-chip").hidden = true;
}

/**
 * Draw the highlighted blocks for the current zoom: the rest of the map is
 * grayed and dimmed, the blocks keep their colors with a white outline, and
 * blocks too small to see are drawn as white dots. Returns the area covering
 * all the blocks.
 */
function drawHighlight(): L.LatLngBounds {
    highlight && mymap.removeLayer(highlight);
    highlight = L.featureGroup();
    let all: L.LatLngBounds = null;
    const zoom: number = mymap.getZoom();
    const holes: L.LatLngExpression[][] = [];
    for (const [start, prefix, rir] of highlightBlocks_) {
        const bounds = blockBounds(new IPv4(start), prefix);
        all = all ? all.extend(bounds) : L.latLngBounds(bounds.getSouthWest(), bounds.getNorthEast());
        holes.push([bounds.getNorthWest(), bounds.getNorthEast(), bounds.getSouthEast(), bounds.getSouthWest()]);
        // side of the block on screen: a tile (256 px) is a block of prefix 2 * zoom
        const px: number = 256 * Math.pow(2, zoom - Math.ceil(prefix / 2));
        const color: string = BLOCK_COLORS[rir] || BLOCK_COLORS[0];
        if (px < MIN_BLOCK_PX) {
            L.circleMarker(bounds.getCenter(), { renderer: highlightRenderer, radius: 3.5, color: "#ffffff",
                weight: 1.5, fillColor: color, fillOpacity: 1, interactive: false }).addTo(highlight);
        } else if (px < 256) {
            // smaller than a map tile, which shows the majority registry of a
            // larger block: paint the block in its own registry's color
            L.rectangle(bounds, { renderer: highlightRenderer, color: "#ffffff", weight: 1.5,
                fillColor: color, fillOpacity: 1, interactive: false }).addTo(highlight);
        } else {
            // a tile or more: the tiles show it, with their labels
            L.rectangle(bounds, { renderer: highlightRenderer, color: "#ffffff", weight: 2,
                fill: false, interactive: false }).addTo(highlight);
        }
    }
    // even-odd fill: the world minus the blocks
    const rings = [WORLD_RING].concat(holes);
    L.polygon(rings as any, { renderer: grayRenderer, stroke: false, fillColor: "#808080", fillOpacity: 1,
        fillRule: "evenodd", interactive: false }).addTo(highlight);
    L.polygon(rings as any, { renderer: dimRenderer, stroke: false, fillColor: "#10141b", fillOpacity: 0.5,
        fillRule: "evenodd", interactive: false }).addTo(highlight);
    highlight.addTo(mymap);
    return all;
}

// dots and rectangles depend on the zoom
mymap.on("zoomend", () => {
    if (highlight && highlightBlocks_.length) {
        drawHighlight();
    }
});

/** the panel shows a network or a list of networks: no whois buttons */
function showPanelText(title: string) {
    document.getElementById("show").className = "mini";
    setPanelTitle(title, "");
    resetWhois();
    (document.querySelector("#show .menu") as HTMLElement).hidden = true;
    const container: HTMLElement = document.querySelector("#show .block-details");
    container.textContent = "";
    return container;
}

function detailSection(container: HTMLElement, title: string): HTMLElement {
    const div = document.createElement("div");
    div.className = "detail";
    const h = document.createElement("h3");
    h.textContent = title;
    div.appendChild(h);
    container.appendChild(div);
    return div;
}

function formatCount(n: number): string {
    return n.toLocaleString("en-US") + (n === 1 ? " address" : " addresses");
}

/** search networks by number ("AS15169") or name ("google") */
interface ICountryMatch {
    code: string;
    name: string;
    count: number;
    exact: boolean;
}

function searchNetworks(q: string) {
    queryJson(`/search/asn?q=${encodeURIComponent(q)}`, (resp: { results: IASNGroup[], countries?: ICountryMatch[] }) => {
        const results = resp.results;
        const countries = resp.countries || [];
        const others = results.length + countries.length > 1;
        const back: IBack = others ? { label: `All results for "${q}"`, go: () => showNetworkList(q, results, countries) } : null;
        if (countries.length && countries[0].exact) {
            // "France", "FR": the country itself, the other results one click away
            showCountry(countries[0].code, back);
        } else if (!results.length && !countries.length) {
            showNotice(`No IP address, domain, network or country matches "${q}".`);
        } else if (!others) {
            results.length ? openGroup(results[0], null) : showCountry(countries[0].code);
        } else {
            showNetworkList(q, results, countries);
        }
    });
}

/** one network, or every network sharing a name */
function openGroup(g: IASNGroup, back: IBack) {
    if (g.asns.length === 1) {
        showNetwork(g.asns[0], back);
    } else {
        showNetworkName(g.name, back);
    }
}

function listButton(name: string, value: string, onClick: () => void): HTMLLIElement {
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    const n = document.createElement("span");
    n.className = "name";
    n.textContent = name;
    const v = document.createElement("span");
    v.className = "value";
    v.textContent = value;
    button.appendChild(n);
    button.appendChild(v);
    button.addEventListener("click", onClick);
    li.appendChild(button);
    return li;
}

function showNetworkList(q: string, results: IASNGroup[], countries: ICountryMatch[] = []) {
    const container = showPanelText(`Results for "${q}"`);
    const back: IBack = { label: `All results for "${q}"`, go: () => showNetworkList(q, results, countries) };
    if (countries.length) {
        const cl = document.createElement("ul");
        cl.className = "net-list";
        for (const c of countries) {
            cl.appendChild(listButton(c.name, `Country · ${formatCount(c.count)}`, () => showCountry(c.code, back)));
        }
        detailSection(container, countries.length > 1 ? "Countries" : "Country").appendChild(cl);
    }
    if (!results.length) {
        return;
    }
    const ul = document.createElement("ul");
    ul.className = "net-list";
    for (const g of results) {
        const which = g.asns.length === 1 ? `AS${g.asns[0]}` : `${g.asns.length} networks`;
        ul.appendChild(listButton(g.name, `${which} · ${formatCount(g.count)}`, () => openGroup(g, back)));
    }
    detailSection(container, results.length >= 20 ? "Networks (largest 20)" : results.length > 1 ? `${results.length} networks` : "Network").appendChild(ul);
}

/** highlight the blocks, fit the map to them, unless the view is kept */
function highlightBlocks(info: { blocks: number[][], count: number, ranges: number }, label: string) {
    clearSelection();
    clearHighlight();
    highlightBlocks_ = info.blocks;
    highlightInfo = { label, count: info.count, ranges: info.ranges };
    const area = drawHighlight();
    // a label under the search bar says what is highlighted, with a way out
    const chip: HTMLElement = document.getElementById("highlight-chip");
    chip.querySelector(".highlight-label").textContent = label;
    chip.hidden = false;
    if (area && !keepView) {
        mymap.fitBounds(area, { padding: [40, 40], maxZoom: 14 });
    }
}

/** leave the network search: map colors back, panel closed, search and address cleared */
function exitSearch() {
    clearHighlight();
    clearSelection();
    (document.querySelector("#search input") as HTMLInputElement).value = "";
    const queryParams: URLSearchParams = getQueryParams();
    queryParams.delete("ip");
    queryParams.set("zoom", mymap.getZoom().toString());
    setQueryParams(queryParams);
}

/** addresses, largest blocks and "Remove the highlight", common to both panels */
function renderHighlightDetails(container: HTMLElement, info: { count: number, ranges: number, blocks: number[][],
                                truncated: boolean, largest: string[] }, blockBack: IBack) {
    const count = document.createElement("p");
    count.textContent = `${formatCount(info.count)} in ${info.ranges.toLocaleString("en-US")} `
        + (info.ranges === 1 ? "range" : "ranges") + `, ${ipv4Share(info.count)} of the IPv4 space`;
    const addresses = detailSection(container, "Addresses");
    addresses.appendChild(count);
    if (info.truncated) {
        const more = document.createElement("p");
        more.className = "more";
        more.textContent = `Only the largest ${info.blocks.length.toLocaleString("en-US")} blocks are drawn.`;
        addresses.appendChild(more);
    }
    const ul = document.createElement("ul");
    ul.className = "net-list net-list-compact";
    for (const cidr of info.largest) {
        const [ip, prefix] = cidr.split("/");
        ul.appendChild(listButton(cidr, formatCount(Math.pow(2, 32 - Number(prefix))),
            () => selectRange(ip, Number(prefix), blockBack)));
    }
    detailSection(container, info.largest.length > 1 ? "Largest blocks" : "Block").appendChild(ul);
    const clear = document.createElement("button");
    clear.type = "button";
    clear.className = "btn";
    clear.textContent = "Remove the highlight";
    clear.addEventListener("click", exitSearch);
    const buttons = document.createElement("div");
    buttons.className = "highlight-actions";
    buttons.appendChild(exportButton());
    buttons.appendChild(clear);
    container.appendChild(buttons);
}

/** "Export image": the whole map with the highlight, as a PNG */
function exportButton(): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn";
    button.setAttribute("data-ui", "exportHighlight");
    const icon = document.createElement("i");
    icon.className = "fa fa-download";
    icon.setAttribute("aria-hidden", "true");
    button.appendChild(icon);
    button.appendChild(document.createTextNode(" Export image"));
    return button;
}

let exporting: boolean = false;

/** "200,026,880 IPv4 addresses in 6,929 ranges, 4.66% of the IPv4 space" */
function addressSummary(count: number, ranges?: number): string {
    const addresses: string = count.toLocaleString("en-US") + (count === 1 ? " IPv4 address" : " IPv4 addresses");
    const inRanges: string = ranges === undefined ? ""
        : ` in ${ranges.toLocaleString("en-US")} ` + (ranges === 1 ? "range" : "ranges");
    return `${addresses}${inRanges}, ${ipv4Share(count)} of the IPv4 space`;
}

/** draw and download the image; the buttons wait meanwhile */
function runExport(title: string, subtitle: string, view: IView) {
    exporting = true;
    const buttons = document.querySelectorAll('[data-ui="exportHighlight"], .camera-control a');
    buttons.forEach((b: HTMLElement) => { b.setAttribute("aria-disabled", "true"); b.classList.add("busy"); });
    exportImage({
        title,
        subtitle,
        blocks: highlightBlocks_,
        rect: (start: number, prefix: number) => blockRect(new IPv4(start), prefix),
        hilbert: curve === "hilbert",
        tileVersion,
        dataDate: document.getElementById("datadate").textContent.trim(),
        view,
    }, (error?: string) => {
        exporting = false;
        buttons.forEach((b: HTMLElement) => { b.removeAttribute("aria-disabled"); b.classList.remove("busy"); });
        if (error) {
            window.alert(error);
        }
    });
}

/** the whole map, with what is highlighted */
function exportHighlight() {
    if (!highlightInfo || exporting) {
        return;
    }
    runExport(highlightInfo.label, addressSummary(highlightInfo.count, highlightInfo.ranges), null);
}

/**
 * The part of the map on screen (camera button). Its title is what is
 * highlighted or, without a search, the block around the center of the
 * screen that is about the size of the screen, with its main network.
 */
function exportView() {
    if (exporting) {
        return;
    }
    const zoom: number = mymap.getZoom();
    const tileZoom: number = Math.round(zoom);
    const ratio: number = Math.pow(2, tileZoom - zoom);
    const size: L.Point = mymap.getSize();
    const origin: L.Point = mymap.project(mymap.containerPointToLatLng([0, 0]), tileZoom);
    // only the map: the black around it is left out
    const world: number = 256 * Math.pow(2, tileZoom);
    const x0: number = Math.max(0, Math.round(origin.x));
    const y0: number = Math.max(0, Math.round(origin.y));
    const x1: number = Math.min(world, Math.round(origin.x + size.x * ratio));
    const y1: number = Math.min(world, Math.round(origin.y + size.y * ratio));
    if (x1 <= x0 || y1 <= y0) {
        return;
    }
    const view: IView = { zoom: tileZoom, x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    if (highlightInfo) {
        runExport(highlightInfo.label, addressSummary(highlightInfo.count, highlightInfo.ranges), view);
        return;
    }
    // the block: a cell of the map at a zoom where a tile is as large as the screen
    const cellZoom: number = Math.max(0, Math.min(16,
        tileZoom - Math.ceil(Math.log(Math.max(view.width, view.height) / 256) / Math.LN2)));
    const center: L.Point = getAbsolutePoint(mymap, mymap.getCenter());
    const cell: number = Math.pow(2, 16 - cellZoom);
    const clamp = (v: number) => Math.max(0, Math.min(0xFFFF, v));
    const ip: IPv4 = new IPv4(0);
    ip.pPoint = { x: Math.floor(clamp(center.x) / cell) * cell, y: Math.floor(clamp(center.y) / cell) * cell };
    const prefix: number = 2 * cellZoom;
    const cidr: string = `${ip.toString()}/${prefix}`;
    const count: number = Math.pow(2, 32 - prefix);
    exporting = true;
    const fallback = () => { exporting = false; runExport(cidr, addressSummary(count), view); };
    fetch(`/block/range/${ip.toString()}/${prefix}`).then((r) => r.ok ? r.json() : null).then((b: IBlockInfo) => {
        let name: string = "";
        if (b) {
            const asn: IShare = b.asns && b.asns[0];
            if (asn && asn.share >= 0.5 && asn.name !== "No network announced") {
                name = asn.name;
            } else if (b.designations && b.designations.length === 1) {
                name = b.designations[0];
            } else if (b.rir) {
                name = b.rir;
            }
        }
        exporting = false;
        runExport(name ? `${cidr} · ${name}` : cidr, addressSummary(count), view);
    }, fallback);
}

/** highlight every block of a network, and describe it in the panel */
function showNetwork(asn: number, back: IBack = null) {
    queryJson(`/search/asn/${asn}`, (net: IASNBlocks) => {
        highlightBlocks(net, `${net.name} (AS${net.asn})`);
        updateQueryParamIp("AS" + net.asn);
        const container = showPanelText(net.name);
        addBackButton(container, back);
        const p = document.createElement("p");
        p.textContent = `AS${net.asn}`;
        detailSection(container, "Network (ASN)").appendChild(p);
        renderHighlightDetails(container, net, { label: `Back to ${net.name}`, go: () => showNetwork(asn, back) });
    });
}

/** highlight the blocks of every network with this name (e.g. 167 for the US DoD) */
function showNetworkName(name: string, back: IBack = null) {
    queryJson(`/search/name?n=${encodeURIComponent(name)}`, (net: INameBlocks) => {
        highlightBlocks(net, `${net.name} (${net.networks.length} networks)`);
        updateQueryParamIp("name:" + net.name);
        const container = showPanelText(net.name);
        addBackButton(container, back);
        const self: IBack = { label: `Back to ${net.name}`, go: () => showNetworkName(name, back) };
        // each network: clicking one highlights it alone
        const ul = document.createElement("ul");
        ul.className = "net-list net-list-compact";
        const shown = net.networks.slice(0, 10);
        for (const n of shown) {
            ul.appendChild(listButton(`AS${n.asn}`, formatCount(n.count), () => showNetwork(n.asn, self)));
        }
        const section = detailSection(container, `${net.networks.length} networks (ASN)`);
        section.appendChild(ul);
        if (net.networks.length > shown.length) {
            const more = document.createElement("p");
            more.className = "more";
            more.textContent = `+ ${net.networks.length - shown.length} smaller networks, all highlighted`;
            section.appendChild(more);
        }
        renderHighlightDetails(container, net, self);
    });
}

/** select a block given as address and prefix, and show it */
function selectRange(ip: string, prefix: number, back: IBack = null) {
    queryJson(`/block/range/${ip}/${prefix}`, (block: IBlockInfo) => {
        clearSelection();
        nextBlockBack = back;
        selectBlock(block);
        mymap.fitBounds(blockBounds(IPv4.newIPv4FromString(block.start), block.prefix),
            { padding: [60, 60], maxZoom: 16 });
    });
}

export function addMarkerForIP ( searchString:string ) {
    searchString = (searchString || "").trim();
    const cidrMatch = /^([0-9.]+)\/([0-9]{1,2})$/.exec(searchString);

    // regular expression literals: in a string, "\." would become "." (any character)
    const ipPart: string = "(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)";
    const fullReg: RegExp = new RegExp("^" + ipPart + "\\." + ipPart + "\\." + ipPart + "\\." + ipPart + "$");
    const nsReg: RegExp = /^[a-zA-Z0-9][a-zA-Z0-9-]{1,61}[a-zA-Z0-9](?:\.[a-zA-Z]{2,})+$/;

    if (cidrMatch && fullReg.test(cidrMatch[1]) && Number(cidrMatch[2]) <= 32) {
        // a block, e.g. 8.8.0.0/16
        selectRange(cidrMatch[1], Number(cidrMatch[2]));
    } else if (fullReg.test(searchString)) {
        let ipString = searchString;
        let ip: IPv4 = IPv4.newIPv4FromString(ipString);
        let latlng: L.LatLng = getLatLng(mymap, castLPoint(ip.pPoint), 0.5);
        //L.marker(latlng).addTo(mymap);
        mymap.panTo(latlng);
        mymap.setView(latlng, 16);
        marker && mymap.removeLayer(marker);
        marker = L.marker(latlng).addTo(mymap);
        /*popup
            .setLatLng(latlng)
            .setContent(ip.toString())
            .openOn(mymap);*/
        showModal(ip);
        updateQueryParamIp(ip.toString());
    } else if (nsReg.test(searchString)) {
        let ns = searchString;
        queryNS(ns, function (ipString) {
            if (!isIPv4(ipString)) {
                // not a domain that resolves: maybe a network name ("Amazon.com")
                searchNetworks(searchString);
                return;
            }
            let ip: IPv4 = IPv4.newIPv4FromString(ipString);
            let latlng: L.LatLng = getLatLng(mymap, castLPoint(ip.pPoint), 0.5);
            mymap.panTo(latlng);
            mymap.setView(latlng, 16);
            marker && mymap.removeLayer(marker);
            marker = L.marker(latlng).addTo(mymap);
            /*popup
                .setLatLng(latlng)
                .setContent(ip.toString())
                .openOn(mymap);*/
            showModal(ip);
            updateQueryParamIp(ip.toString());
        });
    } else if (searchString) {
        // a network: "AS15169" or part of its name
        searchNetworks(searchString);
    }
}

// whois record shown under the details of the selection
let whoisState: "none" | "loading" | "loaded" = "none";

function setButton(selector: string, icon: string, label: string) {
    const button: HTMLElement = document.querySelector(selector);
    button.querySelector(".fa").className = "fa " + icon;
    button.querySelector(".label").textContent = " " + label;
}

function resetWhois() {
    whoisState = "none";
    (document.querySelector("#show .menu") as HTMLElement).hidden = false;
    document.querySelector("#show .whois").textContent = "";
    document.querySelector("#show .whois-source").textContent = "";
    setButton("#show .whois-toggle", "fa-address-book", "whois");
    setButton("#show .whois-expand", "fa-expand", "Enlarge");
    setButton("#show .whois-copy", "fa-clipboard", "Copy");
    (document.querySelector("#show .whois-expand") as HTMLElement).hidden = true;
    (document.querySelector("#show .whois-copy") as HTMLElement).hidden = true;
}

/*
 * Whois coloring: comments, field names, and in the values the addresses and
 * blocks, AS numbers, e-mails and web addresses. The record is built from
 * text nodes and spans (never parsed as HTML), so a record cannot inject
 * markup, and textContent (used by Copy) stays the plain record.
 */
const WHOIS_COMMENT = /^\s*[#%]/;
// "NetRange:", "inetnum:", "Registrant Name:"... then at least one space
const WHOIS_FIELD = /^(\s*)([A-Za-z][A-Za-z0-9 _.\/()-]{0,40}?:)(\s+|$)/;
const WHOIS_TOKENS: [RegExp, string][] = [
    [/^https?:\/\/[^\s<>"]+/, "wh-url"],
    [/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, "wh-mail"],
    [/^(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}(?:\/\d{1,2})?(?![\d.])/, "wh-ip"],
    [/^AS\d+(?!\w)/, "wh-asn"],
];

function span(parent: Node, cls: string, text: string) {
    const el = document.createElement("span");
    el.className = cls;
    el.textContent = text;
    parent.appendChild(el);
}

/** the values of a line: plain text with the tokens in spans */
function whoisValue(parent: Node, text: string) {
    let plain = "";
    let i = 0;
    while (i < text.length) {
        // tokens start at a word boundary only (not "xAS12" or "a1.2.3.4")
        const atBoundary = i === 0 || !/[A-Za-z0-9.]/.test(text.charAt(i - 1));
        let matched = false;
        if (atBoundary) {
            const rest = text.slice(i);
            for (const [re, cls] of WHOIS_TOKENS) {
                const m = re.exec(rest);
                if (m) {
                    if (plain) {
                        parent.appendChild(document.createTextNode(plain));
                        plain = "";
                    }
                    span(parent, cls, m[0]);
                    i += m[0].length;
                    matched = true;
                    break;
                }
            }
        }
        if (!matched) {
            plain += text.charAt(i);
            i++;
        }
    }
    if (plain) {
        parent.appendChild(document.createTextNode(plain));
    }
}

function showWhoisRecord(box: HTMLElement, record: string) {
    box.textContent = "";
    const lines = record.split("\n");
    lines.forEach((line, n) => {
        const field = WHOIS_FIELD.exec(line);
        if (WHOIS_COMMENT.test(line)) {
            span(box, "wh-comment", line);
        } else if (field) {
            box.appendChild(document.createTextNode(field[1]));
            span(box, "wh-key", field[2]);
            whoisValue(box, line.slice(field[1].length + field[2].length));
        } else {
            whoisValue(box, line);
        }
        if (n < lines.length - 1) {
            box.appendChild(document.createTextNode("\n"));
        }
    });
}

export function whoisClick() {
    const show: HTMLElement = document.getElementById("show");
    if (whoisState !== "none") {
        // hide the record, back to the normal size
        show.className = "mini";
        resetWhois();
        return;
    }
    const box: HTMLElement = document.querySelector("#show .whois");
    const subject: string = panelSubject;
    const source: HTMLElement = document.querySelector("#show .whois-source");
    const server: string = (document.querySelector("#show .whois-server") as HTMLSelectElement).value;
    whoisState = "loading";
    box.textContent = "Loading the whois record...";
    source.textContent = "";
    setButton("#show .whois-toggle", "fa-address-book", "Hide whois");
    query(subject, (record: string, answered?: string) => {
        if (panelSubject !== subject || whoisState !== "loading") {
            return;  // another selection, or hidden meanwhile
        }
        whoisState = "loaded";
        if (record.trim()) {
            showWhoisRecord(box, record.trim());
        } else {
            box.textContent = "No whois record found.";
        }
        if (answered && answered !== "default") {
            source.textContent = "Server: " + answered;
        }
        (document.querySelector("#show .whois-expand") as HTMLElement).hidden = false;
        (document.querySelector("#show .whois-copy") as HTMLElement).hidden = false;
    }, server);
}

// another whois server: query it again when a record is shown or loading
document.querySelector("#show .whois-server").addEventListener("change", () => {
    if (whoisState !== "none") {
        whoisState = "none";
        whoisClick();
    }
});

/** copy text to the clipboard, with a fallback where the Clipboard API is missing */
function copyText(text: string): Promise<void> {
    if (navigator.clipboard && window.isSecureContext) {
        return navigator.clipboard.writeText(text);
    }
    return new Promise((resolve, reject) => {
        const area = document.createElement("textarea");
        area.value = text;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(area);
        ok ? resolve() : reject(new Error("copy failed"));
    });
}

let copyFeedback: number = null;

export function whoisCopyClick() {
    const record: string = document.querySelector("#show .whois").textContent;
    const feedback = (icon: string, label: string) => {
        setButton("#show .whois-copy", icon, label);
        window.clearTimeout(copyFeedback);
        copyFeedback = window.setTimeout(() => setButton("#show .whois-copy", "fa-clipboard", "Copy"), 1500);
    };
    copyText(record).then(() => feedback("fa-check", "Copied"), () => feedback("fa-times", "Copy failed"));
}

export function whoisExpandClick() {
    const show: HTMLElement = document.getElementById("show");
    const enlarge: boolean = show.className !== "full";
    show.className = enlarge ? "full" : "mini";
    setButton("#show .whois-expand", enlarge ? "fa-compress" : "fa-expand", enlarge ? "Reduce" : "Enlarge");
}

// ---------------------------------------------------------------------------
// Legend and "About" panel
// ---------------------------------------------------------------------------

const legendElement: HTMLElement = document.getElementById("legend");
const aboutElement: HTMLElement = document.getElementById("about");
let focusBeforeAbout: HTMLElement = null;

function setLegendCollapsed(collapsed: boolean) {
    legendElement.classList.toggle("collapsed", collapsed);
    legendElement.querySelector(".legend-toggle").setAttribute("aria-expanded", String(!collapsed));
}

function updateLegendZoom() {
    const prefix: number = Math.min(mymap.getZoom() * 2, 32);
    const count: number = Math.pow(2, 32 - prefix);
    document.getElementById("legend-prefix").textContent = "/" + prefix;
    document.getElementById("legend-count").textContent =
        "(" + count.toLocaleString("en-US") + (count === 1 ? " address)" : " addresses)");
}

const LegendControl = L.Control.extend({
    onAdd: function () {
        L.DomEvent.disableClickPropagation(legendElement);
        L.DomEvent.disableScrollPropagation(legendElement);
        return legendElement;
    }
});
new LegendControl({ position: "bottomright" }).addTo(mymap);

legendElement.querySelector(".legend-toggle").addEventListener("click", () => {
    setLegendCollapsed(!legendElement.classList.contains("collapsed"));
});
// small screens: keep the map visible, the legend opens on demand
setLegendCollapsed(window.matchMedia("(max-width: 600px)").matches);
updateLegendZoom();
mymap.on("zoomend", updateLegendZoom);

const AboutControl = L.Control.extend({
    onAdd: function () {
        const container: HTMLElement = L.DomUtil.create("div", "leaflet-bar about-control");
        const button: HTMLAnchorElement = L.DomUtil.create("a", "", container) as HTMLAnchorElement;
        button.href = "#about";
        button.title = "About this map";
        button.setAttribute("role", "button");
        button.setAttribute("aria-label", "About this map");
        button.innerHTML = '<i class="fa fa-info" aria-hidden="true"></i>';
        L.DomEvent.disableClickPropagation(container);
        L.DomEvent.on(button, "click", (e: Event) => {
            L.DomEvent.preventDefault(e);
            openAbout();
        });
        return container;
    }
});
new AboutControl({ position: "topleft" }).addTo(mymap);

const LocateControl = L.Control.extend({
    onAdd: function () {
        const container: HTMLElement = L.DomUtil.create("div", "leaflet-bar locate-control");
        const button: HTMLAnchorElement = L.DomUtil.create("a", "", container) as HTMLAnchorElement;
        button.href = "#";
        button.title = "Show where you are";
        button.setAttribute("role", "button");
        button.setAttribute("aria-label", "Show where you are");
        button.innerHTML = '<i class="fa fa-crosshairs" aria-hidden="true"></i>';
        L.DomEvent.disableClickPropagation(container);
        L.DomEvent.on(button, "click", (e: Event) => {
            L.DomEvent.preventDefault(e);
            locateVisitor();
        });
        return container;
    }
});
new LocateControl({ position: "topleft" }).addTo(mymap);

export function openAbout() {
    focusBeforeAbout = document.activeElement as HTMLElement;
    aboutElement.hidden = false;
    (aboutElement.querySelector(".about-close") as HTMLElement).focus();
}

export function closeAbout() {
    aboutElement.hidden = true;
    focusBeforeAbout && focusBeforeAbout.focus();
}

// What's new: the changes visible on the site (client/views/whatsnew.pug)
const whatsNewElement: HTMLElement = document.getElementById("whatsnew");
let focusBeforeWhatsNew: HTMLElement = null;

export function openWhatsNew() {
    // opened from the About panel: What's new replaces it
    if (!aboutElement.hidden) {
        aboutElement.hidden = true;
    } else {
        focusBeforeWhatsNew = document.activeElement as HTMLElement;
    }
    whatsNewElement.hidden = false;
    (whatsNewElement.querySelector(".about-close") as HTMLElement).focus();
}

export function closeWhatsNew() {
    whatsNewElement.hidden = true;
    const back = focusBeforeWhatsNew || focusBeforeAbout;
    back && back.focus();
}
whatsNewElement.addEventListener("click", (e: MouseEvent) => {
    if (e.target === whatsNewElement) {
        closeWhatsNew();
    }
});

// close on Escape or on a click outside the panel
document.addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key !== "Escape") {
        return;
    }
    const notice: HTMLElement = document.getElementById("notice");
    const search: HTMLInputElement = document.querySelector("#search input");
    if (!aboutElement.hidden) {
        closeAbout();
    } else if (!whatsNewElement.hidden) {
        closeWhatsNew();
    } else if (!notice.hidden || (document.activeElement === search && search.value)) {
        // a search failed (or is being typed): start again with an empty field
        notice.hidden = true;
        search.value = "";
        search.focus();
    } else if (highlight) {
        exitSearch();
    }
});
aboutElement.addEventListener("click", (e: MouseEvent) => {
    if (e.target === aboutElement) {
        closeAbout();
    }
});

// Buttons and the search field declare their action in data-ui: no inline
// event handlers, so the Content-Security-Policy can forbid inline scripts
const clickActions: { [name: string]: (el: HTMLElement) => void } = {
    openAbout: () => openAbout(),
    closeAbout: () => closeAbout(),
    openWhatsNew: () => openWhatsNew(),
    closeWhatsNew: () => closeWhatsNew(),
    exportHighlight: () => exportHighlight(),
    closeStats: () => closeStats(),
    openWelcome: () => openWelcome(),
    closeWelcome: () => closeWelcome(),
    welcomeAbout: () => {
        closeWelcome();
        openAbout();
    },
    whoisClick: () => whoisClick(),
    whoisExpandClick: () => whoisExpandClick(),
    whoisCopyClick: () => whoisCopyClick(),
    closePanel: () => { document.getElementById("show").className = "off"; },
    exitSearch: () => exitSearch(),
    // switch the layout: the page reloads, its URL keeps the selection
    setCurve: (el) => {
        const value: Curve = el.getAttribute("data-curve") === "hilbert" ? "hilbert" : "z";
        if (value === curve) {
            return;
        }
        try {
            window.localStorage.setItem(CURVE_KEY, value);
        } catch (e) {
            return;  // storage blocked: the choice could not be kept
        }
        saveView();
        window.location.reload();
    },
    closeNotice: (el) => { (el.parentNode as HTMLElement).hidden = true; },
};
document.addEventListener("click", (e) => {
    const el = (e.target as HTMLElement).closest ? (e.target as HTMLElement).closest("[data-ui]") as HTMLElement : null;
    const action = el && clickActions[el.getAttribute("data-ui")];
    if (action) {
        // a link that opens a panel (href="#..." works without the script)
        if (el.tagName === "A" && (el.getAttribute("href") || "").charAt(0) === "#") {
            e.preventDefault();
        }
        action(el);
    }
});
// search on Enter, even with the same text as before (e.g. to get the list of
// results again): the "change" event only fires when the text changed
document.addEventListener("keydown", (e: KeyboardEvent) => {
    const el = e.target as HTMLInputElement;
    if (e.key === "Enter" && el && el.getAttribute && el.getAttribute("data-ui") === "search") {
        e.preventDefault();
        addMarkerForIP(el.value);
    }
});

document.querySelectorAll(".legend-layout button").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.getAttribute("data-curve") === curve));
});

// typing a new search hides the message about the previous one
document.querySelector("#search input").addEventListener("input", () => {
    document.getElementById("notice").hidden = true;
});

// ---------------------------------------------------------------------------
// Statistics: rankings of networks, countries and registries, as bars.
// A click on a network or a country highlights its blocks on the map.
// ---------------------------------------------------------------------------

interface IStats {
    total: number;
    located: number;
    announced: number;
    networks: { asn: number, name: string, count: number }[];
    organisations: { name: string, networks: number, count: number }[];
    countries: { code: string, name: string, count: number }[];
    registries: { name: string, count: number }[];
    available: { name: string, available: number, reserved: number }[];
}

interface ICountryBlocks {
    code: string;
    name: string;
    count: number;
    ranges: number;
    blocks: number[][];
    truncated: boolean;
    largest: string[];
}

// map colors of the registries (same as the tiles and the legend)
const REGISTRY_COLORS: { [name: string]: string } = {
    ARIN: "#eda100", RIPE: "#6250d6", APNIC: "#e34948", LACNIC: "#008300", AFRINIC: "#1baf7a", Reserved: "#c3c2b7",
};

const statsElement: HTMLElement = document.getElementById("stats");
let statsData: IStats = null;
let statsTab: string = "networks";
let statsGroup: string = "organisation";
let focusBeforeStats: HTMLElement = null;

/** 1.5 billion, 214.8 million, 98,304 */
function formatBig(n: number): string {
    if (n >= 1e9) {
        return (n / 1e9).toFixed(2) + " billion";
    }
    if (n >= 1e6) {
        return (n / 1e6).toFixed(1) + " million";
    }
    return n.toLocaleString("en-US");
}

function formatPercent(part: number, total: number): string {
    const p = part / total * 100;
    if (part === 0) {
        return "0%";
    }
    if (p < 0.01) {
        return "<0.01%";
    }
    return (p >= 10 ? p.toFixed(0) : p >= 1 ? p.toFixed(1) : p.toFixed(2)) + "%";
}

export function openStats() {
    focusBeforeStats = document.activeElement as HTMLElement;
    statsElement.hidden = false;
    (statsElement.querySelector(".about-close") as HTMLElement).focus();
    if (statsData) {
        renderStats();
    } else {
        statsElement.querySelector(".stats-intro").textContent = "Loading...";
        // versioned like the tiles and the page script: a cached answer from
        // before a deploy or a data refresh is never reused
        const script = document.querySelector("script[src*='bundle.js']") as HTMLScriptElement;
        const codeVersion = script ? (/[?&]v=([0-9a-f]+)/.exec(script.src) || ["", ""])[1] : "";
        queryJson(`/search/stats?v=${tileVersion}-${codeVersion}`, (data: IStats) => {
            statsData = data;
            renderStats();
        });
    }
}

export function closeStats() {
    statsElement.hidden = true;
    focusBeforeStats && focusBeforeStats.focus();
}

/** a ranking row: rank, name, details, bar (share of the largest), value */
function statsRow(rank: number, name: string, sub: string, flag: string, count: number, max: number,
                  total: number, color: string, onClick: () => void): HTMLLIElement {
    const li = document.createElement("li");
    const row: HTMLElement = document.createElement(onClick ? "button" : "div");
    row.className = "stats-row";
    if (onClick) {
        (row as HTMLButtonElement).type = "button";
        row.title = "Highlight on the map";
        row.addEventListener("click", onClick);
    }
    const r = document.createElement("span");
    r.className = "stats-rank";
    r.textContent = String(rank);
    const n = document.createElement("span");
    n.className = "stats-name";
    const label = document.createElement("span");
    label.className = "label";
    label.textContent = name;
    n.appendChild(label);
    if (flag && /^[A-Z]{2}$/.test(flag)) {
        const f = document.createElement("span");
        f.className = "flag fi fi-" + flag.toLowerCase();
        f.setAttribute("aria-hidden", "true");
        n.appendChild(f);
    }
    if (sub) {
        const s = document.createElement("span");
        s.className = "sub";
        s.textContent = sub;
        n.appendChild(s);
    }
    const v = document.createElement("span");
    v.className = "stats-value";
    v.textContent = `${formatBig(count)} · ${formatPercent(count, total)}`;
    const bar = document.createElement("span");
    bar.className = "stats-bar";
    bar.setAttribute("aria-hidden", "true");
    const fill = document.createElement("span");
    fill.style.width = Math.max(count / max * 100, 0.5) + "%";
    if (color) {
        fill.style.setProperty("--bar", color);
    }
    bar.appendChild(fill);
    row.appendChild(r);
    row.appendChild(n);
    row.appendChild(v);
    row.appendChild(bar);
    li.appendChild(row);
    return li;
}

function renderStats() {
    const d = statsData;
    const list: HTMLElement = statsElement.querySelector(".stats-list");
    const intro: HTMLElement = statsElement.querySelector(".stats-intro");
    const note: HTMLElement = statsElement.querySelector(".stats-note");
    const options: HTMLElement = statsElement.querySelector(".stats-options");
    list.textContent = "";
    statsElement.querySelectorAll(".stats-tabs button").forEach((b) => {
        b.setAttribute("aria-selected", String(b.getAttribute("data-tab") === statsTab));
    });
    options.hidden = statsTab !== "networks";
    options.querySelectorAll("button").forEach((b) => {
        b.setAttribute("aria-pressed", String(b.getAttribute("data-group") === statsGroup));
    });
    const back: IBack = { label: "Statistics", go: openStats };
    const pick = (go: () => void) => () => {
        closeStats();
        go();
    };

    if (statsTab === "networks" && statsGroup === "asn") {
        intro.textContent = "The 20 networks (ASN) announcing the most IPv4 addresses. "
            + "Percentages are shares of the whole IPv4 space.";
        const max = d.networks[0] ? d.networks[0].count : 1;
        d.networks.forEach((n, i) => list.appendChild(statsRow(i + 1, n.name, `AS${n.asn}`, null, n.count, max,
            d.total, null, pick(() => showNetwork(n.asn, back)))));
    } else if (statsTab === "networks") {
        intro.textContent = "The 20 organisations announcing the most IPv4 addresses, all their networks (ASN) "
            + "together. Percentages are shares of the whole IPv4 space.";
        const max = d.organisations[0] ? d.organisations[0].count : 1;
        d.organisations.forEach((o, i) => list.appendChild(statsRow(i + 1, o.name,
            o.networks > 1 ? `${o.networks} networks` : "", null, o.count, max, d.total, null,
            pick(() => showNetworkName(o.name, back)))));
    } else if (statsTab === "countries") {
        intro.textContent = "The 20 countries and territories with the most IPv4 addresses, according to "
            + "IP2Location LITE geolocation. Percentages are shares of the whole IPv4 space.";
        const max = d.countries[0] ? d.countries[0].count : 1;
        d.countries.forEach((c, i) => list.appendChild(statsRow(i + 1, c.name, "", c.code, c.count, max,
            d.total, null, pick(() => showCountry(c.code, back)))));
    } else if (statsTab === "available") {
        d.available = d.available || [];
        const free = d.available.reduce((sum, r) => sum + r.available, 0);
        const aside = d.available.filter((r) => r.name !== "IANA").reduce((sum, r) => sum + r.reserved, 0);
        intro.textContent = `Addresses still free in the registries' pools: ${formatBig(free)}, `
            + `${formatPercent(free, d.total)} of the IPv4 space. They are handed out in small blocks `
            + "to newcomers, often through a waiting list.";
        const max = Math.max(1, ...d.available.map((r) => r.available));
        d.available.filter((r) => r.name !== "IANA" || r.available > 0).forEach((r, i) => {
            // IANA's reserved space is the technical ranges, not a pool kept aside
            const sub = r.reserved && r.name !== "IANA" ? `+ ${formatBig(r.reserved)} kept aside` : "";
            list.appendChild(statsRow(i + 1, r.name, sub, null, r.available, max, d.total,
                REGISTRY_COLORS[r.name] || REGISTRY_COLORS.Reserved,
                r.available ? pick(() => showAvailable(r.name, back)) : null));
        });
        note.textContent = `Kept aside (${formatBig(aside)}): space a registry does not hand out yet, `
            + "such as returned blocks in quarantine. Not counted at all: the ranges IANA reserves "
            + "(private networks, multicast, future use...). Source: NRO statistics of the day. "
            + "Click a registry to highlight its free blocks on the map.";
        return;
    } else {
        intro.textContent = "The whole IPv4 space by the registry each range is delegated to (NRO statistics). "
            + "Reserved: private, multicast, future use and space not delegated yet.";
        const max = Math.max(...d.registries.map((r) => r.count));
        d.registries.forEach((r, i) => list.appendChild(statsRow(i + 1, r.name, "", null, r.count, max,
            d.total, REGISTRY_COLORS[r.name] || null, null)));
    }
    note.textContent = `Out of ${formatBig(d.total)} IPv4 addresses, ${formatBig(d.announced)} are announced `
        + `by a network and ${formatBig(d.located)} have a country. `
        + "Click a network or a country to highlight it on the map."
        + (statsTab === "countries" ? " Names are the common English names of countries and territories, "
            + "with no position implied on their status or borders." : "");
}

statsElement.querySelectorAll(".stats-tabs button").forEach((b) => {
    b.addEventListener("click", () => {
        statsTab = b.getAttribute("data-tab");
        renderStats();
    });
});
statsElement.querySelectorAll(".stats-options button").forEach((b) => {
    b.addEventListener("click", () => {
        statsGroup = b.getAttribute("data-group");
        renderStats();
    });
});
statsElement.addEventListener("click", (e: MouseEvent) => {
    if (e.target === statsElement) {
        closeStats();
    }
});
document.addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key === "Escape" && !statsElement.hidden) {
        e.stopImmediatePropagation();
        closeStats();
    }
}, true);

/** highlight the blocks still free in a registry's pool */
function showAvailable(rir: string, back: IBack = null) {
    queryJson(`/search/available?rir=${encodeURIComponent(rir)}`, (a: ICountryBlocks) => {
        const title = `Available at ${a.name}`;
        highlightBlocks(a, title);
        updateQueryParamIp("available:" + rir);
        const container = showPanelText(title);
        addBackButton(container, back);
        const p = document.createElement("p");
        p.textContent = "Still free in the registry's pool (NRO statistics of the day).";
        detailSection(container, "Status").appendChild(p);
        renderHighlightDetails(container, a, { label: `Back to ${title}`, go: () => showAvailable(rir, back) });
    });
}

/** highlight the blocks of a country */
function showCountry(code: string, back: IBack = null) {
    queryJson(`/search/country/${encodeURIComponent(code)}`, (c: ICountryBlocks) => {
        highlightBlocks(c, c.name);
        updateQueryParamIp("country:" + c.code);
        const container = showPanelText(c.name);
        addBackButton(container, back);
        const p = document.createElement("p");
        p.className = "stats-country";
        const flag = document.createElement("span");
        flag.className = "flag fi fi-" + c.code.toLowerCase();
        flag.setAttribute("aria-hidden", "true");
        p.appendChild(flag);
        p.appendChild(document.createTextNode(" " + c.code + " (IP2Location LITE geolocation)"));
        detailSection(container, "Country").appendChild(p);
        renderHighlightDetails(container, c, { label: `Back to ${c.name}`, go: () => showCountry(code, back) });
    });
}

const StatsControl = L.Control.extend({
    onAdd: function () {
        const container: HTMLElement = L.DomUtil.create("div", "leaflet-bar stats-control");
        const button: HTMLAnchorElement = L.DomUtil.create("a", "", container) as HTMLAnchorElement;
        button.href = "#";
        button.title = "Statistics: largest networks and countries";
        button.setAttribute("role", "button");
        button.setAttribute("aria-label", "Statistics");
        button.innerHTML = '<i class="fa fa-bar-chart" aria-hidden="true"></i>';
        L.DomEvent.disableClickPropagation(container);
        L.DomEvent.on(button, "click", (e: Event) => {
            L.DomEvent.preventDefault(e);
            openStats();
        });
        return container;
    }
});
new StatsControl({ position: "topleft" }).addTo(mymap);

// camera: the part of the map on screen as an image
const CameraControl = L.Control.extend({
    onAdd: function () {
        const container: HTMLElement = L.DomUtil.create("div", "leaflet-bar camera-control");
        const button: HTMLAnchorElement = L.DomUtil.create("a", "", container) as HTMLAnchorElement;
        button.href = "#";
        button.title = "Save this view as an image";
        button.setAttribute("role", "button");
        button.setAttribute("aria-label", "Save this view as an image");
        button.innerHTML = '<i class="fa fa-camera" aria-hidden="true"></i>';
        L.DomEvent.disableClickPropagation(container);
        L.DomEvent.on(button, "click", (e: Event) => {
            L.DomEvent.preventDefault(e);
            exportView();
        });
        return container;
    }
});
new CameraControl({ position: "topleft" }).addTo(mymap);

// ---------------------------------------------------------------------------
// Welcome card (first visit) and search examples
// ---------------------------------------------------------------------------

const WELCOME_KEY = "ipv4explorer.welcomed";
const welcomeElement: HTMLElement = document.getElementById("welcome");
const searchInput: HTMLInputElement = document.querySelector("#search input");
const searchExamples: HTMLElement = document.getElementById("search-examples");

export function openWelcome() {
    welcomeElement.hidden = false;
    (welcomeElement.querySelector(".welcome-start") as HTMLElement).focus();
}

export function closeWelcome() {
    welcomeElement.hidden = true;
    try {
        window.localStorage.setItem(WELCOME_KEY, "1");
    } catch (e) {
        // not remembered: shown again next time
    }
}

/** first visit, on the plain home page (not a shared link, not a layout switch) */
function welcomeIfNew() {
    const selection = isIPv4(initialSelection) ? sharedAddress : initialSelection !== "" && !visitorIPv6;
    if (selection || initialRange || keepView) {
        return;
    }
    let seen = false;
    try {
        seen = window.localStorage.getItem(WELCOME_KEY) === "1";
    } catch (e) {
        seen = false;
    }
    if (!seen) {
        openWelcome();
    }
}
window.addEventListener("load", () => window.setTimeout(welcomeIfNew, 0));

/** an example search, from the welcome card or under the search bar */
function runExample(term: string) {
    closeWelcome();
    searchExamples.hidden = true;
    searchInput.value = term;
    searchInput.blur();
    addMarkerForIP(term);
}

document.querySelectorAll("[data-example]").forEach((b) => {
    // mousedown would blur the search field and hide the examples before the click
    b.addEventListener("mousedown", (e: Event) => e.preventDefault());
    b.addEventListener("click", () => runExample(b.getAttribute("data-example")));
});

// examples under the search bar while it is empty
const toggleExamples = () => {
    searchExamples.hidden = !(document.activeElement === searchInput && searchInput.value === "");
};
searchInput.addEventListener("focus", toggleExamples);
searchInput.addEventListener("input", toggleExamples);
searchInput.addEventListener("blur", () => { searchExamples.hidden = true; });

welcomeElement.addEventListener("click", (e: MouseEvent) => {
    if (e.target === welcomeElement) {
        closeWelcome();
    }
});
document.addEventListener("keydown", (e: KeyboardEvent) => {
    if (e.key === "Escape" && !welcomeElement.hidden) {
        e.stopImmediatePropagation();
        closeWelcome();
    }
}, true);

// ---------------------------------------------------------------------------
// Zoom scale: one tick per zoom level (top: a single address, bottom: the
// whole space), the current level marked, a click on a tick zooms there.
// ---------------------------------------------------------------------------

const SCALE_ROW: number = 16;  // px per zoom level
const SCALE_MILESTONES: { [zoom: number]: string } = {
    16: "1 address",
    12: "/24 · 256",
    8: "/16 · 65,536",
    4: "/8 · 16.7 million",
    0: "All of IPv4",
};

function scaleTitle(zoom: number): string {
    const prefix: number = Math.min(zoom * 2, 32);
    const count: number = Math.pow(2, 32 - prefix);
    return `Zoom ${zoom}: one tile is a /${prefix}, ` + count.toLocaleString("en-US") + (count === 1 ? " address" : " addresses");
}

const ZoomScaleControl = L.Control.extend({
    onAdd: function (map: L.Map) {
        const max: number = map.getMaxZoom();
        const min: number = Math.max(0, map.getMinZoom());
        const container: HTMLElement = L.DomUtil.create("div", "zoom-scale");
        container.setAttribute("role", "group");
        container.setAttribute("aria-label", "Zoom level");
        const track: HTMLElement = L.DomUtil.create("div", "zs-track", container);
        track.style.height = ((max - min) * SCALE_ROW) + "px";
        for (let z = max; z >= min; z--) {
            const tick = L.DomUtil.create("button", "zs-tick" + (z in SCALE_MILESTONES ? " zs-major" : ""), container) as HTMLButtonElement;
            tick.type = "button";
            tick.style.top = ((max - z) * SCALE_ROW) + "px";
            tick.title = scaleTitle(z);
            tick.setAttribute("aria-label", scaleTitle(z));
            tick.setAttribute("data-zoom", String(z));
            L.DomUtil.create("span", "zs-mark", tick);
            if (z in SCALE_MILESTONES) {
                const label = L.DomUtil.create("span", "zs-label", tick);
                label.textContent = SCALE_MILESTONES[z];
            }
            L.DomEvent.on(tick, "click", () => map.setZoom(z));
        }
        const thumb: HTMLElement = L.DomUtil.create("div", "zs-thumb", container);
        const place = (zoom: number, animate: boolean) => {
            thumb.classList.toggle("zs-animate", animate);
            thumb.style.top = ((max - Math.max(min, Math.min(max, zoom))) * SCALE_ROW) + "px";
            const level = Math.round(zoom);
            container.querySelectorAll(".zs-tick").forEach((t) => {
                t.classList.toggle("zs-current", Number(t.getAttribute("data-zoom")) === level);
            });
        };
        // CSS zoom animations: move with them; flights (flyTo): follow each frame
        map.on("zoomanim", (e: any) => place(e.zoom, true));
        map.on("zoom", () => place(map.getZoom(), false));
        map.whenReady(() => place(map.getZoom(), false));
        L.DomEvent.disableClickPropagation(container);
        L.DomEvent.disableScrollPropagation(container);
        return container;
    }
});
new ZoomScaleControl({ position: "topleft" }).addTo(mymap);
