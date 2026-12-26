import fs from "node:fs/promises";
import path from "node:path";
import type { FFmpeg } from "../ffmpeg.js";
import { floorEven } from "../helpers.js";
import { MARK, type MarkPosition, type MarkSize } from "./mark-config.js";
import { markPath, type Bounds } from "./mark-graph.js";

type Video = { width: number; height: number; duration: number };
type Place = {
  bounds: Bounds;
  size?: MarkSize | number;
  position?: MarkPosition;
  route?: MarkPosition[];
};
// What the rings are drawn on, the logo's box on it, and the frame's corner on
// it at each stop.
type Sheet = {
  width: number;
  height: number;
  x: number;
  y: number;
  LW: number;
  LH: number;
  corners: [number, number][];
};

// Squared distances along one row or column, in place: the lower envelope of a
// parabola on every point (Felzenszwalb & Huttenlocher), each lowest from
// `starts` on.
function sweep(grid: Float32Array, from: number, step: number, n: number) {
  const f = new Float64Array(n);
  for (let q = 0; q < n; q++) f[q] = grid[from + q * step];
  const lowest = new Uint32Array(n);
  const starts = new Float64Array(n + 1);
  starts[0] = -Infinity;
  const meet = (q: number, r: number) => (f[q] - f[r] + q * q - r * r) / (q - r) / 2;
  let k = 0;
  for (let q = 1; q < n; q++) {
    while (meet(q, lowest[k]) <= starts[k]) k--;
    starts[k + 1] = meet(q, lowest[k]);
    lowest[++k] = q;
  }
  starts[k + 1] = Infinity;
  k = 0;
  for (let q = 0; q < n; q++) {
    while (starts[k + 1] < q) k++;
    grid[from + q * step] = f[lowest[k]] + (q - lowest[k]) ** 2;
  }
}

// How far each point of the sheet is from the shape, 0 inside it: the logo
// box's alpha. Edge pixels count by their cover.
export function distances(
  shape: Uint8Array,
  { width, height, x, y, LW }: Omit<Sheet, "corners">,
): Float32Array {
  const grid = new Float32Array(width * height).fill(1e20);
  shape.forEach((alpha, i) => {
    const cover = alpha / 255;
    const at = (y + Math.floor(i / LW)) * width + x + (i % LW);
    if (cover > 0.02) grid[at] = Math.max(0, 0.5 - cover) ** 2;
  });
  for (let i = 0; i < width; i++) sweep(grid, i, width, height);
  for (let j = 0; j < height; j++) sweep(grid, j * width, 1, width);
  return grid.map(Math.sqrt);
}

// How far out the rings may go to cover no more than `cover` of the frame at
// any stop, off every 8th pixel each way.
export function ringReach(
  distance: Float32Array,
  video: { width: number; height: number },
  { width, corners }: Pick<Sheet, "width" | "corners">,
  cover = MARK.ringCover,
): number {
  if (cover >= 1) return Infinity;
  const reaches = corners.map(([left, top]) => {
    const seen: number[] = [];
    for (let j = top; j < top + video.height; j += 8) {
      for (let i = left; i < left + video.width; i += 8) seen.push(distance[j * width + i]);
    }
    return Float32Array.from(seen).sort()[Math.floor(cover * seen.length)];
  });
  return Math.min(...reaches);
}

// Whole pixels, so a straight side's lines all fall on them alike.
const ringPeriod = (scale: number) => Math.round((MARK.ringLine + MARK.ringGap) * scale);

// The rings as light and dark around grey (128), for a frame `side` px at its
// shorter and out to `reach` px: a thin line every `period` px out from the shape, a fainter dark
// one along its outside so it shows on white too, both fading outwards.
export function drawRings(distance: Float32Array, side: number, reach = Infinity): Uint8Array {
  const { ringLine, ringSoft, ringNear, ringFar, ringFallRatio } = MARK;
  const scale = Math.max(1, side / 1080);
  const soft = ringSoft * scale;
  const period = ringPeriod(scale);
  const peak = ringLine / (ringSoft * Math.sqrt(2 * Math.PI));
  // The line nearest `d`, a Gaussian across: as bright wherever it falls
  // between pixels, where a hard edge flickers.
  const line = (d: number) => {
    const off = d - period * Math.max(1, Math.round(d / period));
    return peak * Math.exp(-((off / soft) ** 2) / 2);
  };
  const sheet = new Uint8Array(distance.length);
  distance.forEach((d, i) => {
    const strength = ringFar + (ringNear - ringFar) * Math.exp(-d / (side * ringFallRatio));
    const left = Math.max(0, Math.min(1, 2 * (1 - d / reach)));
    const ramp = left * left * (3 - 2 * left);
    const ink = d <= 0 || !ramp ? 0 : line(d) - 0.6 * line(d - 2.5 * soft);
    sheet[i] = Math.max(1, Math.min(255, Math.round(128 + strength * ramp * ink)));
  });
  return sheet;
}

