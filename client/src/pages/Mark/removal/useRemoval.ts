import { useEffect, useRef, useState } from "react";
import { useErrorMessage } from "@src/hooks/useMessage";
import type { MarkPosition, MarkSize } from "@videotools/core/tools/mark-config";
import { watermarkLayout } from "@videotools/core/tools/mark-graph";

export const REMOVERS = [
  { value: "off", label: "Off" },
  { value: "lama", label: "LaMa" },
  // The frame smoothed first, which wipes thin rings.
  { value: "lama-2x", label: "LaMa-2x" },
  { value: "migan", label: "MI-GAN" },
] as const;
export type Remover = (typeof REMOVERS)[number]["value"];

type Marked = {
  previewUrls: string[];
  // What the renders were asked with.
  request: { frames: { position: MarkPosition }[]; logo: File; size: MarkSize | number } | null;
  loading: boolean;
  shownRender: number;
};

// The hand-drawn box: the logo's and a little more, of the frame's short side.
const BOX_MARGIN = 0.015;

const LOGO_SIDE = 1024;

// The logo without its empty margins, as the tool trims it.
async function logoBounds(logo: File) {
  const url = URL.createObjectURL(logo);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const { naturalWidth, naturalHeight } = image;
    const scale = LOGO_SIDE / Math.max(naturalWidth, naturalHeight);
    const width = Math.max(1, Math.round(naturalWidth * scale));
    const height = Math.max(1, Math.round(naturalHeight * scale));
    const ctx = new OffscreenCanvas(width, height).getContext("2d")!;
    ctx.drawImage(image, 0, 0, width, height);
    const { data } = ctx.getImageData(0, 0, width, height);
    let [left, top, right, bottom] = [width, height, -1, -1];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (data[(y * width + x) * 4 + 3] < 16) continue;
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = y;
      }
    }
    return right < 0 ? { width, height } : { width: right - left + 1, height: bottom - top + 1 };
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function removeMark(
  url: string,
  remover: Remover,
  bounds: { width: number; height: number },
  size: MarkSize | number,
  position: MarkPosition,
  signal: AbortSignal,
) {
  const body = await (await fetch(url, { signal })).blob();
  const frame = await createImageBitmap(body);
  const { LX, LY, LW, LH } = watermarkLayout(frame, bounds, size, position);
  const margin = Math.round(Math.min(frame.width, frame.height) * BOX_MARGIN);
  frame.close();
  const box = [LX - margin, LY - margin, LW + 2 * margin, LH + 2 * margin].map(Math.round);
  const response = await fetch(`/__removal?model=${remover}&box=${box.join()}`, {
    method: "POST",
    body,
    signal,
  });
  if (!response.ok) throw new Error(await response.text());
  return URL.createObjectURL(await response.blob());
}

// The preview's renders with the mark painted out, the shown one first; the
// rest keep the mark until their turn. Dev server only.
export function useRemoval(
  remover: Remover,
  { previewUrls, request, loading, shownRender }: Marked,
) {
  const on = remover !== "off";
  // `of` is the renders these are for: any others show as they are.
  const [cleaned, setCleaned] = useState<{ of: string[]; urls: string[] } | null>(null);
  const [failed, setFailed] = useState<{ of: string[]; error: Error } | null>(null);
  const ready = on && !loading && request !== null && previewUrls.length > 0;

  // Where to start; scrubbing on must not start over.
  const shown = useRef(shownRender);
  useEffect(() => {
    shown.current = shownRender;
  }, [shownRender]);

  useEffect(() => {
    if (!import.meta.env.DEV || !ready) return;
    const { frames, logo, size } = request;
    const stop = new AbortController();
    const urls: string[] = [];
    (async () => {
      const bounds = await logoBounds(logo);
      const first = Math.max(0, shown.current);
      for (let n = 0; n < previewUrls.length; n++) {
        const i = (first + n) % previewUrls.length;
        const url = await removeMark(
          previewUrls[i],
          remover,
          bounds,
          size,
          frames[i].position,
          stop.signal,
        );
        if (stop.signal.aborted) return URL.revokeObjectURL(url);
        urls[i] = url;
        setCleaned({ of: previewUrls, urls: [...urls] });
      }
    })().catch((err: unknown) => {
      if (stop.signal.aborted) return;
      console.error(err);
      setFailed({ of: previewUrls, error: err instanceof Error ? err : new Error(String(err)) });
    });
    return () => {
      stop.abort();
      urls.forEach((url) => URL.revokeObjectURL(url));
      setCleaned(null);
      setFailed(null);
    };
  }, [ready, remover, previewUrls, request]);

  const current = on && cleaned?.of === previewUrls ? cleaned.urls : [];
  const error = on && failed?.of === previewUrls ? failed.error : null;
  useErrorMessage(error);

  return {
    urls: previewUrls.map((url, i) => current[i] ?? url),
    busy: ready && !error && current.filter(Boolean).length < previewUrls.length,
  };
}
