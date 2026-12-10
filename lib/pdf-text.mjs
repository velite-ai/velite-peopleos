// A small PDF text reader for the simple, text-based PDFs that accounting software prints (no scans, no encryption).
// It returns each text run with its position on the upright page (x to the right, y downwards), so a layout parser can read columns.
// Plain JavaScript so the app and the tests can share it. It only understands: plain objects (no object streams), Flate or no compression,
// text drawn with Tj / TJ / ' / ", the operators q Q cm BT ET Tf Tm Td TD T* TL, and a Rotate of 0 / 90 / 180 / 270.
import { inflateSync } from "node:zlib";

const latin = buffer => buffer.toString("latin1");

function readObjects(buffer) {
  const text = latin(buffer);
  const objects = new Map();
  const re = /(\d+)\s+(\d+)\s+obj\b/g;
  let match;
  while ((match = re.exec(text))) {
    const start = match.index + match[0].length;
    const end = text.indexOf("endobj", start);
    if (end < 0) break;
    const body = text.slice(start, end);
    const streamAt = body.search(/stream\r?\n/);
    let dict = body, data = null;
    if (streamAt >= 0) {
      dict = body.slice(0, streamAt);
      const from = start + streamAt + body.slice(streamAt).match(/stream\r?\n/)[0].length;
      let to = from + 0;
      const length = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict);
      if (length) to = from + Number(length[1]);
      else { const e = text.indexOf("endstream", from); to = e >= 0 ? e : end; }
      let raw = buffer.subarray(from, to);
      if (/\/FlateDecode/.test(dict)) { try { raw = inflateSync(raw); } catch { raw = Buffer.alloc(0); } }
      data = raw;
    }
    objects.set(Number(match[1]), { dict, data });
    re.lastIndex = end + 6;
  }
  return objects;
}

const refOf = text => { const m = /(\d+)\s+0\s+R/.exec(text); return m ? Number(m[1]) : null; };
const refsOf = text => [...text.matchAll(/(\d+)\s+0\s+R/g)].map(m => Number(m[1]));

function pageList(objects) {
  const root = [...objects.entries()].find(([, o]) => /\/Type\s*\/Catalog/.test(o.dict));
  const pagesRef = root ? refOf(/\/Pages\s+(\d+\s+0\s+R)/.exec(root[1].dict)?.[1] || "") : null;
  const out = [];
  const walk = (id, inherited) => {
    const o = objects.get(id); if (!o) return;
    const rotate = /\/Rotate\s+(-?\d+)/.exec(o.dict); const box = /\/MediaBox\s*\[([^\]]+)\]/.exec(o.dict);
    const inh = { rotate: rotate ? Number(rotate[1]) : inherited.rotate, box: box ? box[1].trim().split(/\s+/).map(Number) : inherited.box };
    if (/\/Type\s*\/Pages/.test(o.dict)) { const kids = /\/Kids\s*\[([^\]]*)\]/.exec(o.dict); for (const kid of refsOf(kids ? kids[1] : "")) walk(kid, inh); }
    else if (/\/Type\s*\/Page\b/.test(o.dict)) { const c = /\/Contents\s*(\[[^\]]*\]|\d+\s+0\s+R)/.exec(o.dict); const fonts = /\/Font\s*(\d+\s+0\s+R|<<[^>]*>>)/.exec(o.dict); out.push({ contents: refsOf(c ? c[1] : ""), fontSource: fonts ? fonts[1] : "", ...inh }); }
  };
  if (pagesRef) walk(pagesRef, { rotate: 0, box: [0, 0, 595, 842] });
  return out;
}

