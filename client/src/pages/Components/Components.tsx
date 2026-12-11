import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Button } from "@src/components/Button/Button";
import { Page } from "@src/components/Page/Page";
import { Upload } from "@src/components/Upload/Upload";
import { Message } from "@src/components/Message/Message";
import { NumberField } from "@src/components/NumberField/NumberField";
import { Select } from "@src/components/Select/Select";
import { SliderRotary } from "@src/components/SliderRotary/SliderRotary";
import { Switch } from "@src/components/Switch/Switch";
import { ToggleGroup } from "@src/components/ToggleGroup/ToggleGroup";
import { ToggleGrid } from "@src/components/ToggleGrid/ToggleGrid";
import { Tooltip } from "@src/components/Tooltip/Tooltip";
import { Command } from "@src/components/ToolPanel/ToolPanel";
import { ToolIcon } from "@src/Layout";
import { ICONS } from "@src/icons";
import { TOOLS } from "@src/tools";
import { cliCommand } from "@src/helpers";
import form from "@src/form.module.css";
import styles from "./Components.module.css";

const TOGGLE_OPTIONS = [
  { value: "on", label: "On" },
  { value: "off", label: "Off" },
  { value: "auto", label: "Auto" },
];

const OPTIONS = [
  { value: "one", label: "One" },
  { value: "two", label: "Two" },
  { value: "three", label: "Three" },
  { value: "four", label: "Four" },
  { value: "five", label: "Five" },
  { value: "six", label: "Six" },
  { value: "seven", label: "Seven" },
  { value: "eight", label: "Eight" },
  { value: "nine", label: "Nine" },
];

