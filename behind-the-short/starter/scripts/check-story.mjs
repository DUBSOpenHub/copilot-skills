#!/usr/bin/env node
// Checks story.js for common mistakes before you publish.
// Usage: node scripts/check-story.mjs [path/to/story.js]

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const file = process.argv[2] || fileURLToPath(new URL("../story.js", import.meta.url));
const errors = [];
const fail = message => errors.push(message);
const isText = value => typeof value === "string" && value.trim() !== "";
const isHttps = value => {
  try { return new URL(value).protocol === "https:"; } catch { return false; }
};

let story;
try {
  const sandbox = { window: {} };
  vm.runInNewContext(readFileSync(file, "utf8"), sandbox, { filename: file });
  story = sandbox.window.STORY;
} catch (error) {
  console.error(`✗ story.js has a syntax error. Check commas, quotes, and brackets.\n  ${error.message}`);
  process.exit(1);
}

if (!story || typeof story !== "object") {
  console.error("✗ story.js must set window.STORY = { ... }");
  process.exit(1);
}

for (const key of ["series", "title"]) {
  if (!isText(story[key])) fail(`"${key}" must be filled in.`);
}
if (story.asOf !== undefined && story.asOf !== "" &&
    !(/^\d{4}-\d{2}-\d{2}$/.test(story.asOf) && !Number.isNaN(Date.parse(story.asOf)))) {
  fail(`"asOf" must be a date like 2026-12-12. Found "${story.asOf}".`);
}

const video = story.video || {};
if (!/^[A-Za-z0-9_-]{11}$/.test(video.youtubeId || "")) {
  fail(`"video.youtubeId" must be the 11-character ID from https://www.youtube.com/shorts/<ID>. Found "${video.youtubeId ?? ""}".`);
}
if (!(Number.isFinite(video.length) && video.length > 0)) {
  fail(`"video.length" must be the video length in seconds, such as 37.`);
}

if (story.speaker != null && !isText(story.speaker.name)) fail(`"speaker.name" must be filled in when a speaker is included.`);

const sourceIds = new Set();
for (const [i, source] of (story.sources || []).entries()) {
  const where = `sources[${i}]`;
  if (!isText(source.id)) fail(`${where} needs an "id".`);
  else if (sourceIds.has(source.id)) fail(`${where} reuses the id "${source.id}". Each id must be unique.`);
  else sourceIds.add(source.id);
  if (!isText(source.label)) fail(`${where} needs a "label".`);
  if (!isHttps(source.url)) fail(`${where} "url" must start with https://.`);
}

function checkCitations(ids, where) {
  if (!Array.isArray(ids)) return fail(`${where} "sources" must be an array of source ids.`);
  for (const id of ids) {
    if (!sourceIds.has(id)) fail(`${where} cites "${id}", but no source has that id.`);
  }
}

const chapters = story.chapters;
if (!Array.isArray(chapters) || chapters.length === 0) {
  fail(`"chapters" must list at least one chapter.`);
} else {
  if (chapters[0].start !== 0) fail(`The first chapter must start at 0.`);
  chapters.forEach((chapter, i) => {
    const where = `chapters[${i}] ("${chapter.name ?? "unnamed"}")`;
    if (!Number.isFinite(chapter.start) || chapter.start < 0) fail(`${where} "start" must be a number of seconds.`);
    if (i > 0 && !(chapter.start > chapters[i - 1].start)) fail(`${where} must start after the chapter before it.`);
    if (Number.isFinite(video.length) && chapter.start >= video.length) fail(`${where} starts at ${chapter.start}s, after the video ends (${video.length}s).`);
    if (!isText(chapter.name)) fail(`${where} needs a "name".`);
    if (!isText(chapter.fact)) fail(`${where} needs a "fact".`);
    if (!isText(chapter.text)) fail(`${where} needs "text".`);
    if (chapter.visual !== undefined && !["question", "shield", "flow", "signal", "balance"].includes(chapter.visual)) {
      fail(`${where} has an unknown visual.`);
    }
    checkCitations(chapter.sources ?? [], where);
  });
}

for (const [i, stat] of (story.stats || []).entries()) {
  if (!isText(stat.value) || !isText(stat.label)) fail(`stats[${i}] needs both "value" and "label".`);
  checkCitations(stat.sources ?? [], `stats[${i}]`);
}

if (errors.length) {
  console.error(`✗ Found ${errors.length} problem${errors.length > 1 ? "s" : ""} in story.js:`);
  for (const message of errors) console.error(`  - ${message}`);
  process.exit(1);
}
console.log(`✓ story.js looks good: ${chapters.length} chapters, ${sourceIds.size} sources.`);