// Splits a content stream into tokens: numbers, names, operators, strings (as {s}), arrays (as {a}).
function tokens(data) {
  const text = latin(data); const out = []; let i = 0;
  const isWs = c => c === " " || c === "\n" || c === "\r" || c === "\t" || c === "\f" || c === "\0";
  const readString = () => {
    let depth = 1, s = ""; i++;
    while (i < text.length && depth) {
      const c = text[i];
      if (c === "\\") { const n = text[i + 1]; if (/[0-7]/.test(n)) { const oct = /^[0-7]{1,3}/.exec(text.slice(i + 1))[0]; s += String.fromCharCode(parseInt(oct, 8)); i += 1 + oct.length; continue; } s += n === "n" ? "\n" : n === "r" ? "\r" : n === "t" ? "\t" : n; i += 2; continue; }
      if (c === "(") depth++; if (c === ")") { depth--; if (!depth) { i++; break; } }
      s += c; i++;
    }
    return { s };
  };
  while (i < text.length) {
    const c = text[i];
    if (isWs(c)) { i++; continue; }
    if (c === "%") { while (i < text.length && text[i] !== "\n") i++; continue; }
    if (c === "(") { out.push(readString()); continue; }
    if (c === "[") {
      i++; const a = [];
      while (i < text.length && text[i] !== "]") {
        if (isWs(text[i])) { i++; continue; }
        if (text[i] === "(") a.push(readString());
        else { const m = /^[-+.\d]+/.exec(text.slice(i, i + 24)); if (m) { a.push(Number(m[0])); i += m[0].length; } else i++; }
      }
      i++; out.push({ a }); continue;
    }
    if (c === "<" && text[i + 1] === "<") { const e = text.indexOf(">>", i); i = e < 0 ? text.length : e + 2; out.push({ dict: true }); continue; }
    const m = /^[^\s()<>\[\]{}/%]+/.exec(text.slice(i, i + 40)) || /^\/[^\s()<>\[\]{}/%]*/.exec(text.slice(i, i + 40));
    if (m) { out.push(m[0]); i += m[0].length; } else i++;
  }
  return out;
}

// What each character code means, from a font's ToUnicode table (single-byte fonts only, which is what these sheets use).
function toUnicodeMap(objects, fontId) {
  const font = objects.get(fontId); const ref = font && /\/ToUnicode\s+(\d+)\s+0\s+R/.exec(font.dict);
  const map = new Map(); if (!ref) return map;
  const cmap = objects.get(Number(ref[1])); if (!cmap || !cmap.data) return map;
  const text = latin(cmap.data);
  const hex = h => String.fromCharCode(...(h.match(/.{1,4}/g) || []).map(part => parseInt(part, 16)));
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) for (const m of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) map.set(parseInt(m[1], 16), hex(m[2]));
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) for (const m of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) { const a = parseInt(m[1], 16), b = parseInt(m[2], 16), base = parseInt(m[3], 16); for (let c = a; c <= b; c++) map.set(c, String.fromCharCode(base + c - a)); }
  return map;
}
function pageFonts(objects, page) {
  const out = new Map(); let body = page.fontSource;
  if (/^\d+\s+0\s+R$/.test(body)) body = objects.get(refOf(body))?.dict || "";
  for (const m of body.matchAll(/\/([A-Za-z0-9_.+-]+)\s+(\d+)\s+0\s+R/g)) out.set(m[1], toUnicodeMap(objects, Number(m[2])));
  return out;
}

/** About how wide a text is in the narrow sans fonts these sheets use (digits 0.456 em, space and full stop 0.228 em, capitals 0.55 em, others 0.46 em). */
export function textWidth(text, size) {
  let em = 0;
  for (const ch of text) em += /\d/.test(ch) ? 0.456 : /[ .,:;'|!]/.test(ch) ? 0.228 : ch === "-" ? 0.273 : /[A-Z]/.test(ch) ? 0.55 : 0.46;
  return em * size;
}

const mul = (a, b) => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];

/**
 * The text runs of every page, in reading order of the upright page: [{ width, height, runs: [{ text, x, y, size, end }] }]
 * x is to the right and y downwards; `end` is the estimated right edge (see textWidth).
 */
