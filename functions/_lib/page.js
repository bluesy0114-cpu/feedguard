// Reads the facts a product landing page publishes about itself, in the order Google reads them:
// JSON-LD Product markup first, then the Open Graph / microdata price a theme prints.
// Pure string work; the caller fetches the HTML.

import { stockOf } from "./feed.js";

const TYPE_PRODUCT = /(^|[\s,])(product|productgroup|individualproduct)$/i;

function collectJsonLd(html) {
  const blocks = [];
  const re = /<script[^>]+type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) blocks.push(m[1]);
  const nodes = [];
  for (const raw of blocks) {
    const text = raw.trim().replace(/^\/\*[\s\S]*?\*\//, "");
    if (!text) continue;
    const candidates = [text];
    // Some themes concatenate several JSON objects inside one script tag.
    if (text.startsWith("{") && text.includes("}\n{")) candidates.push(...splitTopLevel(text));
    for (const c of candidates) {
      try {
        nodes.push(JSON.parse(c));
      } catch {
        const repaired = c.replace(/[\u0000-\u001f]+/g, " ").replace(/,\s*([}\]])/g, "$1");
        try { nodes.push(JSON.parse(repaired)); } catch { /* ignore broken markup */ }
      }
    }
  }
  return nodes;
}

function splitTopLevel(text) {
  const out = [];
  let depth = 0, start = 0, inStr = false, esc = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) { out.push(text.slice(start, i + 1)); start = i + 1; }
    }
  }
  return out;
}

function walk(node, visit, depth = 0) {
  if (!node || depth > 8) return;
  if (Array.isArray(node)) { for (const n of node) walk(n, visit, depth + 1); return; }
  if (typeof node !== "object") return;
  visit(node);
  for (const key of ["@graph", "mainEntity", "itemListElement", "hasVariant", "isVariantOf"]) {
    if (node[key]) walk(node[key], visit, depth + 1);
  }
}

function isProductNode(node) {
  const t = node["@type"];
  const types = Array.isArray(t) ? t : [t];
  return types.some((x) => typeof x === "string" && TYPE_PRODUCT.test(x.trim()));
}

function offersOf(node) {
  const raw = node.offers ?? node.offer;
  if (!raw) return [];
  const list = Array.isArray(raw) ? raw : [raw];
  const out = [];
  for (const o of list) {
    if (!o || typeof o !== "object") continue;
    if (Array.isArray(o.offers)) { out.push(...o.offers.filter(Boolean)); continue; }
    out.push(o);
  }
  return out;
}

function priceFromOffer(offer) {
  const spec = offer.priceSpecification ?? (Array.isArray(offer.priceSpecification) ? offer.priceSpecification[0] : null);
  let amount = offer.price ?? offer.lowPrice ?? (spec && (spec.price ?? spec.minPrice));
  if (typeof amount === "string") amount = Number(amount.replace(/[^\d.]/g, ""));
  if (!Number.isFinite(amount)) amount = null;
  const currency = offer.priceCurrency || (spec && spec.priceCurrency) || null;
  const availability = offer.availability || (spec && spec.availability) || null;
  return { amount, currency, availability };
}

function metaContent(html, patterns) {
  for (const pattern of patterns) {
    const re = new RegExp(`<meta[^>]+(?:property|name|itemprop)\\s*=\\s*["']${pattern}["'][^>]*content\\s*=\\s*["']([^"']*)["']`, "i");
    const m = html.match(re);
    if (m && m[1]) return m[1].trim();
    const re2 = new RegExp(`<meta[^>]+content\\s*=\\s*["']([^"']*)["'][^>]*(?:property|name|itemprop)\\s*=\\s*["']${pattern}["']`, "i");
    const m2 = html.match(re2);
    if (m2 && m2[1]) return m2[1].trim();
  }
  return null;
}

function titleOf(html) {
  const h1 = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  const og = metaContent(html, ["og:title"]);
  const t = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const clean = (s) => String(s || "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
  return { h1: h1 ? clean(h1[1]) : null, og: og ? clean(og) : null, title: t ? clean(t[1]) : null };
}

export function extractPageFacts(html) {
  const facts = {
    price: null,
    currency: null,
    availability: null,
    source: null,
    title: null,
    jsonLd: false,
  };

  const nodes = collectJsonLd(html);
  const products = [];
  for (const root of nodes) walk(root, (n) => { if (isProductNode(n)) products.push(n); });

  if (products.length) {
    for (const p of products) {
      for (const offer of offersOf(p)) {
        const price = priceFromOffer(offer);
        if (price.amount == null) continue;
        if (facts.price == null || price.amount < facts.price) {
          facts.price = price.amount;
          facts.currency = price.currency || facts.currency;
          facts.availability = stockOf(price.availability) || facts.availability;
          if (!facts.title && typeof p.name === "string") facts.title = p.name;
        }
        if (!facts.availability && price.availability) facts.availability = stockOf(price.availability);
        facts.jsonLd = true;
        if (!facts.source) facts.source = "json-ld";
      }
      if (typeof p.name === "string" && !facts.title) facts.title = p.name;
    }
  }

  if (facts.price == null) {
    const raw = metaContent(html, ["og:price:amount", "product:price:amount", "product:sale_price:amount", "twitter:data1"]);
    if (raw) {
      const n = Number(String(raw).replace(/[^\d.]/g, ""));
      if (Number.isFinite(n) && n > 0) { facts.price = n; facts.source = "open-graph"; }
    }
  }
  if (facts.price == null) {
    const raw = metaContent(html, ["price"]);
    if (raw) {
      const n = Number(String(raw).replace(/[^\d.]/g, ""));
      if (Number.isFinite(n) && n > 0) { facts.price = n; facts.source = "microdata"; }
    }
  }
  if (facts.price == null) {
    const m = html.match(/"price"\s*:\s*"?([0-9]+(?:\.[0-9]+)?)"?/);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > 0) { facts.price = n; facts.source = "inline-json"; }
    }
  }

  if (!facts.currency) {
    const cur = metaContent(html, ["og:price:currency", "product:price:currency", "priceCurrency"]);
    if (cur) facts.currency = cur.toUpperCase().slice(0, 3);
  }
  if (!facts.availability) {
    const av = metaContent(html, ["og:availability", "product:availability", "availability"]);
    if (av) facts.availability = stockOf(av);
  }

  const titles = titleOf(html);
  facts.pageTitle = titles.h1 || titles.og || titles.title;
  facts.h1 = titles.h1;

  return facts;
}
