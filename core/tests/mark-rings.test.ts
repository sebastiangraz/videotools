import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { distances, drawRings, greyPng, ringsGraph, ringSheet } from "../tools/mark-rings.js";

const VIDEO = { width: 1921, height: 1081, duration: 10 };
const bounds = { x: 0, y: 0, width: 300, height: 100 };

// A pill's sides and middle count, not just its round ends.
it("hugs a pill all the way round", () => {
  const [sw, sh, r] = [60, 20, 10];
  const pill = Uint8Array.from({ length: sw * sh }, (_, i) => {
    const [x, y] = [(i % sw) + 0.5, Math.floor(i / sw) + 0.5];
    return Math.hypot(x - Math.max(r, Math.min(sw - r, x)), y - r) <= r ? 255 : 0;
  });
  const w = 100;
  const grid = distances(pill, [sw, sh], [w, 60], [20, 20]);
  expect(grid[30 * w + 50]).toBe(0);
  for (const x of [30, 40, 50, 60, 70]) expect(grid[10 * w + x]).toBeCloseTo(10);
});

it("measures how far each point is from the shape", () => {
  const w = 30;
  const grid = distances(new Uint8Array(4).fill(255), [2, 2], [w, 20], [10, 8]);
  expect(grid[8 * w + 10]).toBe(0);
  expect(grid[8 * w + 5]).toBeCloseTo(5);
  expect(grid[(9 + 4) * w + 11 + 3]).toBeCloseTo(5);
});

describe("drawRings", () => {
  const rings = (far: number) =>
    drawRings(
      Float32Array.from({ length: 400 }, (_, d) => d),
      {
        line: 1,
        period: 5,
        near: 100,
        far,
        fall: 40,
      },
    );

  it("leaves the shape clear and draws a line a period apart, fading outwards", () => {
    const sheet = rings(10);
    expect(sheet[0]).toBe(128);
    expect(sheet[5]).toBeGreaterThan(200);
    expect(sheet[7]).toBeLessThanOrEqual(128);
    expect(sheet[5]).toBeGreaterThan(sheet[50]);
    expect(sheet[50]).toBeGreaterThan(sheet[395]);
  });

  it("still reaches the far side of the frame", () => {
    expect(rings(10)[395]).toBeGreaterThan(134);
    expect(rings(0)[395]).toBe(128);
  });
});

it("writes a grey PNG", async () => {
  const png = Buffer.from(await greyPng(Uint8Array.of(1, 2, 3, 4, 5, 6), 3, 2));
  expect(png.subarray(1, 4).toString()).toBe("PNG");
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([3, 2]);
  const at = png.indexOf("IDAT");
  const data = png.subarray(at + 4, at + 4 + png.readUInt32BE(at - 4));
  expect([...inflateSync(data)]).toEqual([0, 1, 2, 3, 0, 4, 5, 6]);
});

describe("ringsGraph", () => {
  const route = ["bottom-right", "top-left"] as const;

  it.each(["yuv420p", "yuv444p10le", "yuva444p10le", "rgba"] as const)(
    "ends once in %s, still or shuffled, with no label left over",
    (base) => {
      for (const place of [{}, { route: [...route] }]) {
        const graph = ringsGraph("[0:v]null[out]", VIDEO, { base, bounds, ...place });
        expect(graph.endsWith(`format=${base}[out]`)).toBe(true);
        const labels = graph.match(/\[[a-z]\w*\]/g)!.filter((label) => label !== "[out]");
        for (const label of labels)
          expect([label, labels.filter((l) => l === label).length]).toEqual([label, 2]);
      }
    },
  );

  it("draws a shuffled mark's sheet large enough to follow it", () => {
    expect(ringSheet(VIDEO, { bounds })).toMatchObject({ width: 1921, height: 1081 });
    const { width, height } = ringSheet(VIDEO, { bounds, route: [...route] });
    expect(width).toBeGreaterThan(1921);
    expect(height).toBeGreaterThan(1081);
  });
});
