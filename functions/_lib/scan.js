// FeedGuard scan engine.
// Given a feed URL, a delimited feed URL or a Shopify store domain, sample up to 10 products,
// read each product's live page, and report the three things Google Merchant Center
// disapproves most often: price mismatch, stock mismatch and a dead landing page.

import { parseFeedBody, parseJsonFeed, productToItem } from "./feed.js";
import { extractPageFacts } from "./page.js";

export const MAX_PRODUCTS = 10;
const FETCH_TIMEOUT_MS = 9000;
const CONCURRENCY = 4;
const UA = "FeedGuardBot/1.0 (+https://feedguard.pages.dev)";

export class ScanError extends Error {
  constructor(code, message, hint) {
    super(message);
    this.code = code;
    this.hint = hint || null;
  }
}

function normalizeInput(raw) {
  const text = String(raw || "").trim();
  if (!text) throw new ScanError("empty_input", "Enter a store domain or a feed URL.");
  if (text.length > 500) throw new ScanError("input_too_long", "That input is too long to be a store or feed URL.");
  const withScheme = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  let url;
  try {
    url = new URL(withScheme);
  } catch {
    throw new ScanError("invalid_url", "That does not look like a web address.", "Example: allbirds.com or https://example.com/feed.xml");
  }
  if (!/^https?:$/.test(url.protocol)) throw new ScanError("invalid_url", "Only http and https addresses are supported.");
  if (/^(localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|169\.254\.|\[::1\])/i.test(url.hostname)) {
    throw new ScanError("private_host", "Private or local addresses cannot be scanned.");
  }
  return url;
}

/** A feed usually lives on an export domain; the merchant is the host its products point to. */
function merchantHost(items, fallback) {
  const counts = new Map();
  for (const item of items) {
    if (!item.link) continue;
    try {
      const h = new URL(item.link).hostname.replace(/^www\./, "");
      counts.set(h, (counts.get(h) || 0) + 1);
    } catch {
      /* ignore a malformed link */
    }
  }
  let best = null;
  for (const [h, n] of counts) if (!best || n > best[1]) best = [h, n];
  return best ? best[0] : fallback;
}

