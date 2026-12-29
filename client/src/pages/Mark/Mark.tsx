import { useRef, useState, type CSSProperties } from "react";
import { ToolPanel } from "@src/components/ToolPanel/ToolPanel";
import { Upload } from "@src/components/Upload/Upload";
import { FramePreview } from "@src/components/FramePreview/FramePreview";
import { SliderRotary } from "@src/components/SliderRotary/SliderRotary";
import { QUALITY_KNOB } from "@src/components/SliderRotary/presets";
import { Spinner } from "@src/components/Spinner/Spinner";
import { ToggleGroup } from "@src/components/ToggleGroup/ToggleGroup";
import { ToggleGrid } from "@src/components/ToggleGrid/ToggleGrid";
import { useFormatBlocker } from "@src/hooks/useFormatBlocker";
import { useToolRun } from "@src/hooks/useToolRun";
import { useVideoSource } from "@src/hooks/useVideoSource";
import { useMessage, useUndecodableMessage } from "@src/hooks/useMessage";
import { hasFrames, isStillImage, stillFormat } from "@src/sourceFormat";
import { toolById } from "@src/tools";
import {
  aspectRatioOf,
  cliCommand,
  cx,
  formatClock,
  toList,
} from "@src/helpers";
import {
  MARK,
  MARK_POSITIONS,
  MARK_SIZE_RANGE,
  MARK_TUNING,
  POSITIONS,
  markPercent,
  shuffleRoute,
  type MarkPosition,
  type MarkSize,
  type MarkStyle,
  type MarkView,
} from "@videotools/core/tools/mark-config";
import { useMarkPreview, type MarkTuning } from "./useMarkPreview";
import { REMOVERS, useRemoval, type Remover } from "./removal/useRemoval";
import form from "@src/form.module.css";
import styles from "./Mark.module.css";
import { Tooltip } from "@src/components/Tooltip/Tooltip";
import { Popover } from "@src/components/Popover/Popover";
import { useDebugMode } from "@src/hooks/useDebugMode";
import { Switch } from "@src/components/Switch/Switch";

const TOOL = toolById("mark");

// The tool rasterizes an SVG at the size the frame needs; ".svg" is for
// systems that give an SVG no MIME type.
const WATERMARK_ACCEPT = "image/png,image/svg+xml,.svg";

const SIZE_OPTIONS: { value: MarkSize; label: string }[] = [
  { value: "small", label: "Small" },
  { value: "medium", label: "Medium" },
  { value: "large", label: "Large" },
];

const STYLE_OPTIONS: { value: MarkStyle; label: string }[] = [
  { value: "plain", label: "Plain" },
  { value: "glass", label: "Glass" },
  { value: "blur", label: "Blur" },
  { value: "deboss", label: "Deboss" },
  { value: "metal", label: "Metal" },
];

const DEBUG_VIEWS: { value: Exclude<MarkView, "render">; label: string }[] = [
  // displacement red x, green y, olive no shift
  { value: "displacement", label: "Depth map" },
  { value: "clear", label: "Pure glass" },
  { value: "rim", label: "Rim only" },
];

const TUNED = Object.fromEntries(
  Object.keys(MARK_TUNING).map((key) => [key, MARK[key as keyof MarkTuning]]),
) as MarkTuning;
const TUNING_KNOBS = (
  [
    { key: "coreGain", label: "Core gain", step: 1 },
    { key: "thinRefract", label: "Thin refract", step: 0.01 },
    // All the way round, pointing where the light comes from.
    { key: "lightAngle", label: "Light angle", step: 1, unit: "°", sweep: 360 },
    {
      key: "debossLightAngle",
      label: "Deboss light angle",
      step: 1,
      unit: "°",
      sweep: 360,
    },
    {
      key: "metalLightAngle",
      label: "Metal light angle",
      step: 1,
      unit: "°",
      sweep: 360,
    },
    { key: "metalRoughness", label: "Metal roughness", step: 0.01 },
    { key: "metalAmbience", label: "Metal ambience", step: 0.01 },
    { key: "metalSolid", label: "Metal solid", step: 0.01 },
  ] as const
).map(({ key, ...knob }) => {
  const [min, max] = MARK_TUNING[key];
  return { key, unit: "", ...knob, min, max };
});

