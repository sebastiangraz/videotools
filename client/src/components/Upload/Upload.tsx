import { useCallback, useState, ChangeEvent, DragEvent } from "react";
import type { SourceMeta } from "@src/hooks/useVideoSource";
import { FramePreview } from "@src/components/FramePreview/FramePreview";
import { hasFrames } from "@src/sourceFormat";
import { cx, formatBytes, matchesAccept, shortenFilename } from "@src/helpers";
import styles from "./Upload.module.css";

// Longest side the thumbnail is drawn at (px): a few times its on-screen size.
const THUMB_SIDE = 128;

// The first picked file, small, next to its name: its first frame wherever the
// browser decodes one (video, animations, stills), else the file itself for
// what <img> shows and ImageDecoder doesn't (an SVG watermark). Nothing where
// neither can (a format only the server reads).
const UploadThumb = ({ file }: { file: File }) => {
  // The object URL lives exactly as long as the element showing it.
  const show = useCallback(
    (img: HTMLImageElement | null) => {
      if (!img) return;
      const url = URL.createObjectURL(file);
      img.src = url;
      return () => URL.revokeObjectURL(url);
    },
    [file],
  );

  if (hasFrames(file)) {
    return (
      <div className={styles.uploadThumbContainer}>
        <FramePreview
          file={file}
          second={0}
          label="thumbnail"
          className={styles.uploadThumb}
          maxSide={THUMB_SIDE}
        />
      </div>
    );
  }
  if (file.type.startsWith("image/")) {
    return (
      <div className={cx(styles.uploadThumbContainer, styles.uploadThumbImage)}>
        <img ref={show} alt="" className={styles.uploadThumb} />
      </div>
    );
  }
  return null;
};

export const Upload = ({
  accept,
  multiple,
  kinds,
  files,
  onFiles,
  meta,
}: {
  accept: string;
  multiple: boolean;
  kinds: string[];
  files: File[];
  onFiles: (files: File[]) => void;
  meta?: SourceMeta | null;
}) => {
  // Drag enter/leave also fire on the upload's children, so a plain
  // boolean would flicker off mid-drag; the depth only drops to 0 once the
  // drag truly leaves the upload.
  const [dragDepth, setDragDepth] = useState(0);

  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    if (picked.length) onFiles(picked);
  };

  const dragEnter = (e: DragEvent) => {
    e.preventDefault();
    setDragDepth((depth) => depth + 1);
  };

  const dragLeave = () => setDragDepth((depth) => Math.max(0, depth - 1));

  const drop = (e: DragEvent) => {
    e.preventDefault();
    setDragDepth(0);
    const dropped = Array.from(e.dataTransfer.files).filter((f) => matchesAccept(f, accept));
    if (!dropped.length) return;
    onFiles(multiple ? dropped : dropped.slice(0, 1));
  };

  const fileUploaded = files.length > 0;

  return (
    <label
      className={cx(styles.upload, dragDepth > 0 && styles.uploadActive)}
      onDragEnter={dragEnter}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={dragLeave}
      onDrop={drop}
    >
      <input
        aria-label={`choose ${kinds.join(" or ")}`}
        type="file"
        accept={accept}
        multiple={multiple}
        onChange={pick}
        className={styles.uploadInput}
      />
      {fileUploaded ? (
        <>
          <span className={styles.uploadFile}>
            <UploadThumb file={files[0]} />
            <span>{files.length === 1 ? shortenFilename(files[0]) : `${files.length} files`}</span>
          </span>
          <span className={styles.uploadMeta}>
            {formatBytes(files.reduce((sum, f) => sum + f.size, 0))}
            {meta && ` · ${meta.w}×${meta.h}`}
            {meta?.fps && ` · ${Number(meta.fps.toFixed(2))} fps`}
          </span>
        </>
      ) : (
        <span className={styles.uploadLabel}>
          {/* <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 8 8">
            <path
              fill="currentColor"
              d="M4.354 2.356v4.641h-.707v-4.64L1.5 4.502l-.5-.5 3-3 3 3-.5.5z"
            />
          </svg> */}
          <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 8 8">
            <path stroke="currentColor" d="M4 7.822V1.178m2.947 2.947L4 1.178 1.053 4.125" />
          </svg>

          <span>
            choose {kinds.flatMap((kind, i) => [i > 0 && " or ", <b key={kind}>{kind}</b>])}
          </span>
        </span>
      )}
    </label>
  );
};
