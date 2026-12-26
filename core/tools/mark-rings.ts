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

// The rings as light and dark around grey (128), for a frame `side` px at its
// shorter and out to `reach` px: a thin line every `period` px out from the shape, a fainter dark
// one along its outside so it shows on white too, both fading outwards.
export function drawRings(distance: Float32Array, side: number, reach = Infinity): Uint8Array {
  const { ringLine, ringGap, ringSoft, ringNear, ringFar, ringFallRatio } = MARK;
  const { ringAccent, ringEvery, ringStart } = MARK;
  const scale = Math.max(1, side / 1080);
  const soft = ringSoft * scale;
  // Whole pixels, so a straight side's lines all fall on them alike.
  const period = Math.round((ringLine + ringGap) * scale);
  const peak = ringLine / (ringSoft * Math.sqrt(2 * Math.PI));
  // The line nearest `d` of those `every` px apart, a Gaussian across: as
  // bright wherever it falls between pixels, where a hard edge flickers.
  const nearest = (d: number, every: number) => {
    const off = d - every * Math.max(1, Math.round(d / every));
    return peak * Math.exp(-((off / soft) ** 2) / 2);
  };
  // Accents are lines laid over every `ringEvery`th.
  const line = (d: number) => nearest(d, period) + ringAccent * nearest(d, period * ringEvery);
  const ease = (t: number) => {
    const s = Math.max(0, Math.min(1, t));
    return s * s * (3 - 2 * s);
  };
  const start = side * ringStart;
  const sheet = new Uint8Array(distance.length).fill(128);
  distance.forEach((d, i) => {
    if (d <= 0) return;
    const fall = Math.exp(-Math.max(0, d - start) / (side * ringFallRatio));
    const strength = (ringFar + (ringNear - ringFar) * fall) * ease(d / start);
    const ramp = ease(2 * (1 - d / reach));
    const ink = line(d) - 0.6 * line(d - 2.5 * soft);
    sheet[i] = Math.max(1, Math.min(255, Math.round(128 + strength * ramp * ink)));
  });
  return sheet;
}

// Draws the logo's rings over the sheet, as an image for ringsGraph.
export async function writeRings(
  ff: FFmpeg,
  workDir: string,
  logoPng: string,
  video: Video,
  { width: w, height: h, x, y }: Bounds,
  sheet: Sheet,
): Promise<string> {
  const raw = path.join(workDir, "shape.raw");
  const alpha = `format=rgba,crop=${w}:${h}:${x}:${y},alphaextract,format=gray,scale=${sheet.LW}:${sheet.LH}:flags=area`;
  await ff.runFFmpeg(["-y", "-i", logoPng, "-vf", alpha, "-frames:v", "1", "-f", "rawvideo", raw]);
  const shape = await fs.readFile(raw);
  const distance = distances(shape, sheet);
  const reach = ringReach(distance, video, sheet);
  const rings = drawRings(distance, Math.min(video.width, video.height), reach);
  const file = path.join(workDir, "rings.pgm");
  const header = new TextEncoder().encode(`P5 ${sheet.width} ${sheet.height} 255\n`);
  const image = new Uint8Array(header.length + rings.length);
  image.set(header);
  image.set(rings, header.length);
  await fs.writeFile(file, image);
  return file;
}

// Appended to a finished mark graph: input [2], the rings, lighting and shading
// the picture in its own colours. Still, but for following the mark:
// their sheet is the frame, and for a shuffled mark as much more as slides it
// under every stop.
export function ringsGraph(
  graph: string,
  video: Video,
  { base, bounds, ...place }: Place & { base: "yuv420p" | "yuv444p10le" | "yuva444p10le" | "rgba" },
): { graph: string; sheet: Sheet } {
  const { layout, stops, rotating, at } = markPath(video, bounds, place);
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
  // Filled in once the sheet has the picture's matrix, whose conversion would
  // otherwise take them for colours. Both steps rounded: either cuts grey to
  // 127 otherwise, which darkens the whole frame.
  const chroma = `round(lum(X/SW+(1/SW-1)/2,Y/SH+(1/SH-1)/2)/4)`;
  const tone = rgb
    ? "format=gbrap"
    : `lut=c0='clip(round((val-16)*255/219),0,255)',scale=flags=accurate_rnd,format=${base},geq=lum='round(lum(X,Y))':cb='${chroma}':cr='${chroma}'`;
  const { ringBlend, ringFloor, ringColour } = MARK;
  const planes = (...each: [mode: string, opacity: number][]) =>
    each.map(([mode, opacity], c) => `c${c}_mode=${mode}:c${c}_opacity=${opacity}`).join(":");
  const light = 1 - ringColour;
  const tint: [string, number] = rgb ? ["overlay", ringBlend * light] : ["multiply128", ringBlend];
  // Laid on Y, Cb and Cr, or on G, B and R in the proportions such a shift of Cb
  // and Cr has there (BT.709). Blue up with red down hardly moves green, which
  // the eye takes most brightness from.
  const colour = (ringBlend + ringFloor) * ringColour;
  const laidOn = (
    rgb
      ? [0.15, 1, -0.84].map((shift) => light * ringFloor + shift * colour)
      : [light * ringFloor, colour, -colour]
  ).map((by): [string, number] =>
    by ? [by < 0 ? "grainextract" : "grainmerge", Math.min(1, Math.abs(by))] : ["normal", 1],
  );
  const laid = [
    // In place: a glass graph goes on after its output.
    graph.replace(
      "[out]",
      `${rgb ? ",format=gbrap" : ""}${rotating ? ",split[pic][beat]" : "[pic]"}`,
    ),
    // Following a moving mark takes a sheet per frame, timed by the picture.
    ...(rotating
      ? [
          `[beat]scale=${width}:${height}:flags=neighbor,format=${rgb ? "gbrap" : base}[time]`,
          `[2:v]format=gray,${tone}[sheet]`,
          `[time][sheet]blend=all_mode=normal:all_opacity=0,${cut}[rings]`,
        ]
      : [`[2:v]format=gray,${cut},${tone}[rings]`]),
    `[rings]split[tint][floor]`,
    `[pic][tint]blend=${planes(["overlay", ringBlend * light], tint, tint)}[tinted]`,
    // Chroma is laid on around the middle, not a quarter of it.
    ...(ringColour && !rgb ? [`[floor]lut=c0=val:c1=val*4:c2=val*4[hue]`] : []),
    `[tinted][${ringColour && !rgb ? "hue" : "floor"}]blend=${planes(...laidOn)},format=${base}[out]`,
  ].join(";");
  const corners = stops.map(({ LX, LY }): [number, number] => [x - LX, y - LY]);
  return { graph: laid, sheet: { width, height, x, y, LW, LH, corners } };
}
