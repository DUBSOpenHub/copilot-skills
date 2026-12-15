import { execFileSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

function videoId(link) {
  const url = new URL(link);
  let id;
  if (url.hostname === "youtu.be") {
    id = url.pathname.match(/^\/([^/]+)\/?$/)?.[1];
  } else if (["www.youtube.com", "youtube.com", "m.youtube.com"].includes(url.hostname)) {
    id = url.pathname === "/watch" && url.searchParams.getAll("v").length === 1
      ? url.searchParams.get("v") : url.pathname.match(/^\/shorts\/([^/]+)\/?$/)?.[1];
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port || !/^[\w-]{11}$/.test(id ?? "")) {
    throw new Error("Use one HTTPS YouTube Short, watch or youtu.be link with an 11-character video ID.");
  }
  return id;
}

function makeStory(input) {
  const questions = [];
  if (!input.video?.url) questions.push("What's the link to your YouTube Short?");
  if (input.sources === undefined) questions.push("Which blog, data, interview or other source links should I use? Say 'none' to skip.");
  if (questions.length) throw new Error(questions.join("\n"));

  const youtubeId = videoId(input.video.url);
  if (!input.video.length) throw new Error("How long is the Short in seconds?");
  if (!input.title || !input.chapters?.length) throw new Error("What happens in the Short? Provide a headline and at least one beat at 0 seconds.");
  if (!Array.isArray(input.sources)) throw new Error("List sources or use [] for none.");
  const sources = input.sources.map(({ id, label, url, verified, note, liveStars }) => {
    if (verified !== true) throw new Error(`Verify source "${id}" or omit it and any unsupported claims.`);
    const link = new URL(url);
    if (link.protocol !== "https:" || link.username || link.password ||
        [...link.searchParams.keys()].some(key => /^(token|access_token|sig|signature|x-amz-signature|x-goog-signature)$/i.test(key))) {
      throw new Error("Use shareable HTTPS source URLs without credentials or signatures.");
    }
    return { id, label, url: link.href, note, liveStars };
  });
  if (new Set(sources.map(source => source.url)).size !== sources.length) {
    throw new Error("Combine duplicate source links and cite the same ID.");
  }

  function citations(item) {
    const ids = item.sources ?? [];
    if (!Array.isArray(ids) || (!ids.length && item.fromCreator !== true)) {
      throw new Error("Each chapter and stat needs a checked source or a fact supplied by the creator.");
    }
    return [...new Set(ids)];
  }
  function starSnapshot(ids) {
    const repo = sources.find(s => s.liveStars && ids.includes(s.id));
    if (!repo) return;
    const { count, asOf } = repo.liveStars;
    const day = new Date(`${asOf}T00:00:00Z`);
    if (!Number.isSafeInteger(count) || !Number.isFinite(day.getTime())) return;
    const date = day.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
    return { value: count.toLocaleString("en-US"), date: `As of ${date}` };
  }
  const { series = "Behind the Short", title, highlight, asOf, badge, speaker, engagement, setting, mascot } = input;
  const { length, poster, hook } = input.video;
  return {
    series, title, highlight, asOf, badge, mascot, video: { youtubeId, length, poster, hook },
    speaker, engagement, setting, challenge: input.challenge,
    chapters: input.chapters.map(chapter => {
      const { start, name, fact, visual, inputs, cues, reveal } = chapter;
      const ids = citations(chapter);
      const stars = visual === "stars" ? starSnapshot(ids) : null;
      return { start, name, value: stars?.value ?? chapter.value, fact, text: stars?.date ?? chapter.text,
        visual, inputs, cues, reveal, sources: ids };
    }),
    stats: (input.stats ?? []).map(stat => {
      const ids = citations(stat);
      const stars = stat.icon === "star" ? starSnapshot(ids) : null;
      return { value: stars?.value ?? stat.value, label: stat.label, note: stars?.date ?? stat.note,
        icon: stat.icon, sources: ids };
    }),
    sources
  };
}

function outline(story) {
  console.log([story.title, story.highlight].filter(Boolean).join(" "));
  const { hook, length } = story.video;
  if (hook) console.log(`Cover (${hook.inFrame ? "original caption" : "quote"}): ${hook.speaker}: ${hook.quote}`);
  const labels = new Map(story.sources.map(source => [source.id, source.label]));
  console.log("Time | Chapter | Claim | Graphic and cues | Evidence");
  for (const [i, chapter] of story.chapters.entries()) {
    const { start, name, value, fact, text, visual, inputs, cues, reveal, sources } = chapter;
    const end = story.chapters[i + 1]?.start ?? length;
    const evidence = sources.length ? sources.map(id => labels.get(id)).join(", ") : "creator notes";
    const claim = [value, fact].filter(Boolean).join(" ");
    let action = visual ?? (value ? "value" : "text");
    if (inputs) action += ": " + inputs.map((label, j) => cues ? `${label} at ${cues[j]}s` : label).join(", ");
    else if (cues) action += ` at ${cues[0]}s`;
    if (visual === "flow" && story.chapters[i + 1]?.visual === "signal") action += " -> radar";
    console.log(`${start}-${end}s | ${name} | ${claim} - ${text} | ${action} | ${evidence}`);
    if (reveal) {
      const hold = Number((end - reveal.at).toFixed(3));
      console.log(`  ${reveal.prompt} -> ${reveal.at}s: ${reveal.fact} - ${reveal.text} (${hold}s to read)`);
    }
  }
  if (story.challenge) console.log(`After playback (optional): ${story.challenge.title}`);
}

function preview(story, name, briefDir, outlineOnly) {
  const root = fileURLToPath(new URL("./starter/", import.meta.url));
  if (!["index.html", "assets/GitHub_Lockup_White.svg", "scripts/check-story.mjs", "scripts/check-site.mjs"]
    .every(file => existsSync(join(root, file)))) {
    throw new Error("Reinstall the complete behind-the-short skill to restore the branded layout.");
  }

  const data = JSON.stringify(story, null, 2).replaceAll("<", "\\u003c");
  const script = `window.STORY = ${data};\n`;
  execFileSync(process.execPath, [join(root, "scripts/check-story.mjs"), "-"],
    { input: script, stdio: ["pipe", outlineOnly ? "ignore" : "inherit", "inherit"] });
  if (outlineOnly) return outline(story);

  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(name)) throw new Error("Use a short take name like take-1.");
  const target = join("_site", name);
  if (lstatSync("_site", { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error("_site must be a local folder.");
  mkdirSync("_site", { recursive: true });
  if (lstatSync(target, { throwIfNoEntry: false })) throw new Error(`${target} already exists. Choose another take name.`);

  // Only expose a take once the whole story and its page have passed the starter checks.
  const stage = mkdtempSync(join("_site", ".draft-"));
  try {
    writeFileSync(join(stage, "story.js"), script, { flag: "wx" });
    cpSync(join(root, "index.html"), join(stage, "index.html"));
    cpSync(join(root, "assets"), join(stage, "assets"), { recursive: true });
    if (story.video.poster) {
      const image = join(briefDir, story.video.poster);
      if (!lstatSync(image, { throwIfNoEntry: false })?.isFile()) throw new Error("Place the poster image beside the brief.");
      cpSync(image, join(stage, "assets", story.video.poster), { force: false, errorOnExist: true });
    }
    execFileSync(process.execPath, [join(root, "scripts/check-site.mjs"), stage], { stdio: "inherit" });
    renameSync(stage, target);
  } catch (error) {
    rmSync(stage, { recursive: true, force: true });
    throw error;
  }
  console.log(`Local draft: ${target}/index.html`);
}

try {
  const outlineOnly = process.argv[2] === "--outline";
  const [file, name = "take-1"] = process.argv.slice(outlineOnly ? 3 : 2);
  preview(makeStory(file ? JSON.parse(readFileSync(file, "utf8")) : {}), name, dirname(file || "."), outlineOnly);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
