import { afterEach, describe, expect, it, vi } from "vitest";
import type { FFmpeg } from "../ffmpeg.js";
import type { Render } from "../encode/render.js";
import { encodeMov, encoderThreads, PRORES_MB, X264_MB } from "../encode/video.js";

const engine = { heap: 3.4 * 2 ** 30 } as FFmpeg;
const frames = (width: number, height: number, held?: number) =>
  ({ width, height, held }) as Render;

describe("encoderThreads", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("leaves a native run to the encoder", () => {
    expect(encoderThreads({ heap: null } as FFmpeg, frames(3840, 2160), X264_MB)).toEqual([]);
  });

  it("gives small frames x264's own count and large ones what the heap fits", () => {
    vi.stubGlobal("navigator", { hardwareConcurrency: 32 });
    expect(encoderThreads(engine, frames(1920, 1080), X264_MB)).toEqual(["-threads", "48"]);
    expect(encoderThreads(engine, frames(3840, 2160), X264_MB)).toEqual(["-threads", "11"]);
  });

  it("makes room for what the graph buffers", () => {
    vi.stubGlobal("navigator", { hardwareConcurrency: 32 });
    expect(encoderThreads(engine, frames(3840, 2160, 1.2e9), X264_MB)).toEqual(["-threads", "2"]);
  });

  it("gives ProRes with alpha far fewer threads at 4K", () => {
    vi.stubGlobal("navigator", { hardwareConcurrency: 32 });
    const uhd = frames(3840, 2160);
    expect(encoderThreads(engine, uhd, PRORES_MB.yuv444p10le)).toEqual(["-threads", "31"]);
    expect(encoderThreads(engine, uhd, PRORES_MB.yuva444p10le)).toEqual(["-threads", "7"]);
  });

  it("refuses frames no thread count fits", () => {
    expect(() => encoderThreads(engine, frames(7680, 4320), X264_MB)).toThrow(/too large/);
  });
});

describe("encodeMov", () => {
  it("keeps a ProRes source ProRes, with its alpha", async () => {
    const runFFmpeg = vi.fn();
    const render = {
      inputArgs: ["-i", "input.mov"],
      keepAudio: false,
      source: { profile: { codec: "prores", pixFmt: "yuva444p12le" } },
    } as Render;
    await encodeMov({ runFFmpeg } as unknown as FFmpeg, render, {
      outputFile: "output.mov",
      quality: 90,
      cap: null,
    });
    expect(runFFmpeg.mock.calls[0][0]).toEqual(
      expect.arrayContaining(["prores_ks", "4444", "yuva444p10le"]),
    );
  });
});
