import { useState } from "react";
import { ToolPanel } from "@src/components/ToolPanel/ToolPanel";
import { Upload } from "@src/components/Upload/Upload";
import { SliderRotary } from "@src/components/SliderRotary/SliderRotary";
import { useFormatBlocker } from "@src/hooks/useFormatBlocker";
import { useToolRun } from "@src/hooks/useToolRun";
import { useVideoSource } from "@src/hooks/useVideoSource";
import { toolById } from "@src/tools";
import { RANGES } from "@videotools/core/formats";
import { cliCommand, toList } from "@src/helpers";
import form from "@src/form.module.css";

const TOOL = toolById("speed");

function describeSpeed(speed: number): string {
  if (speed === 0) return "0.0x";
  if (speed > 0) return `+${(1 + speed).toFixed(1)}x`;
  return `-${(1 - speed).toFixed(1)}x`;
}

export const Speed = () => {
  const run = useToolRun(TOOL.value);
  const source = useVideoSource();
  const formatBlocker = useFormatBlocker(source.file, {}, source.nonSquare);
  const [speed, setSpeed] = useState<number>(0);
  const [turned, setTurned] = useState(false);

  // Signed speed ratio → playback multiplier: ±1 → 2× faster/slower,
  // ±3 → 4×. Mirrored in core/tools/speed.ts.
  const speedMultiplier = speed >= 0 ? 1 + speed : 1 / (1 - speed);

  const pick = (picked: File[]) => {
    run.clearError();
    source.pick(picked);
  };

  const submit = () => {
    if (!source.file) return;
    run.start({
      files: [source.file],
      options: { speed },
    });
  };

  return (
    <ToolPanel
      tool={{
        ...TOOL,
        actionLabel: !turned ? TOOL.actionLabel : speed < 0 ? "Slow down" : "Speed up",
      }}
      inputs={
        <Upload {...TOOL.input} files={toList(source.file)} onFiles={pick} meta={source.meta} />
      }
      blocker={source.file ? formatBlocker : "Upload a file"}
      run={run}
      onSubmit={submit}
      command={cliCommand(TOOL.value, toList(source.file), { speed })}
    >
      <div className={form.formGroup}>
        <SliderRotary
          label={
            <>
              Speed {describeSpeed(speed)}
              <span style={{ color: "var(--fg-tertiary-solid)", marginLeft: "0.5em" }}>
                {source.duration > 0 && ` ${(source.duration / speedMultiplier).toFixed(1)}s`}
              </span>
            </>
          }
          value={speed}
          onValueChange={(value) => {
            setSpeed(value);
            setTurned(true);
          }}
          min={RANGES.speed[0]}
          max={RANGES.speed[1]}
          step={0.1}
          disabled={run.busy}
          centered
          size="7rem"
          pipActiveStyle="snake"
          pipCount={13}
          pipClickable
        />
      </div>
    </ToolPanel>
  );
};