export const Mark = () => {
  const run = useToolRun(TOOL.value);
  const source = useVideoSource();
  useUndecodableMessage(source.undecodable);
  const formatBlocker = useFormatBlocker(
    source.file,
    { stills: true },
    source.nonSquare,
  );
  const [watermark, setWatermark] = useState<File | null>(null);
  const [styleMode, setStyleMode] = useState<MarkStyle>("glass");
  const [size, setSize] = useState<MarkSize | number>("medium");
  const [position, setPosition] = useState<MarkPosition>("bottom-right");
  // Reshuffled for each export.
  const [shuffle, setShuffle] = useState<MarkPosition[] | null>(null);
  const [fortify, setFortify] = useState(false);
  const [fortifyHelp, setFortifyHelp] = useState(false);
  useMessage({
    excerpt: watermark && fortifyHelp && "Fortify option",
    body: "Adds a subtle layer designed to confuse cheaper watermark removal attacks. Removal attempts often leave a visible smudge instead",
    onDismiss: () => setFortifyHelp(false),
  });
  const [quality, setQuality] = useState<number>(100);
  const [previewZoomed, setPreviewZoomed] = useState(false);
  const debug = useDebugMode();
  const [debugView, setDebugView] = useState<MarkView>("render");
  const [tuning, setTuning] = useState(TUNED);
  const [remover, setRemover] = useState<Remover>("off");
  const removing = debug ? remover : "off";
  const setTuneValue = (key: keyof MarkTuning, value: number) =>
    setTuning((tuned) => ({ ...tuned, [key]: value }));

  const preview = useMarkPreview(
    source.file && hasFrames(source.file) ? source.file : null,
    watermark,
    styleMode,
    size,
    position,
    shuffle,
    debug ? debugView : "render",
    debug ? tuning : TUNED,
    fortify,
    removing !== "off",
  );
  const removal = useRemoval(removing, preview);
  // Off the length the preview's frames land with, so its first round is right.
  const still =
    source.file !== null && isStillImage(source.file) && preview.duration === 0;
  const route = still ? null : shuffle;
  const shuffling = route !== null;
  const previewRef = useRef<HTMLDivElement | null>(null);

  const [markX, markY] = MARK_POSITIONS[preview.shownPosition];

  const lossless =
    source.file !== null && stillFormat(source.file)?.id === "png";
  const aspectRatio = aspectRatioOf(source.meta);
  const zoomLabel = previewZoomed ? "Zoom out" : "Zoom in";
  const watermarkBlocker = watermark ? null : "Upload a watermark";

  const pickPosition = (picked: MarkPosition) => {
    setPosition(picked);
    setShuffle(null);
  };

  const pick = (picked: File[]) => {
    run.clearError();
    source.pick(picked);
  };

  const pickWatermark = ([picked]: File[]) => {
    run.clearError();
    setWatermark(picked);
  };

  const submit = () => {
    if (!source.file || !watermark) return;
    run.start({
      files: [source.file],
      extras: [watermark],
      options: {
        style: styleMode,
        size,
        position,
        route,
        fortify,
        quality,
        tuning: debug ? tuning : null,
      },
      onDone: () => route && setShuffle(shuffleRoute(position)),
    });
  };

  return (
    <ToolPanel
      tool={TOOL}
      inputs={
        <div className={styles.markInputs}>
          <Upload
            {...TOOL.input}
            files={toList(source.file)}
            onFiles={pick}
            meta={source.meta}
          />
          <Upload
            accept={WATERMARK_ACCEPT}
            multiple={false}
            kinds={["watermark"]}
            files={toList(watermark)}
            onFiles={pickWatermark}
          />
        </div>
      }
      blocker={
        source.file ? (formatBlocker ?? watermarkBlocker) : "Upload a file"
      }
      run={run}
      onSubmit={submit}
      control={
        !lossless && (
          <SliderRotary
            label={`Quality ${quality}`}
            value={quality}
            onValueChange={setQuality}
            {...QUALITY_KNOB}
            disabled={run.busy}
          />
        )
      }
      command={cliCommand(TOOL.value, toList(source.file), {
        logo: watermark?.name,
        position,
        size,
        style: styleMode,
        shuffle: shuffling,
        fortify,
        quality,
      })}
    >
      {source.file &&
        hasFrames(source.file) &&
        watermark &&
        !source.undecodable && (
          <>
            <Tooltip
              content={
                preview.frameCount > 1 ? (
                  <span className={styles.markPreviewTooltip}>
                    <span className={styles.markPreviewClock}>
                      {formatClock(preview.shownSecond)} /{" "}
                      {formatClock(Math.round(preview.duration))}
                    </span>
                    {zoomLabel}
                  </span>
                ) : (
                  zoomLabel
                )
              }
              delay={0}
              align="end"
              stretch
              render={
                <div
                  ref={previewRef}
                  className={cx(
                    styles.markPreviewContainer,
                    previewZoomed && styles.markPreviewZoomed,
                  )}
                  onClick={() => setPreviewZoomed((zoomed) => !zoomed)}
                  style={
                    {
                      aspectRatio,
                      "--mark-x": markX,
                      "--mark-y": markY,
                    } as CSSProperties
                  }
                />
              }
            >
              <figure
                aria-label="watermark preview"
                aria-busy={preview.loading || removal.busy}
                className={styles.markPreview}
                style={{ aspectRatio }}
              >
                {removal.urls.map(
                  (url, i) =>
                    url && (
                      <img
                        key={i}
                        src={url}
                        alt={
                          i === preview.shownRender ? "watermarked frame" : ""
                        }
                        className={cx(
                          styles.markPreviewRender,
                          i !== preview.shownRender &&
                            styles.markPreviewFrameHidden,
                        )}
                      />
                    ),
                )}

                <FramePreview
                  file={source.file}
                  second={0}
                  label="first frame"
                  className={styles.markPreviewFrame}
                />
              </figure>
              <div
                className={styles.markPreviewLoading}
                hidden={!preview.loading && !removal.busy}
              >
                <Spinner />
              </div>
              {preview.frameCount > 1 && (
                <div className={styles.markPreviewScrub} aria-hidden="true">
                  {Array.from({ length: preview.frameCount }, (_, i) => (
                    <div
                      key={i}
                      onPointerEnter={() => preview.setScrubIndex(i)}
                    />
                  ))}
                </div>
              )}
            </Tooltip>
            <Popover
              open={debug}
              className={styles.markPreviewDebug}
              anchor={previewRef}
              side="right"
              sideOffset={16}
            >
              <p>debug</p>
              {DEBUG_VIEWS.map(({ value, label }) => (
                <div key={value} className={form.switchRow}>
                  <Switch
                    id={`markDebug-${value}`}
                    checked={debugView === value}
                    onCheckedChange={(on) =>
                      setDebugView(on ? value : "render")
                    }
                    disabled={false}
                  />
                  <label htmlFor={`markDebug-${value}`} className={form.label}>
                    {label}
                  </label>
                </div>
              ))}
              <div className={styles.rotaryRow}>
                {TUNING_KNOBS.map(({ key, label, unit, ...range }) => (
                  <div
                    key={key}
                    onDoubleClick={() => setTuneValue(key, TUNED[key])}
                  >
                    <SliderRotary
                      label={`${label} ${tuning[key]}${unit}`}
                      value={tuning[key]}
                      onValueChange={(value) => setTuneValue(key, value)}
                      {...range}
                      disabled={false}
                      showArc={false}
                      pipCount={0}
                      wheelSteps={Math.round(
                        (range.max - range.min) / range.step,
                      )}
                    />
                  </div>
                ))}
              </div>
              {import.meta.env.DEV && (
                <div
                  className={form.formGroup}
                  style={{ marginTop: "0.75rem" }}
                >
                  <span id="markDebug-removal" className={form.label}>
                    Simulate removal
                  </span>
                  <ToggleGroup
                    labelledBy="markDebug-removal"
                    options={REMOVERS}
                    value={remover}
                    onValueChange={setRemover}
                    disabled={false}
                    size="small"
                  />
                </div>
              )}
            </Popover>
          </>
        )}
      {watermark && (
        <div className={cx(form.horizontal, styles.markControls)}>
          <div className={cx(form.formGroup, styles.markSize)}>
            <span id="markSize" className={form.label}>
              Size
            </span>
            <ToggleGroup
              labelledBy="markSize"
              options={SIZE_OPTIONS}
              value={size}
              onValueChange={setSize}
              field={{
                label: "Custom size",
                value: markPercent(size),
                onValueChange: setSize,
                range: MARK_SIZE_RANGE,
                format: {
                  style: "unit",
                  unit: "percent",
                  maximumFractionDigits: 0,
                },
              }}
              disabled={run.busy}
            />
          </div>
          <div className={cx(form.formGroup, styles.markPosition)}>
            <div className={styles.markPlace}>
              {/* Images can't be shuffled */}
              {still ? (
                <span id="markPosition" className={form.label}>
                  Place
                </span>
              ) : (
                <>
                  <Switch
                    id="markShuffle"
                    checked={shuffling}
                    onCheckedChange={(on) =>
                      setShuffle(on ? shuffleRoute(position) : null)
                    }
                    disabled={run.busy}
                    size="micro"
                  />
                  <label htmlFor="markShuffle" className={form.label}>
                    Shuffle
                  </label>
                </>
              )}
            </div>
            <ToggleGrid
              labelledBy="markPosition"
              options={POSITIONS}
              value={position}
              onValueChange={pickPosition}
              disabled={run.busy}
              shuffling={shuffling}
            />
          </div>
          <div className={cx(form.formGroup, styles.markStyle)}>
            <span id="markStyle" className={form.label}>
              Style
            </span>
            <ToggleGroup
              labelledBy="markStyle"
              options={STYLE_OPTIONS}
              value={styleMode}
              onValueChange={setStyleMode}
              disabled={run.busy}
            />
          </div>
        </div>
      )}
      {watermark && (
        <div className={form.switchRow}>
          <Switch
            id="markFortify"
            checked={fortify}
            onCheckedChange={setFortify}
            disabled={run.busy}
          />
          <label htmlFor="markFortify" className={form.label}>
            Fortify
          </label>
          <button
            type="button"
            className={styles.help}
            aria-label="About Fortify"
            aria-pressed={fortifyHelp}
            onClick={() => setFortifyHelp(!fortifyHelp)}
          >
            ?
          </button>
        </div>
      )}
    </ToolPanel>
  );
};
