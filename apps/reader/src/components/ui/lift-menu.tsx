import { hapticTick } from "@/lib/haptics";
import { configureLiftMenuHaptics } from "@workbench/elements/lift-menu";

configureLiftMenuHaptics(hapticTick);

export {
  LiftMenuHost,
  useLiftMenu,
  type LiftIcon,
  type LiftMenuItem,
  type LiftMenuOptions,
} from "@workbench/elements/lift-menu";
