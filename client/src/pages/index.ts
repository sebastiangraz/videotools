import type { ComponentType } from "react";
import type { ToolId } from "@src/tools";
import { Mark } from "./Mark/Mark";
import { Loop } from "./Loop/Loop";
import { Sequence } from "./Sequence/Sequence";
import { Speed } from "./Speed/Speed";
import { Convert } from "./Convert/Convert";

// `satisfies` makes a TOOLS entry without a page a compile error.
export const PAGES = {
  mark: Mark,
  loop: Loop,
  sequence: Sequence,
  speed: Speed,
  convert: Convert,
} satisfies Record<ToolId, ComponentType>;
