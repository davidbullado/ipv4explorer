import { IPv4, getIPFromXYZ } from "../ipv4/index";
import {getCountriesRange, getCountries, getCountriesInfo, getASNs, filterOnIpWhois} from "./ipDetails";
import { getFlagDataUri } from "./flags";
import { getRIR } from "../ip2lite/rir";

/**
 * Registry colors: five hues of a data-viz categorical palette, checked with a
 * colorblind simulation on every pair (a map puts any two registries side by
 * side): worst pair OKLab Delta E 15.6 for normal vision, 6.9 under protan /
 * deutan simulation, which is legal because every tile also names its
 * registry in text. Reserved space (IANA) is a neutral gray.
 */
export const RIR_COLORS: { [rir: string]: string } = {
  ARIN: "#eda100",     // amber
  RIPE: "#6250d6",     // violet
  APNIC: "#e34948",    // red
  LACNIC: "#008300",   // green
  AFRINIC: "#1baf7a",  // aqua
  IANA: "#e1e0d9",     // reserved: neutral gray
};

/**
 * Legacy blocks: /8s assigned by IANA to their holder before the regional
 * registries existed, and still held. Their registry color gets diagonal
 * stripes, and zoomed out the holder is the main label. The US Department of
 * Defense holds twelve of them under various IANA designations.
 */
const DOD_PREFIXES: number[] = [6, 11, 21, 22, 26, 28, 29, 30, 33, 55, 214, 215];

/** the holder of the legacy /8 containing this address ("US DoD" for the DoD), or null */
function legacyHolder(resWhois): string {
  if (!resWhois.length || !resWhois.every((r) => r.legacy && r.designation === resWhois[0].designation)) {
    return null;
  }
  const first = Number(resWhois[0].ip.split(".")[0]);
  return DOD_PREFIXES.indexOf(first) >= 0 ? "US DoD" : resWhois[0].designation;
}

// stripes of the legacy blocks used by the tile being built, by fill color
let usedStripes: Set<string> = new Set();

/**
 * Fill of a tile: its color, or for a legacy block a pattern of that color
 * with darker diagonal stripes. The pattern repeats every 16 px in the tile's
 * coordinates, so the stripes continue from one tile to the next.
 */
function tileFill(color: string, legacy: string): string {
  if (!legacy) {
    return color;
  }
  usedStripes.add(color);
  return `url(#legacy-${color.replace("#", "")})`;
}

function stripeDefs(): string {
  let defs = "";
  usedStripes.forEach((color) => {
    defs += `<pattern id="legacy-${color.replace("#", "")}" patternUnits="userSpaceOnUse" width="16" height="16">
      <rect width="16" height="16" fill="${color}" />
      <path d="M-2,2 L2,-2 M0,16 L16,0 M14,18 L18,14" stroke="#000" stroke-opacity="0.13" stroke-width="5" />
    </pattern>`;
  });
  return defs;
}

function getColorFromWhois ({whois, designation}) {
  if (!designation || designation === ""){
    designation = "void";
  }
  const base: string = RIR_COLORS[whois] || RIR_COLORS.IANA;
  // neighbours with another designation or country get a slightly lighter or
  // darker shade of the same hue, so borders show where the owner changes
  return colorObjectToString(shade(colorStringToObject(base), designation));
}

/** lighter (up to 14% white) or darker (up to 10% black), from a hash of key */
function shade(c: { r: number, g: number, b: number }, key: string) {
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (key.charCodeAt(i) + ((hash << 5) - hash)) | 0;
  }
  const t = ((hash >>> 0) % 1000) / 500 - 1;  // -1 .. 1
  const target = t >= 0 ? 255 : 0;
  const amount = t >= 0 ? 0.14 * t : -0.10 * t;
  const mix = (v: number) => Math.round(v + (target - v) * amount);
  return { r: mix(c.r), g: mix(c.g), b: mix(c.b) };
}

