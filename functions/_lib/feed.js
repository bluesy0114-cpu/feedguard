// Feed parsing shared by the API function and the local CLI.
// Three shapes are supported: Google Shopping / RSS XML, delimited text (CSV/TSV),
// and Shopify's /products.json. Nothing here touches the network.

const STOCK = ["in_stock", "out_of_stock", "preorder", "backorder"];

/** Minimal RFC 4180 reader: quoted fields, escaped quotes, CRLF, BOM. */
export function parseCsv(text, delimiter = ",") {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  const src = String(text).replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
      continue;
    }
    if (c === '"') { quoted = true; continue; }
    if (c === delimiter) { row.push(field); field = ""; continue; }
    if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((f) => f !== "")) rows.push(row);
      row = [];
      continue;
    }
    field += c;
  }
  row.push(field);
  if (row.some((f) => f !== "")) rows.push(row);
  if (!rows.length) return { header: [], rows: [] };
  const header = rows[0].map((h) => h.trim());
  return { header, rows: rows.slice(1) };
}

/** Google Merchant Center and Shopify both spell availability in their own words. */
export function stockOf(raw) {
  if (raw == null) return null;
  const key = String(raw).trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  if (!key) return null;
  if (/^(in stock|instock|available|yes|y|true|1|inventory available)$/.test(key)) return "in_stock";
  if (/^(out of stock|outofstock|out ofstock|unavailable|no|n|false|0|sold out|soldout|discontinued)$/.test(key)) return "out_of_stock";
  if (/^(pre ?order|preorder)$/.test(key)) return "preorder";
  if (/^(back ?order|backorder)$/.test(key)) return "backorder";
  // schema.org URL forms
  if (/in ?stock$/.test(idSafe(key))) return "in_stock";
  if (/(outofstock|soldout|discontinued)$/.test(idSafe(key))) return "out_of_stock";
  if (/preorder$/.test(idSafe(key))) return "preorder";
  if (/backorder$/.test(idSafe(key))) return "backorder";
  return null;
}

/** Shopify's products.json `available` is a boolean; normalize the same way as feeds. */
export function stockFromBool(available) {
  if (available === true) return "in_stock";
  if (available === false) return "out_of_stock";
  return null;
}

const idSafe = (s) => s.replace(/[^a-z]/g, "");

/** "19.99 USD" -> {amount: 19.99, currency: "USD"}. Bare numbers keep the caller's currency. */
export function parsePrice(raw, fallbackCurrency = null) {
  if (raw == null) return { amount: null, currency: fallbackCurrency };
  const s = String(raw).trim();
  if (!s) return { amount: null, currency: fallbackCurrency };
  const num = s.replace(/\s/g, "").match(/-?\d+(?:[.,]\d+)*/);
  if (!num) return { amount: null, currency: fallbackCurrency };
  const amount = Number(num[0].replace(/,(?=\d{3}\b)/g, "").replace(/,/g, "."));
  const cur = s.match(/\b([A-Z]{3})\b/);
  return { amount: Number.isFinite(amount) ? amount : null, currency: cur ? cur[1] : fallbackCurrency };
}

function unwrapCdata(value) {
  if (value == null) return "";
  const m = String(value).match(/<!\[CDATA\[([\s\S]*?)\]\]>/);
  return (m ? m[1] : value).trim();
}

