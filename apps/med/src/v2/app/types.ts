export type { MainMode, PageName } from "@/v2/behaviors/main-mode";
export type { VaultNote } from "@/v2/behaviors/vault-notes";

/** The panel in the right sidebar. */
export type RightPanel = "inspector" | "review" | "changes" | "notes";
/** How the Review panel shows a review: as its Markdown file, or as classic Med's guide. */
export type ReviewAs = "file" | "guide";

/** What the left sidebar's body lists. */
export type SidebarView = "threads" | "notifications" | "archived";