/** relative luminance (WCAG) */
function luminance(c: { r: number, g: number, b: number }): number {
  const lin = (v: number) => {
    v = v / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
}

/** white or near-black text, whichever contrasts most with the fill */
function getTextColor(fillRect) {
  const L = luminance(colorStringToObject(fillRect));
  const onWhite = (1 + 0.05) / (L + 0.05);
  const onBlack = (L + 0.05) / (0.0033 + 0.05);
  return onWhite >= onBlack ? "#ffffff" : "#0b0b0b";
}

function colorStringToObject (colorStr) {
  return {
    r: parseInt("0x"+colorStr.substr(1,2)),
    g: parseInt("0x"+colorStr.substr(3,2)),
    b: parseInt("0x"+colorStr.substr(5,2))
  }
}

function colorObjectToString (colorObj){
  
  return "#" + ("00"+colorObj.r.toString(16)).slice(-2) + ("00"+colorObj.g.toString(16)).slice(-2) + ("00"+colorObj.b.toString(16)).slice(-2);
  
}

function moreThanOneCountry(ipValue: number, zoom: number) {
  let moreThanOne = false;
  let ipEnd: IPv4;

  // get last ip of the block given zoom
  ipEnd = (new IPv4(ipValue)).getLastIPMask(zoom * 2);
  const myRange = getCountriesRange(ipValue, ipEnd.pVal);
  if (myRange.length > 1) {
      const myVal = myRange[0].countryCode ;
      for (var i = 0; i < myRange.length && !moreThanOne; i++) {
          moreThanOne = myVal != myRange[i].countryCode;
      }
  }
  return moreThanOne ;
}


export function getXYZTileInfo (point){
  const ipTile: IPv4 = getIPFromXYZ(point.x,point.y,point.z);

  if (!ipTile) {
    return null;
  }

  let strIP: string = ipTile.toString();
  // single ip scale
  if (point.z < 16) {
      strIP += "/" + (point.z * 2) + "\n";
  }
  // list all Regional Internet Registries where my ip belong
  const resWhois = filterOnIpWhois(ipTile, ipTile.getLastIPMask(point.z * 2));

  let res= {x: point.x, y: point.y, z: point.z, desc: null, whois: resWhois[0].whois, date: null, ip: strIP.trim()};
  
  if ( point.z > 5 ) {
      res.desc = getCountries(ipTile.pVal,point.z) ;
      res.date = "";
  } else {
      //res.desc = resWhois[0].designation ;
      res.date = resWhois[0].date;

      const mapRIR = new Map();
      resWhois.forEach((r) => {
        mapRIR.set(r.designation, r.date);
      });
      // get the designation
      const arrRIRdes = Array.from(mapRIR.keys());
      // concat them into csv with a trailing ... if more than 4 designation.
      res.desc = arrRIRdes.slice(0, 4).join(", ") + (mapRIR.size > 4 ? ", " + arrRIRdes[4] + ", ..." : "");
      if (mapRIR.size > 1) {
        res.date = "";
      }

  }

  return res;
}

export function getXYTile (point) {

  const ipTile: IPv4 = getIPFromXYZ(point.x,point.y,point.z);

  if (!ipTile) {
    return null;
  }

  let strIP: string = ipTile.toString();
  // single ip scale
  /*if (point.z < 16) {
      strIP += "/" + (point.z * 2) + "\n";
  }*/
  // list all Regional Internet Registries where my ip belong
  const resWhois = filterOnIpWhois(ipTile, ipTile.getLastIPMask(point.z * 2));
  // registry from the NRO delegations (follows transfers), IANA /8 table as fallback
  const rir: string = getRIR(ipTile.pVal, ipTile.getLastIPMask(point.z * 2).pVal);
  const whois: string = rir !== null ? rir : resWhois[0].whois;

  let res= {x: point.x, y: point.y, z: point.z, desc: null, countryCode: null, asn: null, whois: whois, date: null, ip: strIP, ipEnd: ipTile.getLastIPMask(point.z * 2).pString, svg:null,
    legacy: legacyHolder(resWhois)};
  
  if ( point.z > 5 ) {
      const countries = getCountriesInfo(ipTile.pVal, point.z);
      res.desc = countries.desc;
      res.countryCode = countries.code;
      res.asn = getASNs(ipTile.pVal,point.z);
      res.date = "";
  } else {
      //res.desc = resWhois[0].designation ;
      res.date = resWhois[0].date;

      const mapRIR = new Map();
      resWhois.forEach((r) => {
        mapRIR.set(r.designation, r.date);
      });
      // get the designation
      const arrRIRdes = Array.from(mapRIR.keys());
      // concat them into csv with a trailing ... if more than 4 designation.
      res.desc = arrRIRdes.slice(0, 4).join(", ") + (mapRIR.size > 4 ? ", " + arrRIRdes[4] + ", ..." : "");
      if (mapRIR.size > 1) {
        res.date = "";
      }

  }

  return res;
};
export function isTileInfoMoreThanOne (point) {
  const ipTile: IPv4 = getIPFromXYZ(point.x,point.y,point.z);
  if (ipTile) {
      if ( point.z > 5 ) {
          return moreThanOneCountry(ipTile.pVal, point.z);
      } else {
          const resWhois = filterOnIpWhois(ipTile, ipTile.getLastIPMask(point.z * 2));
          let moreThanOne = false;
          if (resWhois.length > 1) {
              const myVal = resWhois[0].designation ;
              for (var i = 0; i < resWhois.length && !moreThanOne; i++) {
                  moreThanOne = myVal != resWhois[i].designation;
              }
          }
          return moreThanOne;
      }
  } else {
      return false;
  }
};

function compareTiles (tile1, tile2) {
  return tile1.desc === tile2.desc && tile1.whois === tile2.whois && tile1.legacy === tile2.legacy;
};

/**
 * Square off the corners shared with the same block. A corner is filled only
 * when both neighbours along it (side and top/bottom) belong to the block:
 * L-shaped blocks get crisp inner corners. Tiles touching only by a corner
 * are not joined: the diagonal bridges (and the black curves and triangles
 * that patched them) drew stray shapes into the neighbouring tiles.
 */
function genJoin(myNeighborsEquals, nbEqualsBtwThem, fillRect) {
  const eq = myNeighborsEquals;
  let join = "";
  // [row, column] of the two neighbours along each corner, and the corner square
  const corners: [number[], number[], number, number][] = [
    [[1, 0], [0, 1], 0, 0],      // top left
    [[0, 1], [1, 2], 238, 0],    // top right
    [[1, 2], [2, 1], 238, 238],  // bottom right
    [[2, 1], [1, 0], 0, 238],    // bottom left
  ];
  for (const [a, b, x, y] of corners) {
    if (eq[a[0]][a[1]] && eq[b[0]][b[1]]) {
      join += `
    <rect x="${x}" y="${y}" width="18" height="18" fill="${fillRect}" />`;
    }
  }
  return join;
}

/**
 * The tile drawn over the cell (x, y) of level z, on a map at zoom zinit: a
 * heterogeneous tile is split into quarters, at most 3 levels deep (see
 * tileConstruct). Edges are compared with what is drawn on the other side,
 * so both sides agree on where borders are.
 */
function drawnTile(x: number, y: number, z: number, zinit: number) {
  let level = Math.min(zinit, z);
  const at = (l: number) => ({ x: Math.floor(x / Math.pow(2, z - l)), y: Math.floor(y / Math.pow(2, z - l)), z: l });
  while (level < z && level < zinit + 3 && isTileInfoMoreThanOne(at(level))) {
    level++;
  }
  return getXYTile(at(level));
}

function genMatrix (currentTile, zinit, bigTile){
  var myNeighbors = [
      [null,null,null],
      [null,null,null],
      [null,null,null]
  ]
  var myNeighborsEquals = [
      [false,false,false],
      [false,false,false],
      [false,false,false]
  ];

  

  // ie: 10 - 8 = 2
  let deltaz = 0;
  if (bigTile){
    deltaz= currentTile.z - zinit;
  }

  for (var y=-1; y <= 1 ; y++){
      for (var x=-1; x <= 1; x++){
          if (y===0 && x===0) {
            continue;
          }
          let tileComp = {x: currentTile.x+x, y: currentTile.y+y, z: currentTile.z};
          if (deltaz > 0) {
            let tileAnsector = {x: tileComp.x >> deltaz,  y: tileComp.y >> deltaz,  z: zinit};
            // that neighbour is drawn whole, as one big tile: compare with it,
            // so both sides agree on whether the edge is a border
            if (!isTileInfoMoreThanOne(tileAnsector)) {
              tileComp = tileAnsector;
            }
          }
          var neighborTile = getXYTile(tileComp);
          // store neighbors reference
          myNeighbors[y+1][x+1] = neighborTile;
          // If neighbor shares the same whois
          if (neighborTile && compareTiles (neighborTile, currentTile)){
              myNeighborsEquals[y+1][x+1] = true; 
          }
      }
  }
  var nbTop   = myNeighbors[0][1];
  var nbRight = myNeighbors[1][2];
  var nbBot   = myNeighbors[2][1];
  var nbLeft  = myNeighbors[1][0];

  var nbEqualsBtwThem = {
      topRigth: null,
      botRight: null,
      botLeft: null,
      topLeft: null
  }

  if (nbTop && nbRight && compareTiles (nbTop,nbRight)){
      nbEqualsBtwThem.topRigth = { whois: nbTop.whois, designation: nbTop.desc };
  }
  if (nbRight && nbBot && compareTiles (nbRight,nbBot)){
      nbEqualsBtwThem.botRight = { whois: nbRight.whois , designation: nbRight.desc };
  }
  if (nbBot && nbLeft && compareTiles (nbBot,nbLeft)){
      nbEqualsBtwThem.botLeft = { whois: nbBot.whois , designation: nbBot.desc };
  }
  if (nbLeft && nbTop && compareTiles (nbLeft,nbTop)){
      nbEqualsBtwThem.topLeft = { whois: nbLeft.whois , designation: nbLeft.desc };
  }

  return {myNeighbors, myNeighborsEquals, nbEqualsBtwThem};
}

/**
 * Split a text into multiple lines given maximum length
 * @param myText Text to be cuted
 * @param maxLength Max length of a line
 */
export const splitTextMultipleLines = (myText, maxLength) => {
  const result = new Array();

  if ( myText.length > maxLength ) {
    
    const myStrings = myText.split(" ");
    let i = 0;

    do {
      let myLine = "";
      myLine = myStrings[i] ;
      i++;
      while (myLine.length < maxLength && i < myStrings.length) {          
        myLine += " " + myStrings[i] ;
        i++;
      }
      result.push(myLine);
    } while (i < myStrings.length) ;

  } else {
    result.push(myText);
  }
  return result;
}

// flags used by the tile being built: each one is embedded once, in <defs>
let usedFlags: Set<string> = new Set();

const FLAG_RATIO = 4 / 3;
// rough average glyph width of the tile font, to place a flag after a text
const CHAR_WIDTH = 0.5;

/**
 * Wrap a text in lines of at most maxChars characters (a single longer word
 * keeps its own line), at most maxLines lines, with "…" when it is cut.
 */
/** Text in a CDATA section: a "]]>" in a name would end it and break the tile. */
export function cdata(text: string): string {
  return "<![CDATA[" + String(text).split("]]>").join("]]]]><![CDATA[>") + "]]>";
}

function wrapLines(text: string, maxChars: number, maxLines: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter((w) => w.length)) {
    if (line && (line + " " + word).length > maxChars) {
      lines.push(line);
      line = word;
    } else {
      line = line ? line + " " + word : word;
    }
  }
  if (line) {
    lines.push(line);
  }
  if (lines.length > maxLines) {
    let last = lines[maxLines - 1];
    if (last.length > maxChars - 1) {
      last = last.slice(0, maxChars - 1);
    }
    lines.length = maxLines;
    lines[maxLines - 1] = last.replace(/\s+$/, "") + "…";
  }
  return lines;
}

