import { tooltip } from "./ToolButton";
import { focusPaletteInput } from "../data/palette-focus";
import * as stylex from "@stylexjs/stylex";
import { Menu } from "@base-ui/react/menu";
import { Select } from "@base-ui/react/select";
import { Combobox } from "@base-ui/react/combobox";
import { Dialog } from "@base-ui/react/dialog";
import {
  Fragment,
  isValidElement,
  memo,
  useCallback,
  useId,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type Ref,
} from "react";
import { ShortcutKeys } from "./ShortcutKeys";
export { ShortcutKeys } from "./ShortcutKeys";
import { Icon, type IconName } from "./Icon";
import {
  Matched,
  matchRanges,
  PaletteActions,
  PaletteKeys,
  PaletteTitle,
  usePaletteFade,
} from "./Palette";
import { PaletteScopeView, type ActivePaletteScope } from "./PaletteScopeView";
import {
  keptDashboard,
  keptDashboards,
  listDashboards,
  openDashboards,
  readDashboard,
} from "../data/dashboards";
import {
  dashboardPaletteId,
  dashboardToPalette,
  keptPaletteFrecency,
  keptPalettes,
  listPaletteFrecency,
  listPalettes,
} from "../data/palettes";
import type { DashboardEntry } from "../../shared/dashboards";
import type { PaletteEntry, PaletteFrecencyEntry } from "../../shared/palettes";
import { picked, tokens, ui } from "../theme.stylex";

export interface Choice {
  value: string;
  label: string;
  description?: string;
  /** A short mark after the label, such as the agent's Recommended. */
  badge?: string;
}
export interface MenuAction {
  label: string;
  shortcut?: string;
  /** A toggle. Renders as a checkbox item with its state. */
  checked?: boolean;
  /** A checked item that is a choice, so choosing it closes the menu. */
  choice?: boolean;
  disabled?: boolean;
  /** A letter that chooses the item while its menu is open. The label
   * underlines it. */
  letter?: string;
  /** The item's tooltip, such as why it is disabled. */
  hint?: string;
  /** A short mark after the label, such as the agent's Recommended. */
  badge?: string;
  onClick(): void;
}
/** Items that open beside their item, such as a menu's view options, in
 * groups separated by rules. */
export interface MenuSubmenu {
  label: string;
  sections: MenuAction[][];
}
export type MenuEntry = MenuAction | MenuSubmenu;
/** ⌘K's sections while its query is empty, in this order. Editor comes
 * last: it holds every Vim motion. */
export const commandGroups = [
  "Go to",
  "Palettes",
  "Review",
  "View",
  "Git",
  "Threads",
  "Settings",
  "Editor",
] as const;
export type CommandGroup = (typeof commandGroups)[number];
export interface ReviewCommand {
  managesFocus?: boolean;
  id: string;
  label: string;
  /** The row's 16 px icon, an outline from Med's set. */
  icon: IconName;
  /** Its section in ⌘K while the query is empty. */
  group: CommandGroup;
  /** Other words that find the command, such as an old name. */
  keywords?: string;
  /** Short Raycast-style prefix alias (e.g. `deploy`), ranked above loose matches. */
  exactKeyword?: string;
  shortcut?: string;
  disabled?: boolean;
  /** Why a command cannot run yet, in its tooltip. */
  hint?: string;
  /** Keep the command dialog open after running (e.g. scoping into a palette). */
  keepOpen?: boolean;
  /** Optional Tab action (e.g. Tab-to-scope into a palette or dashboard). */
  onTab?(): void;
  /** Label for the Tab action when Enter does something else (e.g. Open ↵ / Scope Tab). */
  tabLabel?: string;
  run(): void;
}

