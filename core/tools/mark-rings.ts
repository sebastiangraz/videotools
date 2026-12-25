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

const NEUTRAL = 128;
const FAR = 1e20;

// Squared distances along one row or column, in place: the lower envelope of a
// parabola on every point (Felzenszwalb & Huttenlocher).
function sweep(
  grid: Float32Array,
  from: number,
  step: number,
  n: number,
  f: Float64Array,
  v: Uint32Array,
  z: Float64Array,
) {
  for (let q = 0; q < n; q++) f[q] = grid[from + q * step];
  let k = 0;
  v[0] = 0;
  z[0] = -Infinity;
  z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    let s: number;
    do {
      const r = v[k];
      s = (f[q] - f[r] + q * q - r * r) / (q - r) / 2;
    } while (s <= z[k] && --k > -1);
    k += 1;
    v[k] = q;
    z[k] = s;
    z[k + 1] = Infinity;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k += 1;
    const r = v[k];
    grid[from + q * step] = f[r] + (q - r) ** 2;
  }
}

// How far each point of a w×h sheet is from the shape, 0 inside it: the shape's
// alpha, sw×sh, with its corner at x, y. Edge pixels count by their cover.
export function distances(
  shape: Uint8Array,
  [sw, sh]: [number, number],
  [w, h]: [number, number],
  [x, y]: [number, number],
): Float32Array {
  const grid = new Float32Array(w * h).fill(FAR);
  for (let j = 0; j < sh; j++)
    for (let i = 0; i < sw; i++) {
      const cover = shape[j * sw + i] / 255;
      if (cover > 0.02) grid[(y + j) * w + x + i] = Math.max(0, 0.5 - cover) ** 2;
    }
  const n = Math.max(w, h);
  const scratch = [new Float64Array(n), new Uint32Array(n), new Float64Array(n + 1)] as const;
  for (let i = 0; i < w; i++) sweep(grid, i, w, h, ...scratch);
  for (let j = 0; j < h; j++) sweep(grid, j * w, 1, w, ...scratch);
  return grid.map(Math.sqrt);
}

// The rings as light and dark around grey: a thin line every `period` px out
// from the shape, a fainter dark one along its outside so it shows on white
// too, both fading from `near` to `far` (out of 255) over `fall` px.
export function drawRings(
  distance: Float32Array,
  {
    line,
    period,
    near,
    far,
    fall,
  }: { line: number; period: number; near: number; far: number; fall: number },
): Uint8Array {
  // A pixel's share under a line `off` px from its middle.
  const cover = (off: number) =>
    Math.max(0, Math.min(off + 0.5, line / 2) - Math.max(off - 0.5, -line / 2));
  const nearest = (d: number) => d - period * Math.max(1, Math.round(d / period));
  const sheet = new Uint8Array(distance.length);
  distance.forEach((d, i) => {
    const strength = far + (near - far) * Math.exp(-d / fall);
    const ink = d <= 0 ? 0 : cover(nearest(d)) - 0.6 * cover(nearest(d - line - 0.25));
    sheet[i] = Math.max(1, Math.min(255, Math.round(NEUTRAL + strength * ink)));
  });
  return sheet;
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});

// A grey PNG: the WebAssembly ffmpeg reads no raw pictures.
export async function greyPng(pixels: Uint8Array, w: number, h: number): Promise<Uint8Array> {
  const rows = new Uint8Array((w + 1) * h);
  for (let j = 0; j < h; j++) rows.set(pixels.subarray(j * w, (j + 1) * w), j * (w + 1) + 1);
  const packed = new Response(
    new Blob([rows]).stream().pipeThrough(new CompressionStream("deflate")),
  );
  const chunk = (type: string, data: Uint8Array) => {
    const bytes = new Uint8Array(data.length + 12);
    const view = new DataView(bytes.buffer);
    view.setUint32(0, data.length);
    bytes.set(new TextEncoder().encode(type), 4);
    bytes.set(data, 8);
    let crc = 0xffffffff;
    for (const byte of bytes.subarray(4, data.length + 8))
      crc = CRC[(crc ^ byte) & 255] ^ (crc >>> 8);
    view.setUint32(data.length + 8, ~crc >>> 0);
    return bytes;
  };
  const header = new Uint8Array(13);
  new DataView(header.buffer).setUint32(0, w);
  new DataView(header.buffer).setUint32(4, h);
  header[8] = 8;
  const parts = [
    Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
    chunk("IHDR", header),
    chunk("IDAT", new Uint8Array(await packed.arrayBuffer())),
    chunk("IEND", new Uint8Array()),
  ];
  const png = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const part of parts) {
    png.set(part, at);
    at += part.length;
  }
  return png;
}

