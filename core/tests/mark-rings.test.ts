import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MARK } from "../tools/mark-config.js";
import { distances, drawRings, ringReach, ringsGraph } from "../tools/mark-rings.js";

const VIDEO = { width: 1921, height: 1081, duration: 10 };
const bounds = { x: 0, y: 0, width: 300, height: 100 };

// Plain light rings, whatever MARK is tuned to.
const tuned = { ...MARK };
beforeEach(() => {
  Object.assign(MARK, {
    ringLine: 0.75,
    ringGap: 3.25,
    ringSoft: 0.76,
    ringNear: 110,
    ringFar: 30,
  });
  Object.assign(MARK, { ringFallRatio: 0.16, ringAccent: 0, ringStart: 0, ringColour: 0 });
});
afterEach(() => void Object.assign(MARK, tuned));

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

describe("ring variations", () => {
  it("accents every Nth ring, its dark line with it, and no other", () => {
    // Rings 3, 4 and 5, then the dark line outside each.
    const at = Float32Array.of(12, 16, 20, 14, 18, 22);
    const plain = drawRings(at, 1080);
    Object.assign(MARK, { ringAccent: 1, ringEvery: 4 });
    const accented = drawRings(at, 1080);
    expect(accented[1] - 128).toBeGreaterThan(1.8 * (plain[1] - 128));
    expect(128 - accented[4]).toBeGreaterThan(1.8 * (128 - plain[4]));
    for (const i of [0, 2, 3, 5]) expect(Math.abs(accented[i] - plain[i])).toBeLessThanOrEqual(1);
  });

  it("draws dark lines at negative strengths", () => {
    Object.assign(MARK, { ringNear: -110, ringFar: -30 });
    expect(drawRings(Float32Array.of(20), 1080)[0]).toBeLessThan(96);
  });

  it("eases up from the logo to a peak at ringStart, then falls", () => {
    MARK.ringStart = 0.1;
    // Lines at 4 px, halfway, the peak at 108 px, and beyond.
    const sheet = drawRings(Float32Array.of(4, 56, 108, 160, 400), 1080);
    expect(sheet[0]).toBeLessThan(130);
    expect(sheet[1]).toBeGreaterThan(sheet[0]);
    expect(sheet[2]).toBeGreaterThan(sheet[1]);
    expect(sheet[2]).toBeGreaterThan(sheet[3]);
    expect(sheet[3]).toBeGreaterThan(sheet[4]);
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

  it("lays colour-only rings on chroma, or as opposing blue and red, not on brightness", () => {
    const laid = (base: "yuv420p" | "rgba") =>
      ringsGraph("[out]", VIDEO, { base, bounds }).graph.split(";").at(-1);
    expect(laid("yuv420p")).not.toContain("grainextract");
    MARK.ringColour = 1;
    expect(laid("yuv420p")).toMatch(/c0_mode=normal.*c1_mode=grainmerge.*c2_mode=grainextract/);
    expect(laid("rgba")).toMatch(/c1_mode=grainmerge.*c2_mode=grainextract/);
  });

  it("draws a shuffled mark's sheet large enough to follow it", () => {
    const sheet = (place: object) =>
      ringsGraph("[out]", VIDEO, { base: "rgba", bounds, ...place }).sheet;
    expect(sheet({})).toMatchObject({ width: 1921, height: 1081 });
    expect(sheet({ route }).width).toBeGreaterThan(1921);
    expect(sheet({ route }).height).toBeGreaterThan(1081);
  });
});