/**
 * Centered lines of text starting at baseline firstY. When flagCode is given,
 * the flag is drawn right after the last line.
 */
function textLines(lines: string[], firstY: number, lineHeight: number, fontSize: number,
                   color: string, flagCode: string = null, opacity: number = 1): string {
  let svg = "";
  const flag = flagCode && getFlagDataUri(flagCode) ? flagCode.toLowerCase() : null;
  // keep every line inside the tile: shrink the font if the widest one is too long
  const MAX_WIDTH = 230;
  const widest = Math.max(0, ...lines.map((l, i) =>
    l.length * CHAR_WIDTH + (flag && i === lines.length - 1 ? 0.4 + 0.95 * FLAG_RATIO : 0)));
  if (widest * fontSize > MAX_WIDTH) {
    fontSize = Math.floor(MAX_WIDTH / widest);
  }
  lines.forEach((line, i) => {
    const y = firstY + i * lineHeight;
    const attrs = `font-size="${fontSize}" fill="${color}"` + (opacity < 1 ? ` fill-opacity="${opacity}"` : "");
    if (flag && i === lines.length - 1) {
      const flagHeight = Math.round(fontSize * 0.95);
      const flagWidth = Math.round(flagHeight * FLAG_RATIO);
      const gap = Math.round(fontSize * 0.4);
      const textWidth = line.length * fontSize * CHAR_WIDTH;
      const startX = Math.round(128 - (textWidth + gap + flagWidth) / 2);
      usedFlags.add(flag);
      svg += `<text text-anchor="start" x="${startX}" y="${y}" ${attrs}>${cdata(line)}</text>
      <use href="#flag-${flag}" x="${Math.round(startX + textWidth + gap)}" y="${Math.round(y - flagHeight * 0.85)}" width="${flagWidth}" height="${flagHeight}" />`;
    } else {
      svg += `<text text-anchor="middle" x="128" y="${y}" ${attrs}>${cdata(line)}</text>`;
    }
  });
  return svg;
}