// The strip the rings are looked up in: a row every 1/ROWS px out from the
// shape, LOOP px along a ring, both on a 1080 frame. Drawn twice over
// side by side, so a LOOP-wide window slides along it without a seam.
const ROWS = 4;
const LOOP = 256;

// The same grain every time: -1 to 1.
const grain = (ring: number, cell: number) => {
  let n = Math.imul(ring, 0x9e3779b1) ^ Math.imul(cell + 1, 0x85ebca6b);
  n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
  n = Math.imul(n ^ (n >>> 13), 0x297a2d39);
  return ((n ^ (n >>> 16)) >>> 0) / 2 ** 31 - 1;
};

// The ring a distance belongs to, its light and dark lines both.
const ringAt = (d: number, scale: number) =>
  Math.max(1, Math.round((d - 1.25 * MARK.ringSoft * scale) / ringPeriod(scale)));

// The rings unrolled out to `reach` px, noise along each.
export function ringStrip(side: number, reach: number): { rows: number; strip: Uint8Array } {
  const scale = Math.max(1, side / 1080);
  const rows = Math.ceil((reach / scale) * ROWS) + 1;
  const out = Float32Array.from({ length: rows }, (_, row) => (row * scale) / ROWS);
  const cells = Math.max(1, Math.round(LOOP / MARK.ringGrain));
  const strip = new Uint8Array(rows * 2 * LOOP);
  drawRings(out, side, reach).forEach((tone, row) => {
    const ring = ringAt(out[row], scale);
    for (let i = 0; i < LOOP; i++) {
      const at = (i * cells) / LOOP;
      const cell = Math.floor(at);
      const t = (at - cell) ** 2 * (3 - 2 * (at - cell));
      const noise = grain(ring, cell) * (1 - t) + grain(ring, (cell + 1) % cells) * t;
      const inked = 128 + (tone - 128) * (1 + MARK.ringNoise * noise);
      const pixel = Math.max(1, Math.min(255, Math.round(inked)));
      strip[row * 2 * LOOP + i] = strip[row * 2 * LOOP + LOOP + i] = pixel;
    }
  });
  return { rows, strip };
}

// Where each point of the sheet is on the strip. Along a ring it goes by the
// way round the logo's box, in whole loops so the ring closes.
export function ringMaps(
  distance: Float32Array,
  side: number,
  rows: number,
  { width, x, y, LW, LH }: Omit<Sheet, "corners" | "height">,
): [Uint16Array, Uint16Array] {
  const scale = Math.max(1, side / 1080);
  const around = (d: number) => 2 * (LW + LH) + 2 * Math.PI * d;
  const along = new Uint16Array(distance.length);
  const out = new Uint16Array(distance.length);
  distance.forEach((d, i) => {
    out[i] = Math.min(rows - 1, Math.round((d / scale) * ROWS));
    // From the box's middle, then the nearest point on its edge (inside it,
    // the one straight out from the middle) and the way from there.
    const [px, py] = [(i % width) + 0.5 - x - LW / 2, Math.floor(i / width) + 0.5 - y - LH / 2];
    const [sx, sy] = [(2 * Math.abs(px)) / LW, (2 * Math.abs(py)) / LH];
    const inside = Math.max(sx, sy, 1e-6);
    const [qx, qy] =
      inside < 1
        ? [px / inside, py / inside]
        : [Math.max(-LW / 2, Math.min(LW / 2, px)), Math.max(-LH / 2, Math.min(LH / 2, py))];
    const [ex, ey] =
      inside < 1 ? (sx > sy ? [Math.sign(px), 0] : [0, Math.sign(py)]) : [px - qx, py - qy];
    const off = inside < 1 ? 0 : Math.hypot(ex, ey);
    // Clockwise from the top left corner.
    const edge =
      ey < 0 && ex >= 0
        ? LW / 2 + qx
        : ex > 0
          ? LW + LH / 2 + qy
          : ey > 0
            ? LW * 1.5 + LH - qx
            : 2 * LW + LH * 1.5 - qy;
    const turn = (Math.atan2(ex, -ey) + 2 * Math.PI) % (2 * Math.PI);
    const loops = Math.max(
      1,
      Math.round(around(ringAt(d, scale) * ringPeriod(scale)) / (LOOP * scale)),
    );
    along[i] = Math.floor(((edge + turn * off) / around(off)) * loops * LOOP) % LOOP;
  });
  return [along, out];
}

async function writePgm(file: string, width: number, pixels: Uint8Array | Uint16Array) {
  const deep = pixels instanceof Uint16Array;
  const header = new TextEncoder().encode(
    `P5 ${width} ${pixels.length / width} ${deep ? 65535 : 255}\n`,
  );
  const image = new Uint8Array(header.length + pixels.byteLength);
  image.set(header);
  if (deep) {
    const view = new DataView(image.buffer, header.length);
    pixels.forEach((value, i) => view.setUint16(2 * i, value));
  } else image.set(pixels, header.length);
  await fs.writeFile(file, image);
  return file;
}

