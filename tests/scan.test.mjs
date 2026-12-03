import { test } from "node:test";
import assert from "node:assert/strict";
import { parseXmlFeed, parseDelimitedFeed, parseJsonFeed, parseFeedBody, stockOf, parsePrice } from "../functions/_lib/feed.js";
import { extractPageFacts } from "../functions/_lib/page.js";
import { scan, normalizeInput, fmtMoney } from "../functions/_lib/scan.js";

const GOOGLE_FEED = `<?xml version="1.0"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
<channel>
<title>Example Store</title>
<item>
  <g:id>SKU-1</g:id>
  <title><![CDATA[Merino Wool Runner - Black]]></title>
  <link>https://example.com/products/runner</link>
  <g:price>98.00 USD</g:price>
  <g:availability>in stock</g:availability>
  <g:image_link>https://example.com/1.jpg</g:image_link>
</item>
<item>
  <g:id>SKU-2</g:id>
  <title>Trail Runner</title>
  <link>https://example.com/products/trail</link>
  <g:price>120.00 USD</g:price>
  <g:availability>out of stock</g:availability>
</item>
</channel>
</rss>`;

test("google shopping xml feed parses price, link, stock", () => {
  const feed = parseXmlFeed(GOOGLE_FEED);
  assert.equal(feed.items.length, 2);
  assert.equal(feed.items[0].price, 98);
  assert.equal(feed.items[0].currency, "USD");
  assert.equal(feed.items[0].stock, "in_stock");
  assert.equal(feed.items[0].title, "Merino Wool Runner - Black");
  assert.equal(feed.items[0].link, "https://example.com/products/runner");
  assert.equal(feed.items[1].stock, "out_of_stock");
});

test("csv feed with quoted fields and header synonyms", () => {
  const csv = `Product ID,Product Name,Product URL,Price,Availability
1,"Runner, Black","https://example.com/p/runner","98.00 USD","in stock"
2,Trail,https://example.com/p/trail,120,Out of Stock
`;
  const feed = parseDelimitedFeed(csv, ",");
  assert.equal(feed.items.length, 2);
  assert.equal(feed.items[0].title, "Runner, Black");
  assert.equal(feed.items[0].price, 98);
  assert.equal(feed.items[1].stock, "out_of_stock");
});

test("tsv is sniffed when tabs outnumber commas", () => {
  const tsv = "id\ttitle\tlink\tprice\tavailability\n1\tRunner\thttps://e.com/p/1\t98\tin stock\n";
  const feed = parseFeedBody(tsv);
  assert.equal(feed.type, "tsv");
  assert.equal(feed.items[0].title, "Runner");
});

test("shopify products.json picks the lowest variant price", () => {
  const json = JSON.stringify({
    products: [
      {
        id: 1,
        title: "Runner",
        handle: "runner",
        variants: [
          { price: "98.00", available: true, barcode: "0123456789012" },
          { price: "94.00", available: false },
        ],
      },
    ],
  });
  const feed = parseJsonFeed(json);
  assert.equal(feed.type, "shopify_json");
  assert.equal(feed.items[0].price, 94);
  assert.equal(feed.items[0].stock, "in_stock");
  assert.equal(feed.items[0].handle, "runner");
});

test("prices and stock are normalized", () => {
  assert.deepEqual(parsePrice("$1,299.00 USD"), { amount: 1299, currency: "USD" });
  assert.equal(stockOf("in_stock"), "in_stock");
  assert.equal(stockOf("http://schema.org/OutOfStock"), "out_of_stock");
  assert.equal(stockOf("Out of Stock"), "out_of_stock");
  assert.equal(stockOf("PreOrder"), "preorder");
});

test("json-ld product page yields price and availability", () => {
  const html = `<html><head>
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Merino Wool Runner","offers":{"@type":"Offer","price":"98.00","priceCurrency":"USD","availability":"https://schema.org/InStock"}}</script>
  </head><body><h1>Merino Wool Runner</h1></body></html>`;
  const facts = extractPageFacts(html);
  assert.equal(facts.price, 98);
  assert.equal(facts.currency, "USD");
  assert.equal(facts.availability, "in_stock");
  assert.equal(facts.source, "json-ld");
});

test("json-ld offers array takes the lowest price; graph nodes are walked", () => {
  const html = `<script type="application/ld+json">{"@graph":[{"@type":"BreadcrumbList"},{"@type":["Product"],"name":"Trail","offers":[{"price":"120.00","priceCurrency":"USD"},{"price":"110.50","priceCurrency":"USD","availability":"OutOfStock"}]}]}</script>`;
  const facts = extractPageFacts(html);
  assert.equal(facts.price, 110.5);
  assert.equal(facts.availability, "out_of_stock");
});