// Scratch page for the shared components (pages/site.ts).
export const Components = () => {
  const [disabled, setDisabled] = useState(false);
  const [message, setMessage] = useState(false);
  const [error, setError] = useState(false);
  const [long, setLong] = useState(false);
  const [longError, setLongError] = useState(false);
  const [micro, setMicro] = useState(false);
  const [option, setOption] = useState("one");
  const [toggle, setToggle] = useState("on");
  const [toggleGrid, setToggleGrid] = useState("one");
  const [number, setNumber] = useState<number | null>(1.5);
  const [slider, setSlider] = useState(50);
  const [centered, setCentered] = useState(0);
  const [files, setFiles] = useState<File[]>([]);

  return (
    <Page title="Components">
      <div className={styles.icons}>
        {TOOLS.map((t) => (
          <ToolIcon key={t.value} icon={ICONS[t.value]} />
        ))}
      </div>
      <Command>{cliCommand("convert", files, { quality: slider })}</Command>

      <div className={styles.switches}>
        <div className={form.switchRow}>
          <Switch id="disabled" checked={disabled} onCheckedChange={setDisabled} disabled={false} />
          <label htmlFor="disabled" className={form.label}>
            Disabled
          </label>
        </div>
        <div className={form.switchRow}>
          <Switch id="message" checked={message} onCheckedChange={setMessage} disabled={disabled} />
          <label htmlFor="message" className={form.label}>
            Message
          </label>
        </div>
        <div className={form.switchRow}>
          <Switch id="error" checked={error} onCheckedChange={setError} disabled={disabled} />
          <label htmlFor="error" className={form.label}>
            Error
          </label>
        </div>
        <div className={form.switchRow}>
          <Switch id="long" checked={long} onCheckedChange={setLong} disabled={disabled} />
          <label htmlFor="long" className={form.label}>
            Long
          </label>
        </div>
        <div className={form.switchRow}>
          <Switch
            id="longError"
            checked={longError}
            onCheckedChange={setLongError}
            disabled={disabled}
          />
          <label htmlFor="longError" className={form.label}>
            Long Error
          </label>
        </div>
        <div className={form.switchRow}>
          <Switch
            id="micro"
            checked={micro}
            onCheckedChange={setMicro}
            disabled={disabled}
            size="micro"
          />
          <label htmlFor="micro" className={form.label}>
            Micro
          </label>
        </div>
      </div>
      {message && <Message excerpt="A message over the title" />}
      {error && <Message kind="error" excerpt="An error over the title" />}
      {long && (
        <Message
          excerpt={
            <>
              A message with{" "}
              <Link to="/$tool" params={{ tool: "convert" }}>
                a link
              </Link>
            </>
          }
          body={
            <>
              Click the message to read the rest. It unfolds over the page, wider and taller than
              the title has room for, and folds back with another click, a click outside or Escape.
              Links work here too, like{" "}
              <Link to="/$tool" params={{ tool: "loop" }}>
                this one to loop
              </Link>
              . A body can run to as many lines as it needs.
              <br />
              <br />
              Continued here on another line.
            </>
          }
        />
      )}
      {longError && (
        <Message
          kind="error"
          excerpt={
            <>
              A message with{" "}
              <Link to="/$tool" params={{ tool: "convert" }}>
                a link
              </Link>
            </>
          }
          body={
            <>
              Click the message to read the rest. It unfolds over the page, wider and taller than
              the title has room for, and folds back with another click, a click outside or Escape.
              Links work here too, like{" "}
              <Link to="/$tool" params={{ tool: "loop" }}>
                this one to loop
              </Link>
              . A body can run to as many lines as it needs.
            </>
          }
        />
      )}

      <Upload accept="*" multiple kinds={["files"]} files={files} onFiles={setFiles} />

      <div className={styles.fields}>
        <div className={form.formGroup}>
          <label htmlFor="select" className={form.label}>
            Select
          </label>
          <Select
            id="select"
            options={OPTIONS.slice(0, 3)}
            value={option}
            onValueChange={setOption}
            disabled={disabled}
          />
        </div>
        <div className={form.formGroup}>
          <span id="toggle-grid" className={form.label}>
            Grid
          </span>
          <ToggleGrid
            labelledBy="toggle-grid"
            value={toggleGrid}
            onValueChange={setToggleGrid}
            disabled={disabled}
            options={OPTIONS.map((option) => option.value)}
          />
        </div>
        <div className={form.formGroup}>
          <label htmlFor="number" className={form.label}>
            Number field
          </label>
          <NumberField
            id="number"
            value={number}
            onValueChange={setNumber}
            min={0}
            step={0.1}
            largeStep={0.5}
            disabled={disabled}
          />
        </div>
      </div>

      <div className={form.horizontal}>
        <div className={form.formGroup}>
          <span id="toggle-group" className={form.label}>
            Toggle group
          </span>
          <ToggleGroup
            labelledBy="toggle-group"
            options={TOGGLE_OPTIONS}
            value={toggle}
            onValueChange={setToggle}
            disabled={disabled}
          />
        </div>
        <div className={form.formGroup}>
          <span id="toggle-group-small" className={form.label}>
            Toggle group small
          </span>
          <ToggleGroup
            labelledBy="toggle-group-small"
            options={TOGGLE_OPTIONS.slice(0, 2)}
            value={toggle}
            onValueChange={setToggle}
            disabled={disabled}
            size="small"
          />
        </div>
      </div>

      <div className={styles.rotaries}>
        <SliderRotary
          label={`Rotary ${slider}`}
          value={slider}
          onValueChange={setSlider}
          min={0}
          max={100}
          step={1}
          disabled={disabled}
          showArc={false}
        />
        <SliderRotary
          label={`With arc ${slider}`}
          value={slider}
          onValueChange={setSlider}
          min={0}
          max={100}
          step={1}
          disabled={disabled}
          pipCount={6}
        />
        <SliderRotary
          label={`Single pip ${slider}`}
          value={slider}
          onValueChange={setSlider}
          min={0}
          max={100}
          step={1}
          disabled={disabled}
          pipCount={10}
          pipActiveStyle="single"
          showArc={false}
        />
        <SliderRotary
          label={`Snake ${slider}`}
          value={slider}
          onValueChange={setSlider}
          min={0}
          max={100}
          step={1}
          disabled={disabled}
          pipCount={10}
          pipActiveStyle="snake"
          pipClickable
        />
        <SliderRotary
          label={`Centered ${centered.toFixed(1)}`}
          value={centered}
          onValueChange={setCentered}
          min={-3}
          max={3}
          step={0.1}
          disabled={disabled}
          centered
        />
        <SliderRotary
          label={`Centered ${centered.toFixed(1)}`}
          value={centered}
          onValueChange={setCentered}
          min={-3}
          max={3}
          step={0.1}
          disabled={disabled}
          centered
          pipCount={7}
          pipActiveStyle="single"
        />
      </div>

      <div className={styles.buttons}>
        <Button disabled={disabled}>Primary</Button>
        <Button variant="secondary" disabled={disabled}>
          Secondary
        </Button>
      </div>

      <div className={form.switchRow}>
        <Tooltip content="Tooltip content" render={<span />}>
          <span className={form.label}>Hover for a tooltip</span>
        </Tooltip>
      </div>
    </Page>
  );
};
