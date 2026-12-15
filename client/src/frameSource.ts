import {
  fileFormat,
  isAnimatedImage,
  isStillImage,
  mp4FrameCount,
  stillFormat,
} from "./sourceFormat";

export interface Frame {
  image: CanvasImageSource;
  width: number;
  height: number;
  close(): void;
}

export interface FrameSource {
  // Seconds; 0 = unknown (or a still).
  duration(): Promise<number>;
  // Past the end: the last frame.
  frameAt(second: number): Promise<Frame>;
  // Videos only (VideoFrame can tell).
  nonSquare?(): boolean;
  // null = unknown (a container other than MP4/MOV).
  frameCount?(): Promise<number | null>;
  close(): void;
}

// Held until ready: Chrome can collect a detached video once it idles (loaded,
// paused), and the frame callback the wait needs goes with it.
const opening = new Set<HTMLVideoElement>();

// Detached <video>; the browser clamps out-of-range seeks to the clip length.
const openVideo = async (file: File): Promise<FrameSource> => {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  const close = () => {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  };
  opening.add(video);
  try {
    // Ready at the first frame shown: Safari can fire loadeddata before it has
    // one to draw (a blank first frame). Without video there is none to wait for.
    await new Promise<void>((resolve, reject) => {
      video.addEventListener(
        "loadeddata",
        () => {
          if (!video.videoWidth) resolve();
        },
        { once: true },
      );
      video.addEventListener(
        "error",
        () => reject(new Error("The browser can't decode this file")),
        { once: true },
      );
      video.src = url;
      // Asked for at once: Chrome and Firefox call back only for a later frame.
      video.requestVideoFrameCallback(() => resolve());
    });
  } catch (err) {
    close();
    throw err;
  } finally {
    opening.delete(video);
  }
  return {
    duration: async () => (Number.isFinite(video.duration) ? video.duration : 0),
    frameAt: async (second) => {
      // Seeks never land after an error.
      if (video.error) throw new Error("The browser can't decode this file");
      if (video.currentTime !== second) video.currentTime = second;
      // May be an earlier call's seek; nothing to draw until it lands.
      if (video.seeking) {
        await new Promise((resolve, reject) => {
          video.addEventListener("seeked", resolve, { once: true });
          video.addEventListener("error", reject, { once: true });
        });
      }
      return {
        image: video,
        width: video.videoWidth,
        height: video.videoHeight,
        close: () => {},
      };
    },
    nonSquare: () => {
      try {
        const frame = new VideoFrame(video);
        const stored = frame.visibleRect;
        frame.close();
        return !!stored && stored.width * video.videoHeight !== video.videoWidth * stored.height;
      } catch {
        return false;
      }
    },
    frameCount: () => mp4FrameCount(file),
    close,
  };
};

// Stills and animations alike. A frame carries the EXIF orientation, which
// drawImage applies (and displayWidth/Height include), as ffmpeg does.
const openImage = async (file: File): Promise<FrameSource> => {
  // Dropped files can come without a type.
  const type = (stillFormat(file) ?? fileFormat(file))?.mime ?? file.type;
  const decoder = new ImageDecoder({ data: file.stream(), type });
  // The frame count is final only after `completed`, and exists only after
  // `tracks.ready`.
  await Promise.all([decoder.completed, decoder.tracks.ready]);
  const track = decoder.tracks.selectedTrack;
  const count = track?.frameCount ?? 0;
  if (!count) {
    decoder.close();
    throw new Error("No frames");
  }

  // Frame end times (s). GIF delays vary per frame, so this needs a lazy pass
  // over every frame. Summed durations: Safari stamps every frame at 0.
  let ends: Promise<number[]> | undefined;
  const frameEnds = () =>
    (ends ??= (async () => {
      const times: number[] = [];
      let end = 0;
      for (let i = 0; i < count; i++) {
        const { image } = await decoder.decode({ frameIndex: i });
        end += image.duration ?? 0;
        times.push(end / 1e6);
        image.close();
      }
      return times;
    })());

  return {
    duration: async () => (track?.animated ? (await frameEnds())[count - 1] : 0),
    frameCount: async () => count,
    frameAt: async (second) => {
      let frameIndex = 0;
      if (second > 0 && count > 1) {
        const found = (await frameEnds()).findIndex((end) => end > second);
        frameIndex = found < 0 ? count - 1 : found;
      }
      const { image } = await decoder.decode({ frameIndex });
      return {
        image,
        width: image.displayWidth,
        height: image.displayHeight,
        close: () => image.close(),
      };
    },
    close: () => decoder.close(),
  };
};

// Rejects when the browser can't decode the file (or has no ImageDecoder).
export const openFrameSource = async (file: File): Promise<FrameSource> =>
  isStillImage(file) || isAnimatedImage(file) ? openImage(file) : openVideo(file);
