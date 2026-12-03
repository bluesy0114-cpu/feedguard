#!/usr/bin/env node
// Local runner: node scripts/scan.mjs allbirds.com
import { scan } from "../functions/_lib/scan.js";

const input = process.argv[2];
if (!input) {
  console.error("usage: node scripts/scan.mjs <store-domain|feed-url>");
  process.exit(1);
}

try {
  const result = await scan(input);
  console.log(JSON.stringify(result, null, 2));
} catch (err) {
  console.error(`${err.code || "error"}: ${err.message}`);
  if (err.hint) console.error(`hint: ${err.hint}`);
  process.exit(2);
}