/** <defs> content for the flags used by the last tile built */
function flagDefs(): string {
  let defs = "";
  usedFlags.forEach((code) => {
    defs += `<symbol id="flag-${code}" viewBox="0 0 640 480" preserveAspectRatio="none">
      <rect width="640" height="480" fill="#fff" />
      <image href="${getFlagDataUri(code)}" width="640" height="480" preserveAspectRatio="none" />
    </symbol>`;
  });
  return defs;
}

/**
 * 
 * @param getXYTile 
 * @param compareTo 
 * @param coord 
 * @param colorRect 
 * @param z_level Information about z depth. When multiple sub tiles are computed, indicate at which level there are. z -> 0 indicates the tile will be very tiny. So it is not necessary to compute many details
 */
function tileConstructSVG (coord, z_level, zinit) {

  let stroke = "";
  let textcolor = "";

  const currentTile = getXYTile(coord);
  const whois       = currentTile.whois;
  let   designation = currentTile.desc;
  const date        = currentTile.date;
  const asn         = currentTile.asn;

  const color = getColorFromWhois({whois,designation});
  const fillRect = tileFill(color, currentTile.legacy);

  textcolor = getTextColor(color);

  var join = "";
  var rect = {
    x:3,
    y:3,
    width:250,
    height:250
  } ;
  

  if (z_level > 0) {

    var {myNeighbors, myNeighborsEquals, nbEqualsBtwThem} = genMatrix (currentTile,zinit,false) ;

    const sizeMaskBorder = 16;
    
    var rectJoin = "";
    const offsetx = 2 ;
    const patchDepth = 2 ;
    const patchNbTiles = Math.pow(2, patchDepth);
    const patchWidth = (256-2*offsetx) / patchNbTiles ;
    const patchHeight = 15;
    const deeplevel = currentTile.z + patchDepth ;
    const comparable = z_level > 0 && currentTile.z <= 14 && ((currentTile.z <= 5 && deeplevel <= 5) || (currentTile.z > 5 && deeplevel > 5));
    let deepx;
    let deepy;

    // right
    if (myNeighborsEquals[1][2]) {
      rect.width+=sizeMaskBorder;
      stroke += `
      <line stroke-dasharray="4,4" x1="255" y1="10" x2="255" y2="245" />
      `
    } else {
      // big tile level
      if (comparable ) {
        deepx = (currentTile.x+1) * patchNbTiles ;
        deepy = currentTile.y * patchNbTiles ;
        for (let i =0 ; i < patchNbTiles ; i++){
          const tile1 = drawnTile(deepx, deepy+i, deeplevel, zinit);
          const tile2 = currentTile;
          if (tile1 && tile2 && compareTiles (tile1, tile2)) {
            rectJoin += `
            <rect x="${256-15}" y="${offsetx+i*patchWidth}" width="${patchHeight}" height="${patchWidth}" fill="${fillRect}" />
            <line stroke-dasharray="2,2" x1="255" y1="${offsetx+i*patchWidth}" x2="255" y2="${offsetx+(i+1)*patchWidth}" />
            `
          }
        }
      }
    }

    // left
    if (myNeighborsEquals[1][0]) {
      rect.x-=sizeMaskBorder;
      rect.width+=sizeMaskBorder;
    } else {
      // big tile level
      if (comparable ) {
        deepx = currentTile.x * patchNbTiles ;
        deepy = currentTile.y * patchNbTiles ;
        for (let i =0 ; i < patchNbTiles ; i++){
          const tile1 = currentTile;
          const tile2 = drawnTile(deepx-1, deepy+i, deeplevel, zinit);
          if (tile1 && tile2 && compareTiles (tile1, tile2)) {
            rectJoin += `
            <rect x="0" y="${offsetx+i*patchWidth}" width="${patchHeight}" height="${patchWidth}" fill="${fillRect}" />
            
            `
          }
        }
      }
    }

    // top
    if (myNeighborsEquals[0][1]) {
      rect.y-=sizeMaskBorder;
      rect.height+=sizeMaskBorder;
    } else {
      // big tile level
      if (comparable  ) {
        deepx = currentTile.x * patchNbTiles ;
        deepy = currentTile.y * patchNbTiles ;
        for (let i =0 ; i < patchNbTiles ; i++){
          const tile1 = drawnTile(deepx+i, deepy-1, deeplevel, zinit);
          const tile2 = currentTile;
          if (tile1 && tile2 && compareTiles (tile1, tile2)) {
            rectJoin += `
            <rect x="${offsetx+patchWidth*i}" y="0" width="${patchWidth}" height="${patchHeight}" fill="${fillRect}" />
            `
          }
        }
      }

    }

    // bottom
    if (myNeighborsEquals[2][1]) {
      rect.height+=16;
      stroke += `
      <line stroke-dasharray="4,4" x1="10" y1="255" x2="245" y2="255" />
      `
    } else {
      // big tile level
      if (comparable ) {
        deepx = currentTile.x * patchNbTiles ;
        deepy = (currentTile.y+1) * patchNbTiles ;
        for (let i =0 ; i < patchNbTiles ; i++){
          const tile1 = currentTile;
          const tile2 = drawnTile(deepx+i, deepy, deeplevel, zinit);
          if (tile1 && tile2 && compareTiles (tile1, tile2)) {
            rectJoin += `
            <rect x="${offsetx+patchWidth*i}" y="${256-15}" width="${patchWidth}" height="${patchHeight}" fill="${fillRect}" />
            <line stroke-dasharray="2,2" x1="${offsetx+i*patchWidth}" y1="255" x2="${offsetx+(i+1)*patchWidth}" y2="255" />
            `
          }
        }
      }
    }

    var {myNeighbors, myNeighborsEquals, nbEqualsBtwThem} = genMatrix (currentTile,zinit,true) ;
    join = genJoin(myNeighborsEquals, nbEqualsBtwThem, fillRect) ;


  }

  function customBloc (text, charTrunc, anchor, starty, startx, lineHeight, fontSize, textcolor) {
    let arrDesign = splitTextMultipleLines(text,charTrunc);
    let bloc = "";
  
    for (var i=0; i < arrDesign.length; i++ ){
      let result = `<text text-anchor="${anchor}" x="${startx}" y="${starty+lineHeight*(i)}" font-size="${fontSize}" fill="${textcolor}">
      ${cdata(arrDesign[i])}
      </text>`;
      bloc += result;
    }
    return bloc;
  }

  let labels: string;
  if (currentTile.z <= 5 && currentTile.legacy) {
    // zoomed out, a legacy block: its holder first, then the IANA designation
    // (when it differs) and the registry keeping its record
    const holderLines = wrapLines(currentTile.legacy, 16, 3);
    const holderFirst = Math.round(122 - (holderLines.length - 1) * 27 / 2);
    let y = holderFirst + (holderLines.length - 1) * 27 + 27;
    labels = textLines(holderLines, holderFirst, 27, 25, textcolor);
    if (designation !== currentTile.legacy) {
      const desLines = wrapLines(designation, 28, 2);
      labels += textLines(desLines, y, 15, 13, textcolor);
      y += (desLines.length - 1) * 15 + 20;
    }
    labels += textLines(["Legacy · " + whois], y, 14, 12, textcolor, null, 0.75);
  } else if (currentTile.z <= 5) {
    // zoomed out: the registry is the main information, then the IANA designation
    labels = `<text text-anchor="middle" x="128" y="128" font-size="28" fill="${textcolor}" >
    ${whois}
  </text>` + customBloc(designation, 25, "middle", 156, 128, 15, 13, textcolor)
      + (asn && asn.length ? customBloc(asn, 35, "middle", 190, 128, 15, 10, textcolor) : "");
  } else {
    // zoomed in: the organisation first, then the country (with its flag), then the registry
    const hasAsn = asn && asn.length && asn !== "-";
    const flag = currentTile.countryCode;
    // IP2Location uses "-" for addresses without a known country
    const country = designation === "-" ? "" : (designation || "");
    if (hasAsn) {
      const asnLines = wrapLines(asn, 17, 3);
      const asnFirst = Math.round(113 - (asnLines.length - 1) * 27 / 2);
      const countryFirst = asnFirst + (asnLines.length - 1) * 27 + 32;
      const countryLines = country ? wrapLines(country, 24, 2) : [];
      const registryY = countryFirst + (countryLines.length - 1) * 18 + 24;
      labels = textLines(asnLines, asnFirst, 27, 24, textcolor)
        + textLines(countryLines, countryFirst, 18, 15, textcolor, flag)
        + (whois ? textLines([whois], registryY, 14, 12, textcolor, null, 0.75) : "");
    } else if (!country) {
      // nothing known but the registry: it becomes the main information
      labels = whois ? textLines([whois], 136, 25, 22, textcolor) : "";
    } else {
      const countryLines = wrapLines(country, 18, 3);
      const countryFirst = Math.round(122 - (countryLines.length - 1) * 25 / 2);
      const registryY = countryFirst + (countryLines.length - 1) * 25 + 28;
      labels = textLines(countryLines, countryFirst, 25, 22, textcolor, flag)
        + (whois ? textLines([whois], registryY, 15, 13, textcolor, null, 0.75) : "");
    }
  }

  // a single-address tile: the last address is the first one, show it once
  const lastIP = currentTile.ip === currentTile.ipEnd ? "" : `<text text-anchor="end" x="240" y="240" font-size="19" fill="${textcolor}">
    ${currentTile.ipEnd}
  </text>`;

  currentTile.svg = `

  ${join}

  <rect x="${rect.x}" y="${rect.y}" width="${rect.width}" height="${rect.height}" 
          rx="15" ry="15" fill="${fillRect}" />
  <text text-anchor="left" x="12" y="30" font-size="19" fill="${textcolor}">
    ${currentTile.ip}
  </text>
  ${labels}
  <!--text text-anchor="end" x="240" y="240" font-size="16" fill="${textcolor}">
    ${date}
  </text-->
  ${lastIP}
  ${rectJoin}
  ${stroke}
  
`;
  return currentTile;
}