type Ranges = [number, number][];
const wordStart = (text: string, at: number) => at === 0 || /[\s\-/:(·]/.test(text[at - 1]!);

/**
 * How well a query finds a command, and the label's matched ranges; null if
 * it does not. Best first: the label starts with the query, the query starts
 * a word of it, sits inside it, each of its words does, the keywords hold
 * it, each word is in the label or the keywords (an older name), and last
 * the query's letters in order from a word's start.
 */
export function matchCommand(
  command: Pick<ReviewCommand, "label" | "keywords" | "exactKeyword">,
  query: string,
): { score: number; ranges: Ranges } | null {
  const wanted = query.trim().toLowerCase().replace(/\s+/g, " ");
  if (!wanted) return { score: 0, ranges: [] };
  const exact = command.exactKeyword?.trim().toLowerCase();
  const text = command.label.toLowerCase();
  const at = text.indexOf(wanted);
  if (at >= 0) {
    const words = [...text.matchAll(/\S+/g)].map((match) => match.index);
    const start =
      at === 0 ? at : (words.find((index) => index >= at && text.startsWith(wanted, index)) ?? at);
    const score = start === 0 ? 1000 : wordStart(text, start) ? 900 : 800;
    const boosted = exact && exact.startsWith(wanted) ? Math.max(score, 960) : score;
    return { score: boosted - start, ranges: [[start, start + wanted.length]] };
  }
  if (exact && exact.startsWith(wanted)) {
    return { score: exact === wanted ? 980 : 960, ranges: [] };
  }
  const words = wanted.split(" ");
  if (words.length > 1) {
    const ranges: Ranges = [];
    for (const word of words) {
      let index = -1;
      for (let from = text.indexOf(word); from >= 0; from = text.indexOf(word, from + 1)) {
        if (index < 0) index = from;
        if (wordStart(text, from)) {
          index = from;
          break;
        }
      }
      if (index < 0) break;
      ranges.push([index, index + word.length]);
    }
    if (ranges.length === words.length) return { score: 600, ranges: mergeRanges(ranges) };
  }
  const keywords = (command.keywords ?? "").toLowerCase();
  if (keywords.includes(wanted)) return { score: 500, ranges: [] };
  // An older, longer name: each word is in the label or the keywords.
  if (words.length > 1 && words.every((word) => text.includes(word) || keywords.includes(word))) {
    const ranges: Ranges = words.flatMap((word): Ranges => {
      const index = text.indexOf(word);
      return index >= 0 ? [[index, index + word.length]] : [];
    });
    return { score: 450, ranges: mergeRanges(ranges) };
  }
  if (wanted.includes(" ") || wanted.length < 2) return null;
  // The letters in order, from a word's start, with few letters between them.
  let best: { score: number; ranges: Ranges } | null = null;
  for (
    let start = text.indexOf(wanted[0]!);
    start >= 0;
    start = text.indexOf(wanted[0]!, start + 1)
  ) {
    if (!wordStart(text, start)) continue;
    const ranges: Ranges = [[start, start + 1]];
    let cursor = start + 1;
    let gap = 0;
    for (const letter of wanted.slice(1)) {
      const index = text.indexOf(letter, cursor);
      if (index < 0) {
        gap = Infinity;
        break;
      }
      gap += index - cursor;
      const last = ranges.at(-1)!;
      if (last[1] === index) last[1] = index + 1;
      else ranges.push([index, index + 1]);
      cursor = index + 1;
    }
    if (gap > wanted.length * 2) continue;
    const score = 300 - gap * 10 - start / 100;
    if (!best || score > best.score) best = { score, ranges };
  }
  return best;
}

function mergeRanges(ranges: Ranges): Ranges {
  const sorted = ranges.toSorted((a, b) => a[0] - b[0]);
  const merged: Ranges = [];
  for (const range of sorted) {
    const last = merged.at(-1);
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([...range]);
  }
  return merged;
}

/** A value that no choice has: an action's item in a ChoiceSelect. */
const ACTION = "\u0000action:";

export function ChoiceSelect({
  value,
  choices,
  onChange,
  label,
  icon,
  trigger,
  disabled,
  actions = [],
  triggerRef,
  display,
  align = "start",
  side,
  note,
  alwaysOpenMenu,
}: {
  value: string;
  choices: Choice[];
  onChange(value: string): void;
  label: string;
  icon?: ReactNode;
  /** The trigger's look, in place of a toolbar button. */
  trigger?: stylex.StyleXStyles;
  disabled?: boolean;
  /** Items after the choices, below a rule, that act and keep the value. A
   * `checked` item is a toggle and shows its state; a `hint` shows at the
   * right, such as what the item changes now. */
  actions?: { label: string; checked?: boolean; hint?: string; onSelect(): void }[];
  triggerRef?: Ref<HTMLButtonElement>;
  /** The trigger's text in place of the choice's label, such as a short one. */
  display?: string;
  /** The trigger's edge that the menu lines up with: "end" for a control at
   * the end of its row, so that the menu opens back over the row. */
  align?: "start" | "center" | "end";
  side?: "top" | "bottom";
  /** A short sentence at the menu's top, such as what the choice trades. */
  note?: string;
  alwaysOpenMenu?: boolean;
}) {
  const noteId = useId();
  // Two choices need no menu: a click switches to the other.
  if (!alwaysOpenMenu && choices.length === 2 && !actions.length)
    return (
      <FlipChoice
        label={label}
        value={value}
        choices={choices}
        onChange={onChange}
        trigger={trigger}
        disabled={disabled}
        triggerRef={triggerRef}
      >
        {icon}
        <span data-choice-value="" {...stylex.props(styles.value)}>
          {display ?? (choices.find((choice) => choice.value === value) ?? choices[0]!).label}
        </span>
      </FlipChoice>
    );
  return (
    <Select.Root
      value={value}
      onValueChange={(next) => {
        if (next === null) return;
        if (next.startsWith(ACTION)) actions[Number(next.slice(ACTION.length))]?.onSelect();
        else onChange(next);
      }}
      items={choices}
      disabled={disabled}
    >
      <Select.Trigger
        ref={triggerRef}
        {...stylex.props(ui.button, ui.strong, styles.trigger, trigger)}
        aria-label={label}
      >
        {icon}
        <Select.Value data-choice-value="" {...stylex.props(styles.value)}>
          {display}
        </Select.Value>
        <Select.Icon {...stylex.props(styles.chevron)}>
          <Icon name="chevron" size={14} />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner
          sideOffset={6}
          align={align}
          {...(side ? { side } : {})}
          alignItemWithTrigger={false}
          {...stylex.props(styles.positioner)}
        >
          <Select.Popup {...stylex.props(ui.popup, ui.pop)}>
            {note && (
              <p id={noteId} {...stylex.props(styles.note)}>
                {note}
              </p>
            )}
            <Select.List aria-describedby={note ? noteId : undefined}>
              {/* The check sits at the row's end, where the eye lands after
                  the label, and the labels keep one left edge. */}
              {choices.map((choice) => (
                <Select.Item
                  key={choice.value}
                  value={choice.value}
                  className={(state) =>
                    stylex.props(
                      ui.menuItem,
                      styles.choice,
                      !!choice.description && styles.describedChoice,
                      state.highlighted && [ui.menuHighlighted, picked],
                    ).className
                  }
                >
                  <span {...stylex.props(styles.choiceText)}>
                    <span {...stylex.props(ui.row)}>
                      <Select.ItemText>{choice.label}</Select.ItemText>
                      {choice.badge && <span {...stylex.props(styles.badge)}>{choice.badge}</span>}
                    </span>
                    {choice.description && (
                      <span {...stylex.props(styles.choiceDescription)}>{choice.description}</span>
                    )}
                  </span>
                  <span data-check="" {...stylex.props(styles.check)}>
                    <Select.ItemIndicator {...stylex.props(styles.indicator)}>
                      <Icon name="check" size={14} />
                    </Select.ItemIndicator>
                  </span>
                </Select.Item>
              ))}
              {actions.length > 0 && <Select.Separator {...stylex.props(ui.separator)} />}
              {actions.map((action, index) => (
                <Select.Item
                  key={action.label}
                  value={`${ACTION}${index}`}
                  {...(action.checked !== undefined && {
                    "aria-label": `${action.label}, ${action.checked ? "on" : "off"}`,
                  })}
                  className={(state) =>
                    stylex.props(
                      ui.menuItem,
                      styles.choice,
                      state.highlighted && [ui.menuHighlighted, picked],
                    ).className
                  }
                >
                  <Select.ItemText {...stylex.props(styles.choiceText)}>
                    {action.label}
                  </Select.ItemText>
                  {action.hint && <span {...stylex.props(styles.actionHint)}>{action.hint}</span>}
                  <span data-check="" {...stylex.props(styles.check)}>
                    {action.checked && <Icon name="check" size={14} />}
                  </span>
                </Select.Item>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}

/**
 * A choice of two, such as a new worktree or the checkout: the control shows
 * the current one, and a click switches to the other, which its tooltip
 * names. Its name says the choice; its description, the switch.
 */
export function FlipChoice({
  label,
  value,
  choices,
  onChange,
  trigger,
  disabled,
  triggerRef,
  children,
}: {
  label: string;
  value: string;
  /** The two choices; a label can say more than the control shows. */
  choices: readonly Choice[];
  onChange(value: string): void;
  /** The control's look, in place of a toolbar button. */
  trigger?: stylex.StyleXStyles;
  disabled?: boolean;
  triggerRef?: Ref<HTMLButtonElement>;
  /** What the control shows, such as an icon and a short name. */
  children: ReactNode;
}) {
  const id = useId();
  const current = choices.find((choice) => choice.value === value) ?? choices[0]!;
  const other = choices.find((choice) => choice !== current) ?? current;
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={`${label}: ${current.label}`}
        aria-describedby={id}
        data-flip=""
        onClick={() => onChange(other.value)}
        {...tooltip(`Switch to ${other.label}`)}
        {...stylex.props(ui.button, ui.strong, styles.flip, trigger)}
      >
        {children}
      </button>
      {/* A hidden element still describes the control. */}
      <span id={id} hidden>
        Switch to {other.label}
      </span>
    </>
  );
}

export function ActionMenu({
  children,
  label = "View options",
  sections,
  trigger,
  align = "end",
  side,
  layer,
  note,
}: {
  children?: ReactNode;
  label?: string;
  /** Groups of related actions, separated by rules. */
  sections: MenuEntry[][];
  /** The trigger's look, in place of a toolbar button. */
  trigger?: stylex.StyleXStyles;
  align?: "start" | "center" | "end";
  side?: "top" | "bottom";
  /** "dialog": the menu opens over a dialog, as from its header. */
  layer?: "dialog";
  /** A short sentence at the menu's top, such as what the choice trades. */
  note?: string;
}) {
  const [open, setOpen] = useState(false);
  const noteId = useId();
  // While the menu is open, a letter chooses its item as a click does, also
  // in a submenu; a toggle keeps the menu open. The key goes to the menu
  // wherever focus is, as focus moves into the menu a moment after it opens.
  useEffect(() => {
    if (!open) return;
    const choose = (event: globalThis.KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.key.length !== 1) return;
      const key = event.key.toLowerCase();
      const action = sections
        .flat()
        .flatMap((entry) => ("sections" in entry ? entry.sections.flat() : [entry]))
        .find((entry) => entry.letter === key && !entry.disabled);
      if (!action) return;
      event.preventDefault();
      event.stopPropagation();
      if (action.checked === undefined || action.choice) setOpen(false);
      action.onClick();
    };
    window.addEventListener("keydown", choose, true);
    return () => window.removeEventListener("keydown", choose, true);
  }, [open, sections]);
  const triggerProps = stylex.props(trigger ?? [ui.button, children ? null : ui.iconButton]);
  return (
    <QuietMenuRoot
      open={open}
      onOpenChange={setOpen}
      look={[label, align, triggerProps.className, lookOf(children)].join("\n")}
    >
      <Menu.Trigger {...triggerProps} {...tooltip(label)} aria-label={label}>
        {children ?? <Icon name="display" size={15} />}
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner
          align={align}
          {...(side ? { side } : {})}
          sideOffset={6}
          {...stylex.props(styles.positioner, layer === "dialog" && styles.overDialog)}
        >
          <Menu.Popup
            aria-describedby={note ? noteId : undefined}
            {...stylex.props(ui.popup, ui.pop, styles.menu)}
          >
            {note && (
              <p id={noteId} {...stylex.props(styles.note)}>
                {note}
              </p>
            )}
            <MenuSections sections={sections} />
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </QuietMenuRoot>
  );
}

/**
 * A menu's root that renders again only while the menu is open, or when
 * `look` changes: all that its closed trigger shows. A closed menu shows
 * only its trigger, so its owner's renders, as for a switch of threads, skip
 * Base UI's root. The root stays mounted, so the trigger keeps Base UI's
 * keyboard access and focus return.
 */
export const QuietMenuRoot = memo(
  function QuietMenuRoot(
    props: ComponentProps<typeof Menu.Root> & { open: boolean; look: string },
  ) {
    const { look: _look, ...root } = props;
    return <Menu.Root {...root} />;
  },
  (before, after) => !before.open && !after.open && before.look === after.look,
);

/** A fixed trigger content's look, such as an icon's name and size. */
export function lookOf(node: ReactNode): string {
  if (Array.isArray(node)) return JSON.stringify(node.map(lookOf));
  if (isValidElement(node)) return JSON.stringify(node.props);
  return typeof node === "object" ? "" : String(node ?? "");
}

/** A menu's groups of items. When any item toggles, each row keeps a column
 * at its end for the check, so that shortcuts and checks line up. */
function MenuSections({ sections }: { sections: MenuEntry[][] }) {
  const toggles = sections.some((section) =>
    section.some((action) => !("sections" in action) && action.checked !== undefined),
  );
  const className = (state: { highlighted: boolean }) =>
    stylex.props(ui.menuItem, state.highlighted && [ui.menuHighlighted, picked]).className;
  const check = (indicator: ReactNode) =>
    toggles && (
      <span data-check="" {...stylex.props(styles.check)}>
        {indicator}
      </span>
    );
  return sections
    .filter((section) => section.length)
    .map((section, index) => (
      <Fragment key={section.map((action) => action.label).join()}>
        {index > 0 && <Menu.Separator {...stylex.props(ui.separator)} />}
        <Menu.Group>
          {section.map((action) => {
            if ("sections" in action)
              return (
                <Menu.SubmenuRoot key={action.label}>
                  <Menu.SubmenuTrigger className={className}>
                    <span {...stylex.props(styles.ellipsis)}>{action.label}</span>
                    <span {...stylex.props(styles.check, styles.submenuArrow)}>
                      <Icon name="chevron" size={12} />
                    </span>
                  </Menu.SubmenuTrigger>
                  <Menu.Portal>
                    <Menu.Positioner sideOffset={4} {...stylex.props(styles.positioner)}>
                      <Menu.Popup {...stylex.props(ui.popup, ui.pop, styles.menu)}>
                        <MenuSections sections={action.sections} />
                      </Menu.Popup>
                    </Menu.Positioner>
                  </Menu.Portal>
                </Menu.SubmenuRoot>
              );
            const content = (
              <>
                <span {...stylex.props(ui.row)}>
                  <Lettered label={action.label} letter={action.letter} />
                  {action.badge && <span {...stylex.props(styles.badge)}>{action.badge}</span>}
                </span>
                <span {...stylex.props(ui.row, styles.trailing)}>
                  <ShortcutKeys value={action.shortcut} />
                  {check(
                    action.checked !== undefined && (
                      <Menu.CheckboxItemIndicator {...stylex.props(styles.indicator)}>
                        <Icon name="check" size={14} />
                      </Menu.CheckboxItemIndicator>
                    ),
                  )}
                </span>
              </>
            );
            if (action.checked === undefined)
              return (
                <Menu.Item
                  key={action.label}
                  aria-keyshortcuts={action.letter}
                  aria-description={action.hint}
                  {...tooltip(action.hint, undefined, "inline-start")}
                  onClick={action.onClick}
                  disabled={action.disabled}
                  className={className}
                >
                  {content}
                </Menu.Item>
              );
            return (
              <Menu.CheckboxItem
                key={action.label}
                aria-keyshortcuts={action.letter}
                disabled={action.disabled}
                checked={action.checked}
                closeOnClick={action.choice}
                onCheckedChange={action.onClick}
                className={className}
              >
                {content}
              </Menu.CheckboxItem>
            );
          })}
        </Menu.Group>
      </Fragment>
    ));
}

/** A label with its letter underlined: the first at the start of a word, or
 * else the first anywhere. */
function Lettered({ label, letter }: { label: string; letter?: string }) {
  if (!letter) return label;
  const word = label.search(new RegExp(`\\b${letter}`, "i"));
  const at = word >= 0 ? word : label.toLowerCase().indexOf(letter);
  if (at < 0) return label;
  return (
    <span>
      {label.slice(0, at)}
      <span {...stylex.props(styles.letter)}>{label[at]}</span>
      {label.slice(at + 1)}
    </span>
  );
}

export function CommandDialog({
  open,
  onOpenChange,
  commands,
  title = "Commands",
  searchLabel = "Search commands",
  enablePalettes = false,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  title?: string;
  searchLabel?: string;
  commands: ReviewCommand[];
  /** Include custom `*.palette.yaml` palettes and Tab-into-Dashboards in ⌘K. */
  enablePalettes?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const commandManagesFocus = useRef(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [activeScope, setActiveScope] = useState<ActivePaletteScope | null>(null);
  const [palettes, setPalettes] = useState<PaletteEntry[]>(() => keptPalettes()?.palettes ?? []);
  const [dashboards, setDashboards] = useState<DashboardEntry[]>(
    () => keptDashboards()?.dashboards ?? [],
  );
  const [frecency, setFrecency] = useState<PaletteFrecencyEntry[]>(
    () => keptPaletteFrecency() ?? [],
  );
  const dashboardReadAbort = useRef<AbortController | null>(null);
  const resultList = useRef<HTMLDivElement>(null);
  const fade = usePaletteFade<HTMLDivElement>();
  const listRef = useCallback(
    (node: HTMLDivElement | null) => {
      resultList.current = node;
      return fade(node);
    },
    [fade],
  );

  // Quietly refresh custom palettes, dashboards, and frecency whenever ⌘K opens.
  useEffect(() => {
    if (!enablePalettes || !open) return;
    const abort = new AbortController();
    const cachedPalettes = keptPalettes();
    // oxlint-disable-next-line react/set-state-in-effect -- Show the shared cache while refreshing palettes on open.
    if (cachedPalettes) setPalettes(cachedPalettes.palettes);
    const cachedDashboards = keptDashboards();
    if (cachedDashboards) setDashboards(cachedDashboards.dashboards);
    const cachedFrecency = keptPaletteFrecency();
    if (cachedFrecency) setFrecency(cachedFrecency);

    void listPalettes(abort.signal)
      .then((res) => {
        if (!abort.signal.aborted) setPalettes(res.palettes);
      })
      .catch(() => {});
    void listDashboards(abort.signal)
      .then((res) => {
        if (!abort.signal.aborted) setDashboards(res.dashboards);
      })
      .catch(() => {});
    void listPaletteFrecency(abort.signal)
      .then((entries) => {
        if (!abort.signal.aborted) setFrecency(entries);
      })
      .catch(() => {});

    return () => {
      abort.abort();
      dashboardReadAbort.current?.abort();
    };
  }, [enablePalettes, open]);

  const enterPalette = useCallback((entry: PaletteEntry) => {
    dashboardReadAbort.current?.abort();
    if (!entry.spec) return;
    setActiveScope({
      kind: "palette",
      id: entry.id,
      title: entry.title,
      spec: entry.spec,
    });
  }, []);

  const enterDashboard = useCallback((entry: DashboardEntry) => {
    dashboardReadAbort.current?.abort();
    const abort = new AbortController();
    dashboardReadAbort.current = abort;
    const scopeId = dashboardPaletteId(entry.id);
    const cached = keptDashboard(entry.id);
    setActiveScope({
      kind: "dashboard",
      id: scopeId,
      title: entry.title,
      spec: cached?.dashboard ? dashboardToPalette(entry, cached.dashboard) : undefined,
      loading: !cached?.dashboard,
    });
    void readDashboard(entry.id, abort.signal)
      .then((file) => {
        if (abort.signal.aborted) return;
        if (!file.dashboard) {
          setActiveScope((prev) =>
            prev?.id === scopeId
              ? {
                  ...prev,
                  loading: false,
                  error: file.problems[0]?.message ?? "Could not read dashboard.",
                }
              : prev,
          );
          return;
        }
        const spec = dashboardToPalette(entry, file.dashboard);
        setActiveScope((prev) =>
          prev?.id === scopeId ? { ...prev, spec, loading: false, error: undefined } : prev,
        );
      })
      .catch((reason) => {
        if (abort.signal.aborted) return;
        setActiveScope((prev) =>
          prev?.id === scopeId
            ? {
                ...prev,
                loading: false,
                error: reason instanceof Error ? reason.message : String(reason),
              }
            : prev,
        );
      });
  }, []);

  const allCommands = useMemo(() => {
    if (!enablePalettes) return commands;
    const extras: ReviewCommand[] = [];
    for (const entry of palettes) {
      if (!entry.spec) continue;
      // oxlint-disable-next-line react/refs -- Only the command handlers read focus refs, when invoked.
      extras.push({
        id: `palette:${entry.id}`,
        icon: "jump",
        group: "Palettes",
        label: entry.title,
        exactKeyword: entry.keyword,
        keywords: [entry.keyword, entry.description, entry.where, "palette"]
          .filter(Boolean)
          .join(" "),
        hint: entry.keyword || entry.where,
        shortcut: "Tab",
        keepOpen: true,
        run: () => enterPalette(entry),
        onTab: () => enterPalette(entry),
      });
    }
    for (const entry of dashboards) {
      if (entry.problem && entry.views === 0) continue;
      // oxlint-disable-next-line react/refs -- Only the command handlers read focus refs, when invoked.
      extras.push({
        id: `dashboard-palette:${entry.id}`,
        icon: "display",
        group: "Palettes",
        label: entry.title,
        keywords: [entry.description, entry.where, "dashboard"].filter(Boolean).join(" "),
        hint: entry.where,
        shortcut: "Tab",
        tabLabel: "Scope",
        managesFocus: true,
        run: () => openDashboards(entry.id),
        onTab: () => enterDashboard(entry),
      });
    }
    return extras.length ? [...commands, ...extras] : commands;
  }, [commands, dashboards, enablePalettes, enterDashboard, enterPalette, palettes]);

  const searching = query.trim().length > 0;
  // Without a query, the commands in their sections; with one, the matches
  // ranked, the best first. Commands that cannot run yet go last.
  const sections = useMemo(() => {
    if (!searching) {
      return commandGroups.flatMap((group) => {
        const rows = allCommands
          .filter((command) => command.group === group)
          .sort((a, b) => Number(!!a.disabled) - Number(!!b.disabled))
          .map((command) => ({ command, ranges: undefined }));
        return rows.length ? [{ group: group as CommandGroup | null, rows }] : [];
      });
    }
    const rows = allCommands
      .flatMap((command, index) => {
        const match = matchCommand(command, query);
        return match ? [{ command, index, ...match }] : [];
      })
      .sort(
        (a, b) =>
          Number(!!a.command.disabled) - Number(!!b.command.disabled) ||
          b.score - a.score ||
          a.index - b.index,
      );
    return rows.length ? [{ group: null, rows }] : [];
  }, [allCommands, query, searching]);
  const results = sections.flatMap((section) => section.rows.map((row) => row.command));
  const safeActive = results.length ? Math.min(active, results.length - 1) : 0;
  useEffect(() => {
    resultList.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [safeActive]);
  const run = (index: number) => {
    const command = results[index];
    if (command && !command.disabled) {
      if (command.keepOpen) {
        command.run();
        return;
      }
      commandManagesFocus.current = !!command.managesFocus;
      onOpenChange(false);
      setActive(0);
      command.run();
    }
  };

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) dashboardReadAbort.current?.abort();
        onOpenChange(next);
      }}
      onOpenChangeComplete={(next) => {
        if (!next) {
          setActive(0);
          setActiveScope(null);
        }
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop {...stylex.props(ui.scrim, ui.paletteScrim, ui.instant)} />
        <Dialog.Popup
          initialFocus={() => {
            commandManagesFocus.current = false;
            return focusPaletteInput(inputRef.current);
          }}
          finalFocus={() => !commandManagesFocus.current}
          {...stylex.props(ui.palette, ui.instant)}
        >
          <PaletteTitle>{activeScope ? activeScope.title : title}</PaletteTitle>
          <Dialog.Description {...stylex.props(ui.srOnly)}>
            {activeScope
              ? `Choose values for ${activeScope.title}. Tab scopes; Enter runs the default action; Command+Enter shows all actions; Backspace goes back.`
              : "Find and run a review command. Arrow keys select; Enter runs it; Tab scopes into a palette or dashboard."}
          </Dialog.Description>
          {activeScope ? (
            <PaletteScopeView
              scope={activeScope}
              frecency={frecency}
              onExit={() => {
                dashboardReadAbort.current?.abort();
                setActiveScope(null);
                setQuery("");
                setActive(0);
                requestAnimationFrame(() => focusPaletteInput(inputRef.current));
              }}
              onClose={(navigated) => {
                commandManagesFocus.current = navigated;
                setActiveScope(null);
                onOpenChange(false);
              }}
              onFrecencyChange={setFrecency}
            />
          ) : (
            <>
              <div {...stylex.props(ui.paletteInput)}>
                <Icon name="search" />
                <input
                  ref={inputRef}
                  value={query}
                  onFocus={(event) => event.currentTarget.select()}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setActive(0);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowDown") {
                      event.preventDefault();
                      setActive((index) => Math.min(index + 1, Math.max(0, results.length - 1)));
                    } else if (event.key === "ArrowUp") {
                      event.preventDefault();
                      setActive((index) => Math.max(0, index - 1));
                    } else if (event.key === "Tab") {
                      const command = results[safeActive];
                      if (command?.onTab && !command.disabled) {
                        event.preventDefault();
                        command.onTab();
                      }
                    } else if (event.key === "Enter") {
                      event.preventDefault();
                      run(safeActive);
                    }
                  }}
                  {...stylex.props(ui.paletteField)}
                  placeholder="Search commands…"
                  aria-label={searchLabel}
                  role="combobox"
                  aria-expanded="true"
                  aria-controls="command-results"
                  aria-activedescendant={
                    results[safeActive] ? `command-opt-${safeActive}` : undefined
                  }
                />
              </div>
              <div
                id="command-results"
                ref={listRef}
                role="listbox"
                aria-label="Commands"
                hidden={!results.length}
                {...stylex.props(ui.paletteList)}
              >
                {sections.map((section) => {
                  const start = results.indexOf(section.rows[0]!.command);
                  const rows = section.rows.map(({ command, ranges }, offset) => {
                    const index = start + offset;
                    const selected = index === safeActive;
                    const showHint = Boolean(command.hint && !(selected && command.onTab));
                    return (
                      <button
                        type="button"
                        tabIndex={-1}
                        id={`command-opt-${index}`}
                        key={command.id}
                        role="option"
                        aria-selected={selected}
                        aria-disabled={command.disabled || undefined}
                        aria-describedby={showHint ? `command-opt-${index}-hint` : undefined}
                        onMouseMove={() => setActive(index)}
                        onClick={() => run(index)}
                        {...stylex.props(
                          ui.paletteRow,
                          selected && [ui.paletteRowOn, picked],
                          command.disabled && styles.disabled,
                        )}
                      >
                        <span {...stylex.props(ui.paletteRowIcon)}>
                          <Icon name={command.icon} />
                        </span>
                        <span {...stylex.props(ui.paletteRowText)}>
                          <Matched text={command.label} ranges={ranges} />
                        </span>
                        {selected && command.onTab ? (
                          <PaletteActions
                            actions={
                              command.tabLabel
                                ? [
                                    { label: "Open", keys: "↵" },
                                    { label: command.tabLabel, keys: "Tab" },
                                  ]
                                : [{ label: "Scope", keys: "Tab" }]
                            }
                          />
                        ) : (
                          <>
                            {/* Why it cannot run yet, such as Push… while Med reads the remotes. */}
                            {showHint && (
                              <span
                                id={`command-opt-${index}-hint`}
                                {...stylex.props(ui.paletteAside, styles.commandHint)}
                              >
                                {command.hint}
                              </span>
                            )}
                            <PaletteKeys value={command.shortcut} />
                          </>
                        )}
                      </button>
                    );
                  });
                  if (!section.group) return <Fragment key="matches">{rows}</Fragment>;
                  const labelId = `command-group-${section.group.replace(/\s+/g, "-")}`;
                  return (
                    <div
                      key={section.group}
                      role="group"
                      aria-labelledby={labelId}
                      {...stylex.props(ui.paletteGroup)}
                    >
                      <div id={labelId} {...stylex.props(ui.label, ui.paletteSection)}>
                        {section.group}
                      </div>
                      {rows}
                    </div>
                  );
                })}
              </div>
              {/* Always present, so a screen reader hears its text change. */}
              <p role="status" {...stylex.props(results.length ? ui.srOnly : ui.paletteEmpty)}>
                {results.length
                  ? ""
                  : searching
                    ? `No commands match “${query.trim()}”`
                    : "No commands"}
              </p>
            </>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * The palette of a command that takes one line, such as a pull request link:
 * the line, and the one thing that Enter does with it. While the line names
 * nothing, `empty` says what to type.
 */
export function LineDialog({
  open,
  onOpenChange,
  title,
  placeholder,
  icon,
  empty,
  action,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  title: string;
  placeholder: string;
  icon: IconName;
  empty: string;
  /** What Enter does with the line; null while the line names nothing. */
  action(line: string): { label: string; hint?: string; run(): void } | null;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [line, setLine] = useState("");
  const id = useId();
  const choice = action(line);
  const run = () => {
    if (!choice) return;
    onOpenChange(false);
    setLine("");
    choice.run();
  };
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop {...stylex.props(ui.scrim, ui.paletteScrim, ui.instant)} />
        <Dialog.Popup
          initialFocus={() => focusPaletteInput(inputRef.current)}
          {...stylex.props(ui.palette, ui.instant)}
        >
          <PaletteTitle>{title}</PaletteTitle>
          <div {...stylex.props(ui.paletteInput)}>
            <Icon name={icon} />
            <input
              ref={inputRef}
              value={line}
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => setLine(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                run();
              }}
              {...stylex.props(ui.paletteField)}
              placeholder={placeholder}
              aria-label={title}
              aria-describedby={choice ? undefined : `${id}-empty`}
            />
          </div>
          {choice ? (
            <div {...stylex.props(ui.paletteList)}>
              <button
                type="button"
                tabIndex={-1}
                onClick={run}
                {...stylex.props(ui.paletteRow, ui.paletteRowOn, picked)}
              >
                <span {...stylex.props(ui.paletteRowIcon)}>
                  <Icon name={icon} />
                </span>
                <span {...stylex.props(ui.paletteRowText)}>{choice.label}</span>
                {choice.hint && <span {...stylex.props(ui.paletteAside)}>{choice.hint}</span>}
              </button>
            </div>
          ) : (
            <p id={`${id}-empty`} {...stylex.props(ui.paletteEmpty)}>
              {empty}
            </p>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * Two or three exclusive options with a pill that slides to the pressed one.
 * The view changes at once; the pill only shows where the choice moved.
 */
export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string; icon: IconName; shortcut?: string; disabled?: boolean }[];
  onChange(value: T): void;
  label: string;
}) {
  const index = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  return (
    <div role="group" aria-label={label} {...stylex.props(styles.segmented)}>
      <span
        aria-hidden="true"
        {...stylex.props(styles.segmentPill, styles.segmentPosition(options.length, index))}
      />
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-label={option.label}
          aria-pressed={option.value === value}
          aria-disabled={option.disabled || undefined}
          {...tooltip(option.label, option.shortcut)}
          onClick={() => !option.disabled && onChange(option.value)}
          {...stylex.props(
            ui.button,
            ui.iconButton,
            styles.segment,
            option.value === value && styles.segmentActive,
            option.disabled && styles.disabled,
          )}
        >
          <Icon name={option.icon} size={15} />
        </button>
      ))}
    </div>
  );
}

/**
 * A choice among many, with a search field at the menu's top, as Grafana's
 * variables have: type to narrow the list, ↑ ↓ to move, Enter to pick.
 */
export function SearchSelect({
  value,
  choices,
  onChange,
  label,
  icon,
  trigger,
  align = "start",
  side,
}: {
  value: string;
  choices: Choice[];
  onChange(value: string): void;
  label: string;
  /** Before the value in the trigger, such as the choice's name. */
  icon?: ReactNode;
  /** The trigger's look, in place of a toolbar button. */
  trigger?: stylex.StyleXStyles;
  align?: "start" | "center" | "end";
  side?: "top" | "bottom";
}) {
  const labels = new Map(choices.map((choice) => [choice.value, choice.label]));
  const [query, setQuery] = useState("");
  return (
    <Combobox.Root<string>
      items={choices.map((choice) => choice.value)}
      value={value}
      onValueChange={(next) => {
        if (next !== null && next !== value) onChange(next);
      }}
      inputValue={query}
      onInputValueChange={setQuery}
      onOpenChange={(open) => {
        if (!open) setQuery("");
      }}
      itemToStringLabel={(item) => labels.get(item) ?? item}
      autoHighlight
    >
      <Combobox.Trigger
        aria-label={label}
        {...stylex.props(ui.button, ui.strong, styles.trigger, trigger)}
      >
        {icon}
        <span data-choice-value="" {...stylex.props(styles.value)}>
          {labels.get(value) ?? value}
        </span>
        <Combobox.Icon {...stylex.props(styles.chevron)}>
          <Icon name="chevron" size={14} />
        </Combobox.Icon>
      </Combobox.Trigger>
      <Combobox.Portal>
        <Combobox.Positioner
          sideOffset={6}
          align={align}
          {...(side ? { side } : {})}
          {...stylex.props(styles.positioner)}
        >
          <Combobox.Popup
            aria-label={label}
            {...stylex.props(ui.popup, ui.pop, styles.searchPopup)}
          >
            <div {...stylex.props(styles.searchField)}>
              <Icon name="search" size={13} />
              <Combobox.Input
                aria-label={`Search ${label}`}
                placeholder="Search…"
                {...stylex.props(styles.searchInput)}
              />
            </div>
            <Combobox.Empty>
              <p {...stylex.props(styles.searchEmpty)}>
                No {label} matches “{query.trim()}”
              </p>
            </Combobox.Empty>
            <Combobox.List {...stylex.props(styles.searchList)}>
              {(item: string) => (
                <Combobox.Item
                  key={item}
                  value={item}
                  className={(state) =>
                    stylex.props(
                      ui.menuItem,
                      styles.choice,
                      state.highlighted && [ui.menuHighlighted, picked],
                    ).className
                  }
                >
                  <span {...stylex.props(styles.choiceText)}>
                    <span>
                      <Matched
                        text={labels.get(item) ?? item}
                        ranges={matchRanges(labels.get(item) ?? item, query)}
                      />
                    </span>
                  </span>
                  <span data-check="" {...stylex.props(styles.check)}>
                    <Combobox.ItemIndicator {...stylex.props(styles.indicator)}>
                      <Icon name="check" size={14} />
                    </Combobox.ItemIndicator>
                  </span>
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  );
}

const styles = stylex.create({
  disabled: { opacity: 0.45 },
  positioner: { zIndex: 100, outline: "none" },
  searchPopup: { display: "flex", flexDirection: "column", minWidth: 240, overflowY: "hidden" },
  searchField: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    flexShrink: 0,
    height: 34,
    marginBottom: 6,
    paddingInline: 10,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.line,
    marginInline: -6,
    marginTop: -6,
    color: tokens.faint,
  },
  searchInput: {
    flex: "1",
    minWidth: 0,
    height: "100%",
    paddingInline: 0,
    borderWidth: 0,
    outline: "none",
    backgroundColor: "transparent",
    color: tokens.text,
    font: "inherit",
    fontSize: 13,
  },
  searchList: { overflowY: "auto", minHeight: 0, outline: "none" },
  searchEmpty: {
    margin: 0,
    paddingBlock: 10,
    paddingInline: 10,
    color: tokens.faint,
    fontSize: 12.5,
  },
  // Above the dialogs' popups (111).
  overDialog: { zIndex: 120 },
  // A row's last column: its check, or a submenu's arrow.
  check: {
    display: "inline-flex",
    justifyContent: "center",
    flexShrink: 0,
    width: 14,
    color: tokens.accent,
  },
  indicator: { display: "inline-flex", color: tokens.accent },
  submenuArrow: { transform: "rotate(-90deg)", color: tokens.faint },
  // A row's shortcut, then its check.
  trailing: { gap: 12, flexShrink: 0 },
  // As Claude Code marks its default model: quiet, and outlined so that it
  // reads as a mark and not as a control.
  badge: {
    flexShrink: 0,
    paddingInline: 5,
    borderRadius: `calc(4px * ${tokens.round})`,
    boxShadow: `inset 0 0 0 1px ${tokens.lineStrong}`,
    color: tokens.muted,
    fontSize: 10.5,
    fontWeight: 450,
    lineHeight: "16px",
  },
  // A sentence above the items; it wraps rather than widening the menu much.
  note: {
    maxWidth: 236,
    marginBlock: 0,
    paddingInline: 10,
    paddingTop: 6,
    paddingBottom: 8,
    color: tokens.muted,
    fontSize: 11.5,
    lineHeight: 1.45,
  },
  ellipsis: { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  letter: {
    textDecorationLine: "underline",
    textDecorationThickness: 1,
    textUnderlineOffset: 2.5,
  },
  menu: { minWidth: 220 },
  choice: { justifyContent: "flex-start", gap: 16, minWidth: 220 },
  describedChoice: { paddingBlock: 8 },
  choiceText: { flex: "1", display: "flex", flexDirection: "column", gap: 3, minWidth: 0 },
  choiceDescription: { color: tokens.faint, fontSize: 11.5, lineHeight: 1.35 },
  // What an action changes now, such as the base branch, before the check.
  actionHint: {
    maxWidth: 180,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    color: tokens.faint,
    fontFamily: tokens.code,
    fontSize: 11.5,
  },
  // In a narrow toolbar the value truncates before the trigger overflows.
  trigger: { gap: 4, minWidth: 0, paddingInlineEnd: 5 },
  flip: { gap: 4, minWidth: 0 },
  value: { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" },
  chevron: { display: "inline-flex", color: tokens.faint },
  commandHint: { flexShrink: 0 },
  segmented: {
    position: "relative",
    display: "flex",
    padding: 2,
    borderRadius: `calc(8px * ${tokens.round})`,
    backgroundColor: tokens.fill,
    boxShadow: `inset 0 0 0 1px ${tokens.line}`,
  },
  segmentPill: {
    position: "absolute",
    top: 2,
    bottom: 2,
    left: 2,
    borderRadius: `calc(6px * ${tokens.round})`,
    backgroundColor: tokens.segment,
    boxShadow: `0 0 0 1px ${tokens.lineStrong}, 0 1px 2px #0000001f`,
    transitionProperty: "transform",
    transitionTimingFunction: tokens.easeOut,
    transitionDuration: { default: "200ms", "@media (prefers-reduced-motion: reduce)": "0ms" },
    pointerEvents: "none",
  },
  segmentPosition: (count: number, index: number) => ({
    width: `calc((100% - 4px) / ${count})`,
    transform: `translateX(${index * 100}%)`,
  }),
  segment: {
    position: "relative",
    width: 28,
    minWidth: 28,
    minHeight: 24,
    height: 24,
    borderRadius: `calc(6px * ${tokens.round})`,
    backgroundColor: { default: "transparent", ":hover:not(:disabled)": "transparent" },
    color: { default: tokens.faint, ":hover:not(:disabled)": tokens.text },
  },
  segmentActive: {
    color: { default: tokens.selectedText, ":hover:not(:disabled)": tokens.selectedText },
  },
});