async function timedFetch(fetchImpl, url, accept = "*/*") {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetchImpl(url, {
      redirect: "follow",
      signal: controller.signal,
      headers: {
        "user-agent": UA,
        accept,
        "accept-language": "en-US,en;q=0.9",
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

function looksLikeFeedUrl(url) {
  return /\.(xml|csv|tsv|json)$/i.test(url.pathname) || /(feed|merchant)/i.test(url.pathname);
}

/** Work out what the merchant handed us and load the product list. */
export async function resolveSource(input, fetchImpl = fetch) {
  const url = normalizeInput(input);
  const host = url.hostname.replace(/^www\./, "");

  // A direct feed URL.
  if (looksLikeFeedUrl(url) && !/\/products\.json$/i.test(url.pathname)) {
    const res = await timedFetch(fetchImpl, url.toString(), "application/xml,text/csv,text/plain,*/*");
    if (!res.ok) {
      throw new ScanError("feed_unreachable", `The feed returned HTTP ${res.status}.`, "Check that the feed URL is public and not behind a login.");
    }
    const body = await safeText(res);
    const parsed = parseFeedBody(body, res.headers.get("content-type") || "");
    if (!parsed.items.length) {
      throw new ScanError("feed_empty", "The feed loaded but no products could be read from it.", "Supported: Google Shopping XML, CSV/TSV with a link and price column.");
    }
    return { kind: parsed.type, feedUrl: url.toString(), store: merchantHost(parsed.items, host), items: parsed.items, total: parsed.items.length };
  }

  // A Shopify store domain (or a pasted /products.json).
  const jsonUrl = /\/products\.json$/i.test(url.pathname)
    ? url.toString()
    : `${url.origin}/products.json?limit=250`;
  const res = await timedFetch(fetchImpl, jsonUrl, "application/json");
  if (res.ok) {
    const body = await safeText(res);
    const parsed = parseJsonFeed(body);
    if (parsed.items.length) {
      return {
        kind: "shopify",
        feedUrl: jsonUrl,
        store: host,
        items: parsed.items.map((item) => ({ ...item, link: item.link || `${url.origin}/products/${item.handle}` })),
        total: parsed.items.length,
      };
    }
  }

  if (res.status === 401 || res.status === 403) {
    throw new ScanError("store_blocked", "The store refused the request (HTTP " + res.status + ").", "Try the store's public product feed URL (XML or CSV) instead.");
  }
  throw new ScanError(
    "not_a_store",
    "No product feed was found at this address.",
    "Paste a Shopify store domain (we read /products.json) or a public Google Shopping / CSV feed URL."
  );
}

async function safeText(res) {
  try {
    return await res.text();
  } catch {
    return "";
  }
}

function sampleEvenly(items, max) {
  const usable = items.filter((i) => i.link && i.title);
  const pool = usable.length ? usable : items;
  if (pool.length <= max) return pool;
  const step = pool.length / max;
  const out = [];
  for (let i = 0; i < max; i++) out.push(pool[Math.floor(i * step)]);
  return out;
}

const money = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null);

function priceVerdict(feedItem, facts) {
  if (feedItem.price == null) return null;
  if (facts.price == null) return null;
  const feed = money(feedItem.price);
  const live = money(facts.price);
  const diff = money(live - feed);
  if (Math.abs(diff) < 0.011) return { code: "price_ok", diff: 0 };
  const rel = Math.abs(diff) / (feed || 1);
  return {
    code: "price_mismatch",
    diff,
    rel,
    severity: rel >= 0.05 ? "high" : rel >= 0.005 ? "medium" : "low",
  };
}

function judgeProduct(feedItem, pageFacts, pageStatus) {
  const issues = [];
  if (pageStatus === 404 || pageStatus === 410) {
    issues.push({ code: "dead_link", severity: "high", label: "Landing page is gone", detail: `HTTP ${pageStatus}` });
    return { status: "broken", issues };
  }
  if (pageStatus >= 400) {
    issues.push({ code: "page_error", severity: "high", label: "Page returned an error", detail: `HTTP ${pageStatus}` });
    return { status: "broken", issues };
  }
  if (!pageFacts) {
    issues.push({ code: "unreadable", severity: "low", label: "Page could not be read", detail: "timeout or network error" });
    return { status: "unverified", issues };
  }

  const price = priceVerdict(feedItem, pageFacts);
  if (price && price.code === "price_mismatch") {
    const pct = (price.rel * 100).toFixed(price.rel < 0.01 ? 1 : 0);
    issues.push({
      code: "price_mismatch",
      severity: price.severity,
      label: "Price mismatch",
      detail: `feed ${fmtMoney(feedItem.price, feedItem.currency)} vs page ${fmtMoney(pageFacts.price, pageFacts.currency)} (${price.diff > 0 ? "+" : "\u2212"}${Math.abs(price.diff).toFixed(2)}, ${pct}%)`,
    });
  }

  if (feedItem.currency && pageFacts.currency && feedItem.currency !== pageFacts.currency) {
    issues.push({
      code: "currency_mismatch",
      severity: "high",
      label: "Currency mismatch",
      detail: `feed ${feedItem.currency} vs page ${pageFacts.currency}`,
    });
  }

  if (feedItem.stock && pageFacts.availability && feedItem.stock !== pageFacts.availability) {
    const advertisingSoldOut = feedItem.stock === "in_stock" && pageFacts.availability === "out_of_stock";
    issues.push({
      code: "stock_mismatch",
      severity: advertisingSoldOut ? "high" : "medium",
      label: advertisingSoldOut ? "Advertising an out-of-stock item" : "Stock mismatch",
      detail: `feed ${prettyStock(feedItem.stock)} vs page ${prettyStock(pageFacts.availability)}`,
    });
  }

  const blocking = issues.filter((i) => i.severity === "high" || i.severity === "medium");
  if (blocking.length) return { status: "mismatch", issues };
  const verified = price != null || pageFacts.availability;
  return { status: verified ? "ok" : "unverified", issues };
}

const prettyStock = (s) => ({ in_stock: "in stock", out_of_stock: "out of stock", preorder: "pre-order", backorder: "back-order" }[s] || s);
export const fmtMoney = (n, currency) => `${currency ? currency + " " : ""}${Number(n).toFixed(2)}`;
const truncate = (s, n) => (String(s || "").length > n ? String(s).slice(0, n - 1) + "…" : String(s || ""));

async function mapLimit(list, limit, fn) {
  const out = new Array(list.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (cursor < list.length) {
      const index = cursor++;
      out[index] = await fn(list[index], index);
    }
  });
  await Promise.all(workers);
  return out;
}

export async function scan(input, { fetchImpl = fetch, maxProducts = MAX_PRODUCTS } = {}) {
  const source = await resolveSource(input, fetchImpl);
  const sample = sampleEvenly(source.items, maxProducts);

  const rows = await mapLimit(sample, CONCURRENCY, async (item) => {
    const row = {
      id: item.id || "",
      title: truncate(item.title, 120),
      url: item.link,
      feedPrice: item.price,
      feedCurrency: item.currency || null,
      pagePrice: null,
      pageCurrency: null,
      status: "unverified",
      issues: [],
      httpStatus: null,
    };
    let res;
    try {
      res = await timedFetch(fetchImpl, item.link, "text/html,application/xhtml+xml");
    } catch (err) {
      row.issues.push({ code: "unreadable", severity: "low", label: "Page could not be read", detail: err.name === "AbortError" ? "timed out" : "network error" });
      return row;
    }
    row.httpStatus = res.status;
    if (!res.ok) {
      const judged = judgeProduct(item, null, res.status);
      row.status = judged.status;
      row.issues = judged.issues;
      return row;
    }
    const html = await safeText(res);
    const facts = extractPageFacts(html);
    row.pagePrice = facts.price;
    row.pageCurrency = facts.currency || null;
    row.priceSource = facts.source;
    const judged = judgeProduct(item, facts, res.status);
    row.status = judged.status;
    row.issues = judged.issues;
    return row;
  });

  const counts = { checked: rows.length, ok: 0, mismatch: 0, broken: 0, unverified: 0, high: 0, medium: 0, low: 0 };
  for (const row of rows) {
    counts[row.status] = (counts[row.status] || 0) + 1;
    for (const issue of row.issues) counts[issue.severity] = (counts[issue.severity] || 0) + 1;
  }
  const clean = counts.ok;
  const score = rows.length ? Math.round((clean / rows.length) * 100) : 0;

  return {
    ok: true,
    scannedAt: new Date().toISOString(),
    source: {
      kind: source.kind,
      store: source.store,
      feedUrl: source.feedUrl,
      totalProducts: source.total,
      sampled: rows.length,
    },
    score,
    counts,
    rows,
    limits: { maxProducts, liveChecks: rows.length },
  };
}

export { normalizeInput };