test("open graph price is the fallback when there is no json-ld", () => {
  const html = `<meta property="og:price:amount" content="42.50"><meta property="og:price:currency" content="usd"><title>Thing</title>`;
  const facts = extractPageFacts(html);
  assert.equal(facts.price, 42.5);
  assert.equal(facts.currency, "USD");
  assert.equal(facts.source, "open-graph");
});

function fakeFetch(map) {
  return async (url) => {
    const key = String(url);
    const hit = Object.entries(map).find(([k]) => key.startsWith(k));
    if (!hit) return new Response("not found", { status: 404 });
    const value = hit[1];
    if (typeof value === "number") return new Response("", { status: value });
    return new Response(value, { status: 200, headers: { "content-type": "text/html" } });
  };
}

const STORE_HTML = `<script type="application/ld+json">{"@type":"Product","name":"Runner","offers":{"price":"110.00","priceCurrency":"USD","availability":"https://schema.org/InStock"}}</script><title>Runner</title>`;

test("scan flags a price mismatch, an out-of-stock page and a dead link", async () => {
  const feed = `<?xml version="1.0"?><rss xmlns:g="http://base.google.com/ns/1.0"><channel>
  <item><title>Runner</title><link>https://shop.test/p/runner</link><g:price>98.00 USD</g:price><g:availability>in stock</g:availability></item>
  <item><title>Trail</title><link>https://shop.test/p/trail</link><g:price>120.00 USD</g:price><g:availability>in stock</g:availability></item>
  <item><title>Gone</title><link>https://shop.test/p/gone</link><g:price>50.00 USD</g:price><g:availability>in stock</g:availability></item>
  </channel></rss>`;
  const fetchImpl = fakeFetch({
    "https://shop.test/feed.xml": feed,
    "https://shop.test/p/runner": STORE_HTML,
    "https://shop.test/p/trail": `<script type="application/ld+json">{"@type":"Product","name":"Trail","offers":{"price":"120.00","priceCurrency":"USD","availability":"https://schema.org/OutOfStock"}}</script>`,
    "https://shop.test/p/gone": 404,
  });
  const result = await scan("https://shop.test/feed.xml", { fetchImpl });
  const byTitle = Object.fromEntries(result.rows.map((r) => [r.title, r]));
  assert.equal(byTitle.Runner.issues[0].code, "price_mismatch");
  assert.equal(byTitle.Runner.status, "mismatch");
  assert.equal(byTitle.Trail.issues[0].code, "stock_mismatch");
  assert.equal(byTitle.Gone.status, "broken");
  assert.equal(result.counts.broken, 1);
});

test("a clean product passes and the score is 100", async () => {
  const feed = `<?xml version="1.0"?><rss xmlns:g="http://base.google.com/ns/1.0"><channel>
  <item><title>Runner</title><link>https://shop.test/p/runner</link><g:price>98.00 USD</g:price><g:availability>in stock</g:availability></item>
  </channel></rss>`;
  const fetchImpl = fakeFetch({
    "https://shop.test/feed.xml": feed,
    "https://shop.test/p/runner": `<script type="application/ld+json">{"@type":"Product","name":"Runner","offers":{"price":"98.00","priceCurrency":"USD","availability":"https://schema.org/InStock"}}</script>`,
  });
  const result = await scan("shop.test/feed.xml", { fetchImpl });
  assert.equal(result.rows[0].status, "ok");
  assert.equal(result.score, 100);
});

test("a shopify domain is read from /products.json", async () => {
  const json = JSON.stringify({
    products: [
      { id: 1, title: "Runner", handle: "runner", variants: [{ price: "98.00", available: true }] },
      { id: 2, title: "Trail", handle: "trail", variants: [{ price: "120.00", available: true }] },
    ],
  });
  const fetchImpl = fakeFetch({
    "https://brand.test/products.json": json,
    "https://brand.test/products/runner": `<script type="application/ld+json">{"@type":"Product","name":"Runner","offers":{"price":"98.00","priceCurrency":"USD"}}</script>`,
    "https://brand.test/products/trail": `<script type="application/ld+json">{"@type":"Product","name":"Trail","offers":{"price":"115.00","priceCurrency":"USD"}}</script>`,
  });
  const result = await scan("brand.test", { fetchImpl });
  assert.equal(result.source.kind, "shopify");
  assert.equal(result.rows.length, 2);
  assert.equal(result.rows[1].issues[0].code, "price_mismatch");
});

test("private addresses and empty input are refused", async () => {
  assert.throws(() => normalizeInput(""), /Enter a store/);
  assert.throws(() => normalizeInput("http://127.0.0.1/x"), /Private/);
});

test("money formatting", () => {
  assert.equal(fmtMoney(98, "USD"), "USD 98.00");
});
