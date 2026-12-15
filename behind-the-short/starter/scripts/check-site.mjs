#!/usr/bin/env node
// Checks the published page before deployment.
// Fails on missing local files, script syntax errors, or unsafe new-tab links.
// Usage: node scripts/check-site.mjs [page-directory]

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = process.argv[2] || join(dirname(fileURLToPath(import.meta.url)), "..");
const html = readFileSync(join(root, "index.html"), "utf8");
const errors = [];

for (const [, attr, value] of html.matchAll(/\b(src|href|url)(?:=|\()"([^"]+)"/gi)) {
  if (/^(https?:|mailto:|#|data:)/.test(value) || value.includes("${")) continue;
  const path = decodeURIComponent(value.split(/[?#]/)[0]);
  if (path && !existsSync(join(root, path))) errors.push(`Missing file for ${attr}="${value}".`);
}

// Browsers ignore stray attributes on a closing tag but still end the script.
for (const [, attrs, body] of html.matchAll(/<script(?=[\s/>])([^>]*)>([\s\S]*?)<\/script(?=[\s/>])[^>]*>/gi)) {
  if (/\bsrc\s*=/i.test(attrs) || !body.trim()) continue;
  try {
    new vm.Script(body);
  } catch (error) {
    errors.push(`Inline script syntax error: ${error.message}`);
  }
}

for (const [tag] of html.matchAll(/<a\b[^>]*target="_blank"[^>]*>/gi)) {
  if (!/\brel="[^"]*\b(noopener|noreferrer)\b/i.test(tag)) errors.push(`Link opens a new tab without rel="noopener": ${tag}`);
}

if (!/<title>[^<]+<\/title>/i.test(html)) errors.push("The page needs a <title>.");

if (errors.length) {
  console.error(`✗ Found ${errors.length} problem${errors.length > 1 ? "s" : ""}:`);
  for (const message of errors) console.error(`  - ${message}`);
  process.exit(1);
}
console.log("✓ index.html: all local files exist and inline scripts parse.");