// The sheet the rings are drawn on: the frame, and for a shuffled mark as much
// more as slides it under every stop. `x`, `y`: the logo's corner on it.
export function ringSheet(video: Video, { bounds, ...place }: Place) {
  const { layout, stops, rotating, at } = markPath(video, bounds, place);
  const all = rotating ? stops : [layout];
  const [x, y] = [Math.max(...all.map((s) => s.LX)), Math.max(...all.map((s) => s.LY))];
  return {
    x,
    y,
    LW: layout.LW,
    LH: layout.LH,
    width: video.width + x - Math.min(...all.map((s) => s.LX)),
    height: video.height + y - Math.min(...all.map((s) => s.LY)),
    crop: [at(({ LX }) => x - LX), at(({ LY }) => y - LY)],
    rotating,
  };
}

// Draws the logo's rings over the whole frame, as a PNG for ringsGraph.
export async function writeRings(
  ff: FFmpeg,
  workDir: string,
  logoPng: string,
  video: Video,
  place: Place,
): Promise<string> {
  const { bounds } = place;
  const { x, y, LW, LH, width, height } = ringSheet(video, place);
  const side = Math.min(video.width, video.height);
  const raw = path.join(workDir, "shape.raw");
  await ff.runFFmpeg([
    "-y",
    "-i",
    logoPng,
    "-vf",
    `format=rgba,crop=${bounds.width}:${bounds.height}:${bounds.x}:${bounds.y},alphaextract,format=gray,scale=${LW}:${LH}:flags=area`,
    "-frames:v",
    "1",
    "-f",
    "rawvideo",
    raw,
  ]);
  const shape = await fs.readFile(raw);
  const scale = Math.max(1, side / 1080);
  const sheet = drawRings(distances(shape, [LW, LH], [width, height], [x, y]), {
    line: MARK.ringLine * scale,
    period: (MARK.ringLine + MARK.ringGap) * scale,
    near: MARK.ringNear,
    far: MARK.ringFar,
    fall: side * MARK.ringFallRatio,
  });
  const file = path.join(workDir, "rings.png");
  await fs.writeFile(file, await greyPng(sheet, width, height));
  return file;
}

// Appended to a finished mark graph: input [2], the rings, laid on the luma
// alone (an RGBA base's three colours). Still, but for following the mark.
export function ringsGraph(
  graph: string,
  video: Video,
  { base, ...place }: Place & { base: "yuv420p" | "yuv444p10le" | "yuva444p10le" | "rgba" },
): string {
  const rgb = base === "rgba";
  const [W, H] =
    base === "yuv420p"
      ? [floorEven(video.width), floorEven(video.height)]
      : [video.width, video.height];
  const { crop, rotating, width, height } = ringSheet(video, place);
  const merge = (rgb ? [0, 1, 2] : [0]).map((c) => `c${c}_mode=grainmerge`).join(":");
  const sheet = rgb
    ? "format=gbrap"
    : `lut=c0='clip(round((val-16)*255/219),0,255)',format=${base}`;
  const cut = `crop=${W}:${H}:${crop.join(":")}:exact=1`;
  return [
    graph.replace("[out]", "[ringless]"),
    // Following a moving mark takes a sheet per frame, timed by the picture.
    ...(rotating
      ? [
          `[ringless]split[ringpic][ringbeat]`,
          `[ringbeat]scale=${width}:${height}:flags=neighbor,format=gray[ringtime]`,
          `[2:v]format=gray[ringsheet]`,
          `[ringtime][ringsheet]blend=all_mode=normal:all_opacity=0,${cut},${sheet}[rings]`,
        ]
      : [`[ringless]null[ringpic]`, `[2:v]format=gray,${cut},${sheet}[rings]`]),
    `[ringpic]${rgb ? "format=gbrap" : "null"}[ringunder]`,
    `[ringunder][rings]blend=${merge},format=${base}[out]`,
  ].join(";");
}
