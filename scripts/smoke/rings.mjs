// Fortify's rings scored: per setting, how much they show against the damage
// simulated removers leave (client/src/pages/Mark/removal/, needs uv). One
// frame of each clip, marked as Mark's preview does it.
//
//   bun run smoke v2 rings             every setting
//   bun run smoke v2 rings:wide,near   only these
//
// A new setting takes 45 s to 2 min, nearly all of it LaMa. Fills are kept in
// .smoke/removal/, so settings scored before cost a few seconds each.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { svgToPng } from "../../core/svg.ts";
import { MARK } from "../../core/tools/mark-config.ts";
import { parseBounds, watermarkLayout } from "../../core/tools/mark-graph.ts";
import { renderWatermarkFrames } from "../../core/tools/mark.ts";
import { CONCURRENCY, pool } from "./mark.mjs";

// What each changes in MARK.
export const RING_SETTINGS = {
  current: {},
  // Without the travelling noise. (A frame can't show it travel, only its grain.)
  still: { ringNoise: 0 },
  // Over the whole frame, as before ringCover.
  whole: { ringCover: 1 },
  // The next and `near` together: thick enough for LaMa-2x, strong where it looks.
  "wide-near": { ringLine: 1.6, ringSoft: 1.5, ringGap: 8.4, ringNear: 140, ringFar: 15 },
  // Lines over 3 px, which a median filter of 5 (LaMa-2x's) can't outvote.
  wide: { ringLine: 1.6, ringSoft: 1.5, ringGap: 8.4 },
  "wide-faint": { ringLine: 1.6, ringSoft: 1.5, ringGap: 8.4, ringNear: 70, ringFar: 18 },
  // Strong around the logo, where removers look, and fainter elsewhere.
  near: { ringNear: 170, ringFar: 15, ringFallRatio: 0.1 },
};

const VIDEOS = [
  "abstract.mp4",
  "banana.mp4",
  "bokeh.mp4",
  "checker.mp4",
  "gradient.mp4",
  "nature.mp4",
  "paint.mp4",
  "radial.mp4",
  "ui.mp4",
  "video.mp4",
];
// Into each clip, of its length. Another doubles the time.
const FRAMES_AT = [0.5];
const LOOK = { style: "glass", size: "medium", position: "bottom-right" };
// The drawn box, as useRemoval.ts has it.
const BOX_MARGIN = 0.015;
const LOGO_SIDE = 1024;

const root = path.join(import.meta.dirname, "..", "..");
const removalDir = path.join(root, "client", "src", "pages", "Mark", "removal");
const modelsDir = path.join(root, ".smoke", "removal");

const COLUMNS = ["visible", "covered", "lama", "lama-2x", "migan", "smoothed"];
const LEGEND = `Mean colour difference, 1 about the least one sees.
visible   the rings, outside the box: marked with them against marked without
covered   % of the frame where they show, over 0.5 with their gaps averaged in
lama, lama-2x, migan   inside the box once removed, against the unmarked frame
smoothed  outside the box after LaMa-2x's median filter, against the unmarked frame
off is the mark without rings. The other rows are what the rings add to it
(visible and covered as is), with how many frames they made worse.
Wanted: low visible, high rest. Check the sheets: unmarked, marked, then each remover.`;

