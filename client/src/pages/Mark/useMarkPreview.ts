import { useEffect, useMemo, useRef, useState } from "react";
import { openFrameSource, type Frame, type FrameSource } from "@src/frameSource";
import { runEngine } from "@src/engine";
import { useErrorMessage } from "@src/hooks/useMessage";
import {
  markStays,
  type MARK_TUNING,
  type MarkPosition,
  type MarkSize,
  type MarkStyle,
  type MarkView,
} from "@videotools/core/tools/mark-config";

export type MarkTuning = Record<keyof typeof MARK_TUNING, number>;
// Where the mark is `progress` (0 to 1) through a clip of `stays`.
const stopAt = (route: MarkPosition[], stays: number, progress: number) =>
  route[Math.floor(progress * stays) % route.length];

// The engine renders the preview with the real ffmpeg graph. Mark geometry is
// relative to the frame, so a downscaled frame previews the same.
const PREVIEW_MAX_WIDTH = 1280;

export const SCRUB_FRAMES = 7;

// Looks whose renders are kept, the oldest dropped first: each holds a set.
const CACHED_LOOKS = 20;

// 0, 1/n, 2/n… of the clip: the end itself rarely seeks to a drawable frame.
export const scrubTimes = (duration: number): number[] => {
  const count = duration > 0 ? SCRUB_FRAMES : 1;
  return Array.from({ length: count }, (_, i) => (duration * i) / count);
};

// The simulated removal needs what a remover gets: the rings at their real size.
const REMOVAL_MAX_WIDTH = 1920;

const grabFrame = ({ image, width, height }: Frame, maxWidth: number) =>
  new Promise<Blob | null>((resolve) => {
    if (!width || !height) return resolve(null);
    const scale = Math.min(1, maxWidth / width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return resolve(null);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(resolve, "image/jpeg", 0.9);
  });

// Renders are only good for the code that made them, which a dev edit changes.
let code = {};
import.meta.hot?.on("vite:beforeUpdate", () => (code = {}));

export function useMarkPreview(
  source: File | null,
  watermark: File | null,
  styleMode: MarkStyle,
  size: MarkSize | number,
  position: MarkPosition,
  route: MarkPosition[] | null,
  view: MarkView,
  tuning: MarkTuning,
  fortify: boolean,
  removal: boolean,
) {
  const maxWidth = removal ? REMOVAL_MAX_WIDTH : PREVIEW_MAX_WIDTH;
  const [frameBlobs, setFrameBlobs] = useState<Blob[]>([]);
  // The width limit the frames were grabbed at: a new one waits for new frames.
  const [grabbedAt, setGrabbedAt] = useState(maxWidth);
  const [duration, setDuration] = useState(0);
  const [previewUrls, setPreviewUrls] = useState<string[]>([]);
  const [scrubIndex, setScrubIndex] = useState(0);
  // The last round to finish, landed or failed.
  const [settled, setSettled] = useState<{ request: object; error: Error | null } | null>(null);
  const [failedSource, setFailedSource] = useState<File | null>(null);

  // A new source starts over: none of the last one's frames, length or renders.
  const [shownSource, setShownSource] = useState(source);
  if (shownSource !== source) {
    setShownSource(source);
    setFrameBlobs([]);
    setDuration(0);
    setPreviewUrls([]);
    setScrubIndex(0);
  }

  // Renders by look, for these frames under this watermark and code.
  const [cache, setCache] = useState(() => ({
    frameBlobs,
    watermark,
    code,
    renders: new Map<string, Blob[]>(),
  }));
  if (cache.frameBlobs !== frameBlobs || cache.watermark !== watermark || cache.code !== code) {
    setCache({ frameBlobs, watermark, code, renders: new Map() });
  }

  const stays = route ? markStays(duration) : 1;

  // New whenever an input changes: loading until a round for it settles.
  const request = useMemo(
    () =>
      frameBlobs.length > 0 && grabbedAt === maxWidth && watermark
        ? {
            frames: frameBlobs.map((image, n) => ({
              image,
              position: stopAt(route ?? [position], stays, n / frameBlobs.length),
            })),
            logo: watermark,
            style: styleMode,
            size,
            view,
            tuning,
            fortify,
          }
        : null,
    [
      frameBlobs,
      grabbedAt,
      maxWidth,
      watermark,
      styleMode,
      size,
      position,
      route,
      stays,
      view,
      tuning,
      fortify,
    ],
  );

  useEffect(() => () => previewUrls.forEach((url) => URL.revokeObjectURL(url)), [previewUrls]);

  // Swap in all renders at once so scrubbing never mixes old and new. Rounds
  // run one at a time and to their end, the latest inputs next: a turned dial
  // would otherwise start rounds faster than stopped ones give their memory back.
  const rounds = useRef(Promise.resolve());
  useEffect(() => {
    if (!request) return;
    const look = JSON.stringify(request, (_, value) => (value instanceof Blob ? undefined : value));
    const show = (renders: Blob[]) => {
      setPreviewUrls(renders.map((render) => URL.createObjectURL(render)));
      setSettled({ request, error: null });
    };
    const cached = cache.renders.get(look);
    if (cached) return show(cached);
    let stale = false;
    rounds.current = rounds.current.then(async () => {
      if (stale) return;
      try {
        // A round passed over still lands here, maybe while this one waited.
        const renders = cache.renders.get(look) ?? (await runEngine({ preview: request }));
        cache.renders.set(look, renders);
        if (cache.renders.size > CACHED_LOOKS)
          cache.renders.delete(cache.renders.keys().next().value!);
        if (stale) return;
        show(renders);
      } catch (err: unknown) {
        if (stale) return;
        console.error(err);
        setSettled({ request, error: err instanceof Error ? err : new Error(String(err)) });
      }
    });
    return () => {
      stale = true;
    };
  }, [request, cache.renders]);

  // Its own frame source, so its seeking never shows in the bare frame.
  useEffect(() => {
    if (!source) return;
    let cancelled = false;
    let frames: FrameSource | undefined;
    (async () => {
      frames = await openFrameSource(source);
      if (cancelled) return;
      const duration = await frames.duration();
      const blobs: Blob[] = [];
      for (const second of scrubTimes(duration)) {
        const frame = await frames.frameAt(second);
        const blob = await grabFrame(frame, maxWidth);
        frame.close();
        if (cancelled) return;
        if (blob) blobs.push(blob);
      }
      if (blobs.length === 0) throw new Error("No frame to grab");
      setFrameBlobs(blobs);
      setGrabbedAt(maxWidth);
      setDuration(duration);
    })()
      .catch(() => {
        if (!cancelled) setFailedSource(source);
      })
      .finally(() => frames?.close());
    return () => {
      cancelled = true;
    };
  }, [source, maxWidth]);

  // Only for the current inputs; a round for new ones clears it. The engine
  // is the first to read the watermark, so this is where a bad one shows.
  const previewError = (settled?.request === request && settled.error) || null;
  useErrorMessage(previewError);

  // -1 = no set yet (the bare frame shows).
  const shownRender = previewUrls[scrubIndex] ? scrubIndex : previewUrls.findIndex(Boolean);

  return {
    // For the simulated removal.
    request,
    frameCount: frameBlobs.length,
    duration,
    previewUrls,
    shownRender,
    shownSecond: (duration * Math.max(0, shownRender)) / (frameBlobs.length || 1),
    shownPosition:
      shownRender < 0
        ? position
        : stopAt(route ?? [position], stays, shownRender / frameBlobs.length),
    loading:
      source !== null &&
      watermark !== null &&
      failedSource !== source &&
      settled?.request !== request,
    setScrubIndex,
  };
}
