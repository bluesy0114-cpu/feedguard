#!/usr/bin/env node
// Local preview without wrangler: serves public/ and mounts the two Pages Functions.
//   node scripts/dev-server.mjs 8788
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { onRequestPost as scanHandler } from "../functions/api/scan.js";
import { onRequestPost as leadHandler } from "../functions/api/lead.js";

const ROOT = fileURLToPath(new URL("../public/", import.meta.url));
const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8", ".json": "application/json" };
const port = Number(process.argv[2] || 8788);

const server = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  if (url.pathname === "/api/scan" || url.pathname === "/api/lead") {
    const handler = url.pathname === "/api/scan" ? scanHandler : leadHandler;
    const request = new Request(`http://localhost${url.pathname}`, {
      method: req.method,
      headers: { "content-type": "application/json", "user-agent": req.headers["user-agent"] || "dev" },
      body: req.method === "POST" ? await readBody(req) : undefined,
    });
    const response = await handler({ request, env: {} });
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(await response.text());
    return;
  }
  const path = url.pathname === "/" ? "/index.html" : url.pathname;
  const candidates = extname(path) ? [path] : [path, `${path}.html`];
  for (const candidate of candidates) {
    const file = normalize(join(ROOT, candidate));
    if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
    try {
      const body = await readFile(file);
      res.writeHead(200, { "content-type": TYPES[extname(file)] || "application/octet-stream" });
      res.end(body);
      return;
    } catch {
      /* try the next candidate */
    }
  }
  res.writeHead(404, { "content-type": "text/plain" }).end("not found");
});

function readBody(req) {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (c) => { data += c; });
    req.on("end", () => resolve(data));
  });
}

server.listen(port, () => console.log(`FeedGuard dev server on http://localhost:${port}`));