export async function ringScores({ ff, assets, outDir, parts, say, progress }) {
  const names = parts ?? Object.keys(RING_SETTINGS);
  const settings = [
    { name: "off", fortify: false },
    ...names.map((name) => ({ name, fortify: true, values: RING_SETTINGS[name] })),
  ];
  const workDir = path.join(outDir, "frames");
  fs.rmSync(workDir, { recursive: true, force: true });
  fs.mkdirSync(workDir, { recursive: true });

  // A logo to a clip, in turn: each setting meets the same pairs.
  const sources = assets
    .videos(VIDEOS)
    .flatMap((video) => FRAMES_AT.map((at) => ({ video, at })))
    .map((source, i) => ({
      ...source,
      vector: assets.vectors[i % assets.vectors.length],
      dir: path.join(workDir, `${path.parse(source.video).name}-${source.at}`),
    }));
  const tick = progress(sources.length * settings.length);
  const frames = await pool(sources, CONCURRENCY, (source) => openFrame(ff, source));

  const jobs = [];
  for (const { name, fortify, values } of settings) {
    fs.mkdirSync(path.join(outDir, name), { recursive: true });
    const marked = await withRings(values, () =>
      pool(frames, CONCURRENCY, async ({ dir, unmarked, logoFile }) => {
        const markDir = path.join(dir, name);
        const [file] = await renderWatermarkFrames(
          { ff, workDir: markDir },
          { ...LOOK, frames: [{ file: unmarked, position: LOOK.position }], logoFile, fortify },
        );
        return file;
      }),
    );
    frames.forEach(({ unmarked, box }, i) =>
      jobs.push({
        name,
        unmarked,
        // The first setting's: off.
        plain: jobs[i]?.marked ?? marked[i],
        marked: marked[i],
        box,
        sheet: path.join(outDir, name, "sheet.jpg"),
      }),
    );
  }

  const scores = await score(path.join(workDir, "jobs.json"), jobs, tick);
  const byName = Object.groupBy(scores, (_, i) => jobs[i].name);
  const { off } = byName;
  const row = (label, cells) => label.padEnd(12) + cells.map((cell) => cell.padEnd(14)).join("");
  const table = [
    row("", COLUMNS),
    ...settings.map(({ name }) =>
      row(
        name,
        COLUMNS.map((key) => {
          const values = byName[name].map((s) => s[key]);
          if (name === "off" || key === "visible" || key === "covered")
            return mean(values).toFixed(2);
          const added = values.map((value, i) => value - off[i][key]);
          const worse = added.filter((value) => value > 0).length;
          const total = mean(added);
          return `${total < 0 ? "" : "+"}${total.toFixed(2)} ${worse}/${added.length}`;
        }),
      ).trimEnd(),
    ),
  ];
  table.forEach((line) => say(line));
  const report = path.join(outDir, "rings.txt");
  const used = settings.slice(1).map(({ name, values }) => `${name}: ${JSON.stringify(values)}`);
  fs.writeFileSync(report, [...table, "", LEGEND, "", ...used, ""].join("\n"));
  fs.writeFileSync(
    path.join(outDir, "rings.json"),
    JSON.stringify(
      scores.map((s, i) => ({
        setting: jobs[i].name,
        clip: path.parse(sources[i % sources.length].video).name,
        ...s,
      })),
      null,
      2,
    ),
  );
  return report;
}

const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;

// MARK is read as each frame is drawn, so settings go one after another.
async function withRings(values, run) {
  const before = { ...MARK };
  Object.assign(MARK, values);
  try {
    return await run();
  } finally {
    Object.assign(MARK, before);
  }
}

// The unmarked frame, the logo without its margins' say, and the box around it.
async function openFrame(ff, { video, at, vector, dir }) {
  fs.mkdirSync(dir, { recursive: true });
  const { duration } = await ff.mediaInfo(video);
  const unmarked = path.join(dir, "unmarked.jpg");
  await ff.runFFmpeg([
    "-y",
    "-ss",
    String(duration * at),
    "-i",
    video,
    "-frames:v",
    "1",
    "-q:v",
    "2",
    unmarked,
  ]);
  const logoFile = path.join(dir, "logo.png");
  fs.writeFileSync(logoFile, await svgToPng(ff.resvg, fs.readFileSync(vector), LOGO_SIDE));
  const [frame, logo] = await Promise.all([ff.mediaInfo(unmarked), ff.mediaInfo(logoFile)]);
  const { stderr } = await ff.run(ff.ffmpeg, [
    "-hide_banner",
    "-i",
    logoFile,
    "-vf",
    "format=rgba,alphaextract,bbox=min_val=16",
    "-f",
    "null",
    "-",
  ]);
  const bounds = parseBounds(stderr, logo.width, logo.height);
  const { LX, LY, LW, LH } = watermarkLayout(frame, bounds, LOOK.size, LOOK.position);
  const margin = Math.round(Math.min(frame.width, frame.height) * BOX_MARGIN);
  const box = [LX - margin, LY - margin, LW + 2 * margin, LH + 2 * margin].map(Math.round);
  return { dir, unmarked, logoFile, box };
}

async function score(jobsFile, jobs, tick) {
  fs.writeFileSync(jobsFile, JSON.stringify(jobs));
  const child = spawn(
    "uv",
    ["run", "--quiet", "--script", path.join(removalDir, "score.py"), modelsDir, jobsFile],
    {
      stdio: ["ignore", "pipe", "pipe"],
      // Importing lama.py would leave a __pycache__ beside it.
      env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" },
    },
  );
  let log = "";
  child.stderr.on("data", (data) => (log += data));
  const ended = new Promise((resolve, reject) => {
    child.once("error", (err) => reject(new Error(`rings needs uv (${err.message})`)));
    child.once("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`score.py ended (${code})\n${log.slice(-2000)}`)),
    );
  });
  const scores = [];
  const read = (async () => {
    for await (const line of createInterface({ input: child.stdout })) {
      scores.push(JSON.parse(line));
      tick();
    }
  })();
  await Promise.all([ended, read]);
  return scores;
}