function tileConstruct ( coord) {
  
  let tile ;
  usedFlags = new Set();
  usedStripes = new Set();

  if (isTileInfoMoreThanOne(coord)) {
    tile = tileConstructSubSVG ( coord, 2, coord.z);
  } else {
    tile = tileConstructSVG ( coord, 3, coord.z);
  }
  tile.defs = flagDefs() + stripeDefs();

  return tile;
}

function tileConstructSubSVG (coord, rec, zinit) {
  const nx = coord.x * 2;
  const ny = coord.y * 2;
  const nz = coord.z + 1;

  let topLeft    ;
  let topRight   ;
  let bottomRight;
  let bottomLeft ;
  
  const coordTopLeft = {x: nx,     y: ny,     z: nz} ;

  if (rec > 0 && isTileInfoMoreThanOne(coordTopLeft)) {
    topLeft     = tileConstructSubSVG ( coordTopLeft, rec-1, zinit);
  } else {
    topLeft     = tileConstructSVG (coordTopLeft, rec, zinit);
  }

  const coordTopRight = {x: nx + 1, y: ny,     z: nz} ;

  if (rec > 0 && isTileInfoMoreThanOne(coordTopRight)) {
    topRight     = tileConstructSubSVG ( coordTopRight, rec-1, zinit);
  } else {
    topRight     = tileConstructSVG ( coordTopRight, rec, zinit);
  }

  const coordBottomRight = {x: nx + 1, y: ny + 1, z: nz} ;

  if (rec > 0 && isTileInfoMoreThanOne(coordBottomRight)) {
    bottomRight     = tileConstructSubSVG ( coordBottomRight, rec-1, zinit);
  } else {
    bottomRight     = tileConstructSVG ( coordBottomRight, rec, zinit);
  }

  const coordBottomLeft = {x: nx,     y: ny + 1, z: nz} ;

  if (rec > 0 && isTileInfoMoreThanOne(coordBottomLeft)) {
    bottomLeft     = tileConstructSubSVG ( coordBottomLeft, rec-1, zinit);
  } else {
    bottomLeft     = tileConstructSVG ( coordBottomLeft, rec, zinit);
  }

  const currentTile = getXYTile(coord);
  const whois       = currentTile.whois;
  const designation = currentTile.desc;
  //const date        = currentTile.date;

  const fillRect = tileFill(getColorFromWhois({whois,designation}), currentTile.legacy);
  var {myNeighbors, myNeighborsEquals, nbEqualsBtwThem} = genMatrix (currentTile,zinit,true) ;
myNeighborsEquals = [
    [false,false,false],
    [false,false,false],
    [false,false,false]
];
  const join = genJoin(myNeighborsEquals, nbEqualsBtwThem, fillRect) ;

  const initSize = 256;
  const offset = 0 ;
  const sizeblock = initSize-offset;

  currentTile.svg = `
  ${join}
  <svg width="${sizeblock}px" height="${sizeblock}px" viewBox="-${offset} -${offset} 512 512" preserveAspectRatio="none">
    <svg width="256px" height="256px" viewBox="0 0 256 256" preserveAspectRatio="none">
      ${topLeft.svg}
    </svg>
  </svg>
  <svg width="${sizeblock}px" height="${sizeblock}px" viewBox="-${initSize+offset} -${offset} 512 512" preserveAspectRatio="none">
    <svg width="256px" height="256px" viewBox="0 0 256 256" preserveAspectRatio="none">
      ${topRight.svg}
    </svg>
  </svg>
  <svg width="${sizeblock}px" height="${sizeblock}px" viewBox="-${initSize+offset} -${initSize+offset} 512 512" preserveAspectRatio="none">
    <svg width="256px" height="256px" viewBox="0 0 256 256" preserveAspectRatio="none">
      ${bottomRight.svg}
    </svg>
  </svg>
  <svg width="${sizeblock}px" height="${sizeblock}px" viewBox="-${offset} -${initSize+offset} 512 512" preserveAspectRatio="none">
    <svg width="256px" height="256px" viewBox="0 0 256 256" preserveAspectRatio="none">
      ${bottomLeft.svg}
    </svg>
  </svg>
`
  return currentTile;
}

export { tileConstruct }