// Draws the logo's rings for ringsGraph, as its inputs: the strip, and the
// sheet's two maps into it.
export async function writeRings(
  ff: FFmpeg,
  workDir: string,
  logoPng: string,
  video: Video,
  { width: w, height: h, x, y }: Bounds,
  sheet: Sheet,
): Promise<string[]> {
  const raw = path.join(workDir, "shape.raw");
  const alpha = `format=rgba,crop=${w}:${h}:${x}:${y},alphaextract,format=gray,scale=${sheet.LW}:${sheet.LH}:flags=area`;
  await ff.runFFmpeg(["-y", "-i", logoPng, "-vf", alpha, "-frames:v", "1", "-f", "rawvideo", raw]);
  const shape = await fs.readFile(raw);
  const distance = distances(shape, sheet);
  const reach = ringReach(distance, video, sheet);
  const side = Math.min(video.width, video.height);
  const { rows, strip } = ringStrip(side, Math.min(reach, Math.hypot(sheet.width, sheet.height)));
  const [along, out] = ringMaps(distance, side, rows, sheet);
  return [
    await writePgm(path.join(workDir, "rings.pgm"), 2 * LOOP, strip),
    await writePgm(path.join(workDir, "along.pgm"), sheet.width, along),
    await writePgm(path.join(workDir, "out.pgm"), sheet.width, out),
  ];
}

// Appended to a finished mark graph: the rings, off writeRings's images at
// [2] to [4], lighting and shading the picture in its own colours. Their sheet
// is the frame, and for a shuffled mark as much more as slides it under every
// stop.
export function ringsGraph(
  graph: string,
  video: Video,
  { base, bounds, ...place }: Place & { base: "yuv420p" | "yuv444p10le" | "yuva444p10le" | "rgba" },
): { graph: string; sheet: Sheet } {
  const { layout, stops, at } = markPath(video, bounds, place);
  const { LW, LH } = layout;
  const [xs, ys] = [stops.map(({ LX }) => LX), stops.map(({ LY }) => LY)];
  const [x, y] = [Math.max(...xs), Math.max(...ys)];
  const width = video.width + x - Math.min(...xs);
  const height = video.height + y - Math.min(...ys);

  const rgb = base === "rgba";
  const [W, H] = [video.width, video.height].map(base === "yuv420p" ? floorEven : (n) => n);
  const cut = `crop=${W}:${H}:${at(({ LX }) => x - LX)}:${at(({ LY }) => y - LY)}:exact=1`;
  // The rings in every plane: overlay scales a tone by ring/128, up to the
  // middle, and multiply128 chroma by ring/32, so a quarter does the same.
  // Filled in once the strip has the picture's matrix, whose conversion would
  // otherwise take them for colours, and at 4:4:4, all remap takes.
  const full = rgb ? "gbrap" : base === "yuv420p" ? "yuv444p" : base;
  const tone = rgb
    ? "format=gbrap"
    : `lut=c0='clip(round((val-16)*255/219),0,255)',format=${full},geq=lum='lum(X,Y)':cb='lum(X,Y)/4':cr='lum(X,Y)/4'`;
  const planes = (mode: string, uv: string, opacity: number) =>
    [mode, rgb ? mode : uv, rgb ? mode : uv]
      .map((m, c) => `c${c}_mode=${m}:c${c}_opacity=${m === "normal" ? 1 : opacity}`)
      .join(":");
  const laid = [
    // In place: a glass graph goes on after its output.
    graph.replace("[out]", `${rgb ? ",format=gbrap" : ""},split[pic][beat]`),
    // The noise moves as a window sliding along the strip, timed by the picture.
    `[2:v]format=gray,${tone},split[strip][size]`,
    `[beat][size]scale=rw:rh:flags=neighbor,format=${full}[time]`,
    `[time][strip]blend=all_mode=normal:all_opacity=0,crop=${LOOP}:ih:'mod(t*${MARK.ringSpeed},${LOOP})':0[window]`,
    `[3:v]format=gray16le[along]`,
    `[4:v]format=gray16le[far]`,
    `[window][along][far]remap,${cut}${full === base ? "" : `,scale=flags=area,format=${base}`}[rings]`,
    `[rings]split[tint][floor]`,
    `[pic][tint]blend=${planes("overlay", "multiply128", MARK.ringBlend)}[tinted]`,
    `[tinted][floor]blend=${planes("grainmerge", "normal", MARK.ringFloor)},format=${base}[out]`,
  ].join(";");
  const corners = stops.map(({ LX, LY }): [number, number] => [x - LX, y - LY]);
  return { graph: laid, sheet: { width, height, x, y, LW, LH, corners } };
}
