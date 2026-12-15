#!/usr/bin/env node
// Checks story.js for common mistakes before you publish.
// Usage: node scripts/check-story.mjs [path/to/story.js|-]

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
  vm.runInNewContext(readFileSync(file === "-" ? 0 : file, "utf8"), sandbox, { filename: file });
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
if (video.poster !== undefined && (!isText(video.poster) || !/^[\w-]+\.(?:jpe?g|png|webp)$/i.test(video.poster))) {
  fail(`"video.poster" must be a local image filename like cover.jpg, without folders.`);
}
if (video.hook !== undefined && !(isText(video.hook?.quote) && isText(video.hook?.speaker))) {
  fail(`"video.hook" needs a verified quote and speaker.`);
}
if (video.hook?.inFrame !== undefined && (typeof video.hook.inFrame !== "boolean" || (video.hook.inFrame && !video.poster))) {
  fail(`"video.hook.inFrame" must be true or false. A caption in the frame needs a local poster.`);
}

if (story.speaker != null && !isText(story.speaker.name)) fail(`"speaker.name" must be filled in when a speaker is included.`);
if (story.mascot !== undefined && story.mascot !== "lobster") fail(`Unknown mascot. Use "lobster" or omit it.`);

if (story.challenge !== undefined) {
  const { title, reports, pair, hint, clue } = story.challenge ?? {};
  if (![title, hint, clue].every(isText)) fail("A challenge needs a title, a hint and a shared clue.");
  if (!Array.isArray(reports) || reports.length !== 3 ||
      !reports.every(r => isText(r?.channel) && isText(r.text)) ||
      new Set(reports.map(r => r.channel.trim().toLowerCase())).size !== 3) {
    fail("A challenge needs three example reports with text and distinct channel names.");
  } else if (!Array.isArray(pair) || pair.length !== 2 || pair[0] === pair[1] ||
      !pair.every(name => reports.some(r => r.channel === name))) {
    fail("The challenge pair must name two different report channels.");
  }
}

const sourceIds = new Set();
const starSources = new Set();
for (const [i, source] of (story.sources || []).entries()) {
  const where = `sources[${i}]`;
  if (!isText(source.id)) fail(`${where} needs an "id".`);
  else if (sourceIds.has(source.id)) fail(`${where} reuses the id "${source.id}". Each id must be unique.`);
  else sourceIds.add(source.id);
  if (!isText(source.label)) fail(`${where} needs a "label".`);
  if (!isHttps(source.url)) fail(`${where} "url" must start with https://.`);
  if (source.liveStars !== undefined) {
    if (!/^https:\/\/github\.com\/[a-z\d-]+\/[\w.-]+\/?$/i.test(source.url)) {
      fail(`${where} needs a public GitHub repository URL for live stars.`);
    }
    const { count, asOf } = source.liveStars ?? {};
    const day = new Date(`${asOf}T00:00:00Z`);
    if (!Number.isSafeInteger(count) || count < 0 || !Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== asOf) {
      fail(`${where} needs a whole nonnegative star count and a valid YYYY-MM-DD snapshot date.`);
    }
    starSources.add(source.id);
  }
}

function checkCitations(ids, where, stars) {
  if (!Array.isArray(ids)) return fail(`${where} "sources" must be an array of source ids.`);
  for (const id of ids) {
    if (!sourceIds.has(id)) fail(`${where} cites "${id}", but no source has that id.`);
  }

  if (stars && ids.filter(id => starSources.has(id)).length > 1) {
    fail(`${where} can use only one live star source.`);
  }
}

const chapters = story.chapters;
const visuals = ["stars", "estimate", "question", "shield", "flow", "signal", "balance"];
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
    if (chapter.visual !== undefined && !visuals.includes(chapter.visual)) {
      fail(`${where} has an unknown visual.`);
    }
    if (chapter.visual === "stars" && (!isText(chapter.value) ||
        !/^[~≈]?(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(chapter.value) ||
        !Number.isSafeInteger(Number(chapter.value.replace(/[~≈,]/g, ""))))) {
      fail(`${where} needs a whole star count, not an abbreviation or range.`);
    }
    if ((chapter.visual === "flow" || chapter.inputs !== undefined) && (chapter.visual !== "flow" ||
        !Array.isArray(chapter.inputs) || chapter.inputs.length < 2 || chapter.inputs.length > 4 ||
        !chapter.inputs.every(label => isText(label) && label.length <= 12) ||
        new Set(chapter.inputs.map(label => label.trim().toLowerCase())).size !== chapter.inputs.length)) {
      fail(`${where} needs a flow visual and two to four distinct input labels (up to 12 characters).`);
    }
    const end = chapters[i + 1]?.start ?? video.length;
    if (chapter.cues !== undefined) {
      const count = chapter.visual === "flow" ? chapter.inputs?.length
        : ["shield", "signal"].includes(chapter.visual) ? 1 : 0;
      if (!count || !Array.isArray(chapter.cues) || chapter.cues.length !== count ||
          !chapter.cues.every((t, j, times) => Number.isFinite(t) && t >= chapter.start && t < end &&
            (j === 0 || t >= times[j - 1]))) {
        fail(`${where} needs ordered cues inside the chapter: one per flow input, or one for a shield or signal.`);
      }
    }
    if (chapter.reveal !== undefined) {
      const { at, prompt, fact, text } = chapter.reveal ?? {};
      if (!Number.isFinite(at) || at <= chapter.start || at >= end) {
        fail(`${where} needs a reveal time inside its chapter.`);
      }
      if (![prompt, fact, text].every(isText)) fail(`${where} needs a reveal prompt, fact and text.`);
    }
    checkCitations(chapter.sources ?? [], where, chapter.visual === "stars");
  });
}

for (const [i, stat] of (story.stats || []).entries()) {
  if (!isText(stat.value) || !isText(stat.label)) fail(`stats[${i}] needs both "value" and "label".`);
  if (stat.note !== undefined && !isText(stat.note)) fail(`stats[${i}] needs a text note if supplied.`);
  if (stat.icon !== undefined && !["star", "fork", "commit", "heart"].includes(stat.icon)) {
    fail(`stats[${i}] has an unknown icon.`);
  }
  checkCitations(stat.sources ?? [], `stats[${i}]`, stat.icon === "star");
}

if (errors.length) {
  console.error(`✗ Found ${errors.length} problem${errors.length > 1 ? "s" : ""} in story.js:`);
  for (const message of errors) console.error(`  - ${message}`);
  process.exit(1);
}
console.log(`✓ story.js looks good: ${chapters.length} chapters, ${sourceIds.size} sources.`);
