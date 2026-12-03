import { json } from "../_lib/http.js";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

export async function onRequestPost({ request, env }) {
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: { code: "bad_request", message: "Send a JSON body." } }, 400);
  }

  const email = String(body?.email || "").trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 200) {
    return json({ ok: false, error: { code: "invalid_email", message: "That email address does not look right." } }, 400);
  }
  const store = String(body?.store || "").trim().slice(0, 300);
  const source = String(body?.source || "site").trim().slice(0, 60);

  if (!env?.DB) {
    return json({ ok: false, error: { code: "unavailable", message: "We could not save that right now. Try again in a minute." } }, 503);
  }

  try {
    await env.DB.prepare(
      "INSERT INTO leads (email, store, source, created_at, user_agent) VALUES (?, ?, ?, ?, ?) ON CONFLICT(email) DO UPDATE SET store = COALESCE(NULLIF(excluded.store, ''), leads.store), source = excluded.source"
    )
      .bind(email, store, source, new Date().toISOString(), (request.headers.get("user-agent") || "").slice(0, 200))
      .run();
  } catch (err) {
    return json({ ok: false, error: { code: "store_failed", message: "We could not save that right now. Try again in a minute." } }, 500);
  }

  return json({ ok: true, message: "You are on the early-access list." });
}
