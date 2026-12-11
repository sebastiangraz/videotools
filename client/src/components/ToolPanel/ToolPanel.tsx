import { AnimationEvent, MouseEvent, ReactNode, useContext, useEffect, useState } from "react";
import { Progress } from "@base-ui/react/progress";
import { Button } from "@src/components/Button/Button";
import { Tooltip } from "@src/components/Tooltip/Tooltip";
import { Footer } from "@src/components/Footer/Footer";
import type { Tool } from "@src/tools";
import { CommandLine, VerboseNames, type ToolRun } from "@src/hooks/useToolRun";
import { cx } from "@src/helpers";
import form from "@src/form.module.css";
import styles from "./ToolPanel.module.css";

// The frame every tool page fills in: `inputs` (the drop zones) in the first
// container, then the page's options (`children`), the action row (the action
// button, which cancels a run in flight, on the left, `control` on the right),
// the page's `command` while the command line setting shows it (with
// --verbose-names while verbose names are on) and the footer in the second.
// The options must land as direct children of their container — the
// tab-change transition staggers them by position (see the stylesheet) — so
// pages pass a fragment, not a wrapper.
// `blocker` says what is still missing before a run can start (it is the
// action button's tooltip); null = ready.
export const ToolPanel = ({
  tool,
  inputs,
  blocker,
  run,
  onSubmit,
  control,
  command,
  children,
}: {
  tool: Tool;
  inputs: ReactNode;
  blocker: string | null;
  run: ToolRun;
  onSubmit: () => void;
  control?: ReactNode;
  command: string;
  children?: ReactNode;
}) => {
  const { busy, progress } = run;
  const commandLine = useContext(CommandLine);
  const verbose = useContext(VerboseNames);
  // Busy, the button cancels; otherwise it runs unless blocked.
  const blocked = !busy && blocker !== null;

  // The hover swap to "Cancel" waits
  const [cancelArmed, setCancelArmed] = useState(false);
  useEffect(() => {
    if (!busy) return;
    const timer = setTimeout(() => setCancelArmed(true), 400);
    return () => {
      clearTimeout(timer);
      setCancelArmed(false);
    };
  }, [busy]);

  // Busy, the button cancels the run; not on a double click's second click,
  // which would undo the first. Blocked, it stays focusable so its tooltip
  // can show.
  const click = (e: MouseEvent<HTMLButtonElement>) => {
    if (!busy) onSubmit();
    else if (e.detail < 2) run.cancel();
  };

  // Labels stay stacked once shown, so a change fades like Cancel does and
  // the button keeps its width.
  const [labels, setLabels] = useState([tool.actionLabel]);
  if (!labels.includes(tool.actionLabel)) setLabels([...labels, tool.actionLabel]);

  // Clicking while blocked shakes the button. Base UI swallows a disabled
  // button's clicks, so this listens in the capture phase.
  const [shaking, setShaking] = useState(false);
  const shake = () => {
    if (blocked) setShaking(true);
  };
  const shakeEnd = (e: AnimationEvent<HTMLButtonElement>) => {
    if (e.target === e.currentTarget) setShaking(false);
  };

  return (
    <>
      <div className={styles.container}>{inputs}</div>

      <div className={styles.container}>
        {children}

        <div className={styles.actions}>
          <Tooltip
            disabled={!blocked}
            content={blocker}
            side="top"
            render={
              <Button
                onClick={click}
                onClickCapture={shake}
                onAnimationEnd={shakeEnd}
                data-shake={shaking || undefined}
                disabled={blocked}
                focusableWhenDisabled
                className={styles.submit}
              />
            }
          >
            {labels.map((label) => (
              <span
                key={label}
                className={styles.label}
                aria-hidden={label !== tool.actionLabel || undefined}
              >
                {busy && label === tool.actionLabel ? "Processing" : label}
              </span>
            ))}
            {busy && (
              <span className={styles.cancel} data-armed={cancelArmed || undefined}>
                Cancel
              </span>
            )}
            <Progress.Root value={progress} max={1} hidden={!busy} className={styles.progress}>
              <Progress.Indicator className={styles.indicator} />
            </Progress.Root>
          </Tooltip>
          {control}
        </div>

        {commandLine && <Command>{verbose ? `${command} --verbose-names` : command}</Command>}

        <Footer />
      </div>
    </>
  );
};

export const Command = ({ children }: { children: string }) => (
  <div className={styles.command}>
    <div className={styles.commandFill}>
      <span aria-hidden className={cx(form.label, styles.prompt)}>
        &gt;_ TERMINAL
      </span>
      <pre className={styles.commandText}>
        <code>{children}</code>
      </pre>
    </div>
  </div>
);
