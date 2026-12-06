import type { PageName } from "@/v2/app/types";
import { UsagePage } from "@/v2/app/pages/UsagePage";

/** The page that the sidebar's footer opened, in the main column. */
export function PageView({ page }: { page: PageName }) {
  switch (page) {
    case "usage":
      return <UsagePage />;
  }
}
