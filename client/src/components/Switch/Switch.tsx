import { Switch as BaseSwitch } from "@base-ui/react/switch";
import styles from "./Switch.module.css";

// The id lands on the hidden input, so an external <label htmlFor> names the
// switch (Base UI copies it over as aria-labelledby) and clicking the label
// flips it.
export const Switch = ({
  id,
  checked,
  onCheckedChange,
  disabled,
  size = "default",
}: {
  id: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled: boolean;
  size?: "default" | "micro";
}) => (
  <BaseSwitch.Root
    id={id}
    checked={checked}
    onCheckedChange={onCheckedChange}
    disabled={disabled}
    className={styles.root}
    data-size={size}
  >
    <BaseSwitch.Thumb className={styles.thumb} />
  </BaseSwitch.Root>
);