export function extractPdfText(input) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buffer.subarray(0, 5).toString("latin1") !== "%PDF-") throw new Error("This is not a PDF file.");
  const objects = readObjects(buffer);
  const pages = pageList(objects);
  if (!pages.length) throw new Error("No pages could be read from this PDF.");
  return pages.map(page => {
    const data = Buffer.concat(page.contents.flatMap(id => [objects.get(id)?.data || Buffer.alloc(0), Buffer.from("\n")]));
    const raw = [];
    let ctm = [1, 0, 0, 1, 0, 0]; const saved = [];
    let tm = [1, 0, 0, 1, 0, 0], tlm = [1, 0, 0, 1, 0, 0], size = 1, leading = 0, font = null;
    const fonts = pageFonts(objects, page);
    const decode = text => { if (!font || !font.size) return text; let out = ""; for (const ch of text) out += font.get(ch.charCodeAt(0)) ?? ch; return out; };
    let operands = [];
    const show = (rawText, shift = 0) => {
      const text = decode(rawText);
      if (!text || !text.replace(/\s/g, "")) return;
      const m = mul(shift ? mul([1, 0, 0, 1, shift, 0], tm) : tm, ctm);
      raw.push({ text, ux: m[4], uy: m[5], dx: m[0], dy: m[1], size: Math.abs(size * Math.hypot(m[0], m[1])) });
    };
    const nums = () => operands.filter(value => typeof value === "number");
    for (const token of tokens(data)) {
      if (typeof token !== "string" || /^[-+.\d]+$/.test(token) || token.startsWith("/")) { operands.push(typeof token === "string" ? (token.startsWith("/") ? token : Number(token)) : token); continue; }
      const n = nums();
      switch (token) {
        case "q": saved.push(ctm.slice()); break;
        case "Q": if (saved.length) ctm = saved.pop(); break;
        case "cm": if (n.length >= 6) ctm = mul(n.slice(-6), ctm); break;
        case "BT": tm = [1, 0, 0, 1, 0, 0]; tlm = tm.slice(); break;
        case "Tf": if (n.length) size = n[n.length - 1]; { const name = operands.find(value => typeof value === "string" && value.startsWith("/")); font = name ? fonts.get(name.slice(1)) || null : null; } break;
        case "TL": if (n.length) leading = n[n.length - 1]; break;
        case "Tm": if (n.length >= 6) { tm = n.slice(-6); tlm = tm.slice(); } break;
        case "Td": case "TD": if (n.length >= 2) { const [tx, ty] = n.slice(-2); if (token === "TD") leading = -ty; tlm = mul([1, 0, 0, 1, tx, ty], tlm); tm = tlm.slice(); } break;
        case "T*": tlm = mul([1, 0, 0, 1, 0, -leading], tlm); tm = tlm.slice(); break;
        case "Tj": { const str = operands.find(value => value && typeof value === "object" && "s" in value); show(str ? str.s : ""); break; }
        case "'": case '"': { tlm = mul([1, 0, 0, 1, 0, -leading], tlm); tm = tlm.slice(); const str = operands.find(value => value && typeof value === "object" && "s" in value); show(str ? str.s : ""); break; }
        case "TJ": {
          // A big gap between the strings of a TJ array (a tab-like jump) starts a new run, so columns are not glued together.
          const arr = operands.find(value => value && typeof value === "object" && "a" in value);
          let shift = 0, text = "";
          for (const part of arr ? arr.a : []) {
            if (typeof part === "object") text += part.s;
            else if (Math.abs(part) >= 500) { show(text, shift); shift += textWidth(decode(text), size) - (part / 1000) * size; text = ""; }
          }
          show(text, shift); break;
        }
        default: break;
      }
      operands = [];
    }
    // Turn the page upright: a Rotate of 90 turns the page clockwise, so what was drawn along the page's y axis now reads left to right.
    const [x0, y0, x1, y1] = page.box; const w = x1 - x0, h = y1 - y0;
    const rotate = ((page.rotate % 360) + 360) % 360;
    const upright = ({ ux, uy }) => rotate === 90 ? { x: uy - y0, y: ux - x0 } : rotate === 180 ? { x: x1 - ux, y: uy - y0 } : rotate === 270 ? { x: y1 - uy, y: x1 - ux } : { x: ux - x0, y: y1 - uy };
    const wide = rotate === 90 || rotate === 270;
    const runs = raw.map(run => {
      const { x, y } = upright(run);
      return { text: run.text, x, y, size: run.size, end: x + textWidth(run.text, run.size) };
    });
    return { width: wide ? h : w, height: wide ? w : h, runs };
  });
}
