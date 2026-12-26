import { describe, expect, it } from "vitest";
import {
  distances,
  drawRings,
  ringMaps,
  ringReach,
  ringsGraph,
  ringStrip,
} from "../tools/mark-rings.js";

const VIDEO = { width: 1921, height: 1081, duration: 10 };
const bounds = { x: 0, y: 0, width: 300, height: 100 };

// A pill's sides and middle count, not just its round ends.
it("measures how far each point is from a pill, all the way round", () => {
  const [LW, LH, r] = [60, 20, 10];
  const pill = Uint8Array.from({ length: LW * LH }, (_, i) => {
    const [x, y] = [(i % LW) + 0.5, Math.floor(i / LW) + 0.5];
    return Math.hypot(x - Math.max(r, Math.min(LW - r, x)), y - r) <= r ? 255 : 0;
  });
  const width = 100;
  const grid = distances(pill, { width, height: 60, x: 20, y: 20, LW, LH });
  expect(grid[30 * width + 50]).toBe(0);
  for (const x of [30, 40, 50, 60, 70]) expect(grid[10 * width + x]).toBeCloseTo(10);
});

it("measures diagonally from a corner", () => {
  const grid = distances(new Uint8Array(4).fill(255), {
    width: 30,
    height: 20,
    x: 10,
    y: 8,
    LW: 2,
    LH: 2,
  });
  expect(grid[(9 + 4) * 30 + 11 + 3]).toBeCloseTo(5);
});

it("leaves the shape clear and draws lines a period apart, fading but reaching far", () => {
  // Lines 5 px apart: the 4th is at 20, the 400th at 2000.
  const sheet = drawRings(Float32Array.of(0, 20, 22, 200, 2000), 1080);
  expect(sheet[0]).toBe(128);
  expect(sheet[1]).toBeGreaterThan(160);
  expect(sheet[2]).toBeLessThanOrEqual(128);
  expect(sheet[1]).toBeGreaterThan(sheet[3]);
  expect(sheet[3]).toBeGreaterThan(sheet[4]);
  expect(sheet[4]).toBeGreaterThan(130);
});

it("covers no more than its share of the frame, wherever the logo stands", () => {
  const video = { width: 320, height: 200 };
  const shape = new Uint8Array(400).fill(255);
  const covered = (x: number, y: number) => {
    const grid = distances(shape, { ...video, x, y, LW: 20, LH: 20 });
    const reach = ringReach(grid, video, { width: 320, corners: [[0, 0]] }, 0.4);
    const rings = drawRings(grid, 1080, reach);
    grid.forEach((d, i) => d >= reach && expect(rings[i]).toBe(128));
    return grid.filter((d) => d < reach).length / grid.length;
  };
  expect(covered(290, 170)).toBeCloseTo(0.4, 1);
  expect(covered(150, 90)).toBeCloseTo(0.4, 1);
});

it("draws a line as bright wherever it falls between pixels", () => {
  const light = [0, 0.25, 0.5, 0.75].map((phase) => {
    const across = Float32Array.from({ length: 5 }, (_, i) => 18 + i + phase);
    return drawRings(across, 1080).reduce((sum, v) => sum + Math.max(0, v - 128), 0);
  });
  expect(Math.max(...light) / Math.min(...light)).toBeLessThan(1.15);
});

it("runs the same noise along each ring every time, twice over so it loops", () => {
  const { rows, strip } = ringStrip(1080, 100);
  expect(ringStrip(1080, 100).strip).toEqual(strip);
  const width = strip.length / rows;
  // The 4th line, at 20 px.
  const line = strip.subarray(80 * width, 81 * width);
  expect(line.subarray(width / 2)).toEqual(line.subarray(0, width / 2));
  expect(Math.max(...line) - Math.min(...line)).toBeGreaterThan(10);
  const steps = Array.from(line.subarray(1), (tone, i) => Math.abs(tone - line[i]));
  expect(Math.max(...steps)).toBeLessThan(10);
});

it("goes round the logo without a seam", () => {
  const box = { width: 300, height: 200, x: 120, y: 80, LW: 60, LH: 40 };
  const grid = distances(new Uint8Array(60 * 40).fill(255), box);
  const [along] = ringMaps(grid, 1080, 1000, box);
  // 30 px out, a step at a time.
  const ring = Array.from({ length: 720 }, (_, i) => {
    const [cos, sin] = [Math.cos((i * Math.PI) / 360), Math.sin((i * Math.PI) / 360)];
    let r = 0;
    const at = () => Math.floor(100 + r * sin) * 300 + Math.floor(150 + r * cos);
    while (grid[at()] < 30) r += 0.5;
    return along[at()];
  });
  ring.forEach((value, i) => {
    const step = Math.abs(value - ring.at(i - 1)!);
    expect(Math.min(step, 256 - step)).toBeLessThan(6);
  });
});

describe("ringsGraph", () => {
  const route = ["bottom-right", "top-left"] as const;

  it.each(["yuv420p", "yuv444p10le", "yuva444p10le", "rgba"] as const)(
    "ends once in %s, still or shuffled, with no label left over",
    (base) => {
      for (const place of [{}, { route: [...route] }]) {
        const { graph } = ringsGraph("[0:v]split[a][b];[a]null[out];[b]nullsink", VIDEO, {
          base,
          bounds,
          ...place,
        });
        expect(graph.endsWith(`format=${base}[out]`)).toBe(true);
        const labels = graph.match(/\[[a-z]\w*\]/g)!.filter((label) => label !== "[out]");
        for (const label of labels)
          expect([label, labels.filter((l) => l === label).length]).toEqual([label, 2]);
      }
    },
  );

  it("draws a shuffled mark's sheet large enough to follow it", () => {
    const sheet = (place: object) =>
      ringsGraph("[out]", VIDEO, { base: "rgba", bounds, ...place }).sheet;
    expect(sheet({})).toMatchObject({ width: 1921, height: 1081 });
    expect(sheet({ route }).width).toBeGreaterThan(1921);
    expect(sheet({ route }).height).toBeGreaterThan(1081);
  });
});
