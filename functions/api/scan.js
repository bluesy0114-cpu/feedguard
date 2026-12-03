import { json } from "../_lib/http.js";

export async function onRequestPost(context) {
  const { request, env, waitUntil } = context;
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: { code: "bad_request", message: "Send a JSON body: {\"input\": \"store.com\"}" } }, 400);
  }

  const input = typeof body?.input === "string" ? body.input : "";
  if (!input.trim()) {
    return json({ ok: false, error: { code: "empty_input", message: "Enter a store domain or a feed URL." } }, 400);
  }

  return handleScan(input, { request, env, waitUntil });
}

async function handleScan(input, { request, env }) {
  const { scan, ScanError } = await import("../_lib/scan.js");
  try {
    const result = await scan(input);
    result.requestId = crypto.randomUUID().slice(0, 8);
    if (env?.DB) {
      try {
        await env.DB.prepare(
          "INSERT INTO scans (store, input, products_checked, issues_high, issues_medium, score, created_at, user_agent) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(
          result.source.store,
          String(input).slice(0, 300),
          result.counts.checked,
          result.counts.high,
          result.counts.medium,
          result.score,
          new Date().toISOString(),
          (request.headers.get("user-agent") || "").slice(0, 200)
        ).run();
      } catch {
        // A scan never fails because the log table is missing.
      }
    }
    return json(result, 200, { "cache-control": "no-store" });
  } catch (err) {
    if (err instanceof ScanError) {
      return json({ ok: false, error: { code: err.code, message: err.message, hint: err.hint } }, 422);
    }
    return json(
      {
        ok: false,
        error: {
          code: "scan_failed",
          message: "The scan stopped before it could finish.",
          hint: "Some stores block automated requests. Try the store's public feed URL instead.",
        },
      },
      500
    );
  }
}
