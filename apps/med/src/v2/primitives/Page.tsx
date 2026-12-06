import * as stylex from "@stylexjs/stylex";
import type { ReactNode } from "react";
import { tokens } from "@/v2/theme/tokens.stylex";

/**
 * A page of its own in the main column, such as Usage or Settings: a box
 * that scrolls, and classic Med's one page column in it. The title, the
 * lead, and each section's name share the column's left edge. A `wide` page,
 * such as a dashboard, takes classic's board column: up to 1,560 pixels.
 */
export function Page({
  label,
  wide = false,
  children,
}: {
  label: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <main aria-label={label} data-slot="v2-page" {...stylex.props(styles.scroller)}>
      <div {...stylex.props(styles.column, wide && styles.board)}>{children}</div>
    </main>
  );
}

/** The page's title, with its count and its actions on the title's line, and a lead under it. */
export function PageHeading({
  title,
  count,
  lead,
  children,
}: {
  title: string;
  /** A quiet count after the title, such as "3 dashboards". */
  count?: ReactNode;
  lead?: ReactNode;
  /** The page's actions, at the line's end. */
  children?: ReactNode;
}) {
  return (
    <>
      <div {...stylex.props(styles.heading)}>
        <div {...stylex.props(styles.titleGroup)}>
          <h1 {...stylex.props(styles.title)}>{title}</h1>
          {count !== undefined && <span {...stylex.props(styles.titleCount)}>{count}</span>}
        </div>
        {children}
      </div>
      {lead && <p {...stylex.props(styles.lead)}>{lead}</p>}
    </>
  );
}

/** A part of a page: its name in the secondary colour, a count after it, and what it holds. */
export function PageSection({
  title,
  count,
  note,
  role,
  children,
}: {
  title: string;
  count?: ReactNode;
  /** A line under the name that says what the section is for. */
  note?: ReactNode;
  /** `group`: a part of a list, as a list box's options are. */
  role?: "group";
  children: ReactNode;
}) {
  return (
    <section role={role} aria-label={title} {...stylex.props(styles.section)}>
      <h2 {...stylex.props(styles.sectionTitle, note !== undefined && styles.sectionTitleNoted)}>
        {title}
        {count !== undefined && <span {...stylex.props(styles.count)}>{count}</span>}
      </h2>
      {note !== undefined && <p {...stylex.props(styles.sectionNote)}>{note}</p>}
      {children}
    </section>
  );
}

// Classic Med's page column and heading (PageHeading.tsx), value for value.
const styles = stylex.create({
  scroller: {
    flex: "1",
    minWidth: 0,
    minHeight: 0,
    overflowY: "auto",
    backgroundColor: tokens.canvas,
    color: tokens.text,
    fontSize: 13,
  },
  column: {
    boxSizing: "content-box",
    maxWidth: 720,
    marginInline: "auto",
    paddingInline: { default: 44, "@media (max-width: 640px)": 16 },
    paddingTop: 56,
    // Room below the end, so the last section scrolls up out of the bottom third.
    paddingBottom: "max(72px, 33vh)",
  },
  // Classic's dashboard column (DashboardsPage.tsx): wide, with less room at its end.
  board: {
    boxSizing: "border-box",
    maxWidth: 1560,
    paddingInline: { default: 36, "@media (max-width: 720px)": 16 },
    paddingBottom: 96,
  },
  heading: {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    minHeight: 32,
  },
  titleGroup: { display: "flex", alignItems: "baseline", gap: 10, minWidth: 0 },
  title: {
    margin: 0,
    fontSize: 26,
    lineHeight: 1.2,
    fontWeight: 550,
    letterSpacing: "-0.022em",
  },
  // Type, not a pill: the count reads after the title in the quiet colour.
  titleCount: { color: tokens.faint, fontSize: 13, fontVariantNumeric: "tabular-nums" },
  lead: {
    margin: 0,
    marginTop: 8,
    maxWidth: 640,
    color: tokens.muted,
    fontSize: 13.5,
    lineHeight: 1.55,
  },
  section: { marginTop: 36 },
  sectionTitle: {
    display: "flex",
    alignItems: "baseline",
    gap: 8,
    margin: 0,
    marginBottom: 12,
    fontSize: 13,
    fontWeight: 550,
    letterSpacing: "-0.005em",
    color: tokens.muted,
  },
  sectionTitleNoted: { marginBottom: 2 },
  sectionNote: {
    margin: 0,
    marginBottom: 12,
    color: tokens.faint,
    fontSize: 12.5,
    lineHeight: 1.5,
  },
  count: { color: tokens.faint, fontSize: 12, fontWeight: 400, fontVariantNumeric: "tabular-nums" },
});