function decodeEntities(s) {
  return String(s)
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'").replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}

function xmlField(block, names) {
  for (const name of names) {
    const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i");
    const m = block.match(re);
    if (m) {
      const v = unwrapCdata(m[1]);
      if (v) return v;
    }
  }
  return "";
}

function xmlAttrLink(block) {
  const m = block.match(/<link\b[^>]*href=["']([^"']+)["']/i);
  return m ? m[1] : "";
}

/** RSS 2.0 / Atom / Google Shopping feed -> product items. */
export function parseXmlFeed(text) {
  const src = String(text);
  const blocks = src.match(/<(item|entry)\b[\s\S]*?<\/\1>/gi) || [];
  const items = [];
  for (const block of blocks) {
    const priceRaw = xmlField(block, ["g:price", "price", "g:sale_price", "sale_price"]);
    const price = parsePrice(priceRaw);
    const link = decodeEntities(xmlField(block, ["link", "g:link"]) || xmlAttrLink(block));
    const item = {
      id: decodeEntities(xmlField(block, ["g:id", "id", "g:mpn", "sku"])),
      title: decodeEntities(xmlField(block, ["title", "g:title"])),
      link,
      price: price.amount,
      currency: price.currency || xmlField(block, ["g:price_currency"]) || null,
      stock: stockOf(xmlField(block, ["g:availability", "availability", "g:stock_status"])),
      image: decodeEntities(xmlField(block, ["g:image_link", "image_link"])),
      gtin: xmlField(block, ["g:gtin", "g:ean", "g:upc"]),
    };
    if (item.link || item.title) items.push(item);
  }
  const rootTitle = (src.match(/<title>([\s\S]*?)<\/title>/i) || [])[1];
  return { type: "xml", items, feedTitle: rootTitle ? decodeEntities(unwrapCdata(rootTitle)) : null };
}

const CSV_KEYS = {
  id: ["id", "g:id", "sku", "product_id", "retailer_id"],
  title: ["title", "g:title", "name", "product_name", "product title"],
  link: ["link", "g:link", "url", "product_url", "final_url", "product url", "landing_page"],
  price: ["price", "g:price", "sale_price", "regular_price", "current_price"],
  currency: ["currency", "price_currency", "g:price_currency"],
  stock: ["availability", "g:availability", "stock", "stock_status", "in_stock", "inventory_quantity"],
  image: ["image_link", "g:image_link", "image", "image_url"],
  gtin: ["gtin", "g:gtin", "ean", "upc", "barcode"],
};

function pickColumn(header, names) {
  const norm = (s) => String(s).toLowerCase().trim().replace(/[_\-]+/g, " ").replace(/\s+/g, " ");
  const lower = header.map(norm);
  for (const name of names) {
    const wanted = norm(name);
    const i = lower.indexOf(wanted);
    if (i !== -1) return header[i];
  }
  // tolerate "Price (USD)" or "Product Name" style headers
  for (const name of names) {
    const wanted = norm(name);
    const i = lower.findIndex((h) => h.startsWith(wanted + " ") || h.startsWith(wanted + "("));
    if (i !== -1) return header[i];
  }
  return null;
}

export function parseDelimitedFeed(text, delimiter) {
  const { header, rows } = parseCsv(text, delimiter);
  if (!header.length) return { type: "csv", items: [], feedTitle: null };
  const col = {};
  for (const [key, names] of Object.entries(CSV_KEYS)) col[key] = pickColumn(header, names);
  const items = [];
  for (const row of rows) {
    const get = (key) => {
      const name = col[key];
      if (!name) return "";
      return String(row[header.indexOf(name)] ?? "").trim();
    };
    const price = parsePrice(get("price"), get("currency") || null);
    const item = {
      id: get("id"),
      title: get("title"),
      link: get("link"),
      price: price.amount,
      currency: price.currency,
      stock: stockOf(get("stock")),
      image: get("image"),
      gtin: get("gtin"),
    };
    if (item.link || item.title) items.push(item);
  }
  return { type: delimiter === "\t" ? "tsv" : "csv", items, feedTitle: null, columns: col };
}

function sniffDelimiter(text) {
  const head = String(text).split("\n").slice(0, 3).join("\n");
  const tabs = (head.match(/\t/g) || []).length;
  const commas = (head.match(/,/g) || []).length;
  const semis = (head.match(/;/g) || []).length;
  if (tabs > commas && tabs > semis) return "\t";
  if (semis > commas) return ";";
  return ",";
}

/** Anything that is not JSON/XML is treated as delimited text. */
export function parseFeedBody(text, contentType = "") {
  const src = String(text).replace(/^\uFEFF/, "");
  const head = src.trimStart().slice(0, 400).toLowerCase();
  if (head.startsWith("{") || head.startsWith("[")) return parseJsonFeed(src);
  if (head.startsWith("<")) return parseXmlFeed(src);
  if (contentType.includes("tab") || /\.tsv(\?|$)/i.test(contentType)) return parseDelimitedFeed(src, "\t");
  return parseDelimitedFeed(src, sniffDelimiter(src));
}

/** Shopify products.json (also handles a bare array of products). */
export function parseJsonFeed(text) {
  let data;
  try {
    data = JSON.parse(String(text));
  } catch {
    return { type: "json", items: [], feedTitle: null, error: "invalid_json" };
  }
  const list = Array.isArray(data) ? data : Array.isArray(data.products) ? data.products : [];
  const items = list.map(productToItem).filter(Boolean);
  return { type: "shopify_json", items, feedTitle: null };
}

export function productToItem(p) {
  if (!p || typeof p !== "object") return null;
  const variants = Array.isArray(p.variants) ? p.variants : [];
  const prices = variants.map((v) => Number(v.price)).filter((n) => Number.isFinite(n) && n > 0);
  const amount = prices.length ? Math.min(...prices) : Number.isFinite(Number(p.price)) ? Number(p.price) : null;
  const available = variants.some((v) => v.available === true)
    ? true
    : variants.length && variants.every((v) => v.available === false)
      ? false
      : typeof p.available === "boolean"
        ? p.available
        : null;
  return {
    id: p.id != null ? String(p.id) : "",
    title: p.title || "",
    handle: p.handle || "",
    link: "",
    price: amount,
    currency: null,
    compareAt: prices.length ? Math.max(...variants.map((v) => Number(v.price) || 0)) : null,
    stock: stockFromBool(available),
    variants: variants.length,
    image: p.images?.[0]?.src || "",
    gtin: variants.find((v) => v.barcode)?.barcode || "",
  };
}

export const FEED_STOCK = STOCK;
