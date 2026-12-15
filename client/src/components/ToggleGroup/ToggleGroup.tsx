import { NumberField } from "@base-ui/react/number-field";
import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup as BaseToggleGroup } from "@base-ui/react/toggle-group";
import type { CSSProperties } from "react";
import styles from "./ToggleGroup.module.css";

type Option<T> = { value: T; label: string };

// Single-choice segmented control that always keeps one item pressed; with `toggle` (exactly two options), pressing the active item selects the other. A `field` is a last item to type a number in, pressed while `value` is a number.
export const ToggleGroup = <T extends string>({
  options,
  toggle,
  value,
  onValueChange,
  field,
  disabled,
  labelledBy,
  size = "default",
}: (
  | { options: readonly Option<T>[]; toggle?: false }
  | { options: readonly [Option<T>, Option<T>]; toggle: true }
) & {
  value: T | number;
  onValueChange: (value: T) => void;
  field?: {
    label: string;
    value: number;
    onValueChange: (value: number) => void;
    range: readonly [number, number];
    format: Intl.NumberFormatOptions;
  };
  disabled: boolean;
  labelledBy?: string;
  size?: "default" | "small";
}) => (
  <BaseToggleGroup
    value={typeof value === "number" ? [] : [value]}
    onValueChange={(next) => {
      if (next.length > 0) onValueChange(next[0] as T);
      else if (toggle) onValueChange(options[options[0].value === value ? 1 : 0].value);
    }}
    disabled={disabled}
    aria-labelledby={labelledBy}
    className={styles.root}
    data-size={size}
    style={
      {
        "--at":
          typeof value === "number"
            ? options.length
            : options.findIndex((option) => option.value === value),
        "--options": options.length,
      } as CSSProperties
    }
  >
    {options.map((option) => (
      <Toggle key={option.value} value={option.value} className={styles.item}>
        {option.label}
      </Toggle>
    ))}
    {field && (
      <NumberField.Root
        value={field.value}
        onValueChange={(next) => next !== null && field.onValueChange(next)}
        min={field.range[0]}
        max={field.range[1]}
        format={field.format}
        allowWheelScrub
        disabled={disabled}
        className={styles.item}
        data-pressed={typeof value === "number" || undefined}
      >
        <NumberField.Input aria-label={field.label} className={styles.field} />
      </NumberField.Root>
    )}
    <span aria-hidden="true" className={styles.active} />
  </BaseToggleGroup>
);
