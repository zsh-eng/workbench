import { desktop } from "../desktop";
import "./preferences.css";
import { usePluginEnabled } from "../pluginPreferences";
import {
  lazy,
  useLayoutEffect,
  useRef,
  Suspense,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import * as stylex from "@stylexjs/stylex";
import {
  Check,
  ChevronLeft,
  Keyboard,
  Type,
  Blocks,
  RefreshCw,
  ChevronRight,
  File,
  FolderOpen,
  Plus,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import { Button, Icon, Keys, Label, keyNames, ui } from "../design/ui";
import { android } from "../design/platform";
import { Material } from "../design/Material";
import { p } from "./Preferences.stylex";
import { d, t } from "../design/tokens.stylex";
import { defaults, type Settings } from "../vault/settings";
import { draftHubAddress } from "../hub-address";
import { ReportActions } from "./TransferReport";
import { profiles, type Layer, type Page, type State } from "./workspace";
import {
  chordOf,
  commandHits,
  commands,
  matchChord,
  rebind,
  registry,
  validateChord,
} from "./commands";
import type { Controller } from "./controller";
import { plugin, unavailable } from "../plugins";
import { fileSize } from "./Asset";

const PluginManager = lazy(() =>
  import("./PluginManager").catch(() => ({
    default: () => (
      <p role="alert">Couldn’t open the plugin manager. Reconnect and reload Damai to try again.</p>
    ),
  })),
);
const loadHosted = plugin(
  "hosted",
  import.meta.env.MODE === "desktop" ? unavailable : () => import("../vault/hosted"),
);

const s = stylex.create({
  root: {
    width: "100%",
    height: "100%",
    display: "flex",
    flexDirection: "column",
  },
  header: {
    paddingInline: 21,
    height: 54,
    gap: 10,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: t.border,
    flexShrink: 0,
  },
  title: { fontSize: "15px", fontWeight: 600, letterSpacing: "-.024em" },
  nav: {
    overflowX: "auto",
    display: "flex",
    flexShrink: 0,
    gap: 2,
    padding: "8px 10px",
    borderBottom: "1px solid var(--border)",
  },
  navItem: {
    flexGrow: 1,
    minHeight: 32,
    whiteSpace: "nowrap",
    fontSize: d.small,
    paddingInline: 6,
    color: t.muted,
    "@media (pointer:coarse)": { minHeight: 44 },
  },
  form: { paddingBlock: 13, gap: 10 },
  filter: { marginBottom: 10 },
  content: {
    overflow: "auto",
    padding: "16px 23px 34px",
    overscrollBehavior: "contain",
    minWidth: 0,
    flexGrow: 1,
    minHeight: 0,
    overflowWrap: "anywhere",
  },
  label: { fontSize: d.small, fontWeight: 520, color: t.faint, marginTop: 16, marginBottom: 3 },
  line: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    paddingBlock: 11,
    minHeight: 44,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: t.border,
  },
  toggle: {
    width: 31,
    height: 18,
    position: "relative",
    borderRadius: 12,
    backgroundColor: t.edge,
    flexShrink: 0,
    transitionProperty: "background-color",
    transitionDuration: d.enter,
  },
  enabled: { backgroundColor: t.accent },
  knob: {
    display: "block",
    backgroundColor: "#fff",
    width: 14,
    height: 14,
    borderRadius: 10,
    position: "absolute",
    top: 2,
    left: 2,
    boxShadow: "0 1px 3px #0002",
    transitionProperty: "transform",
    transitionDuration: d.enter,
    transitionTimingFunction: d.ease,
  },
  shifted: { transform: "translateX(13px)" },
  stack: { display: "flex", flexDirection: "column", gap: 8, minWidth: 0 },
  gap: { gap: 8 },
  wrap: { flexWrap: "wrap", gap: 8 },
  switch: { display: "flex", gap: 3, padding: 3, borderRadius: d.m, backgroundColor: t.well },
  option: {
    fontSize: d.small,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    minHeight: 26,
    minWidth: 32,
    paddingInline: 8,
    borderRadius: 5,
    color: { default: t.muted, ":hover": t.ink },
  },
  checked: { boxShadow: t.miniShadow, color: t.ink, backgroundColor: t.pop },
  token: { fontSize: d.small, fontVariantNumeric: "tabular-nums", color: t.muted },
  slider: {
    width: "30%",
    minWidth: 78,
    height: 24,
    borderRadius: d.s,
    cursor: "pointer",
    outlineOffset: 2,
    touchAction: "pan-y",
    "@media(pointer:coarse)": { height: 30 },
  },
  search: {
    position: "sticky",
    top: -16,
    zIndex: 2,
    minHeight: 46,
    gap: 8,
    backgroundColor: t.pop,
    borderBottomStyle: "solid",
    borderBottomColor: t.border,
    borderBottomWidth: 1,
    color: t.muted,
    paddingInline: 2,
  },
  input: { outlineStyle: "none", color: t.ink, minHeight: 38, letterSpacing: "-.012em" },
  capture: {
    borderRadius: d.m,
    boxShadow: t.miniShadow,
    padding: "5px 7px",
    color: t.muted,
    fontSize: d.small,
    minWidth: 72,
    backgroundColor: { default: t.pop, ":hover": t.hover },
    textAlign: "center",
  },
  recording: {
    backgroundColor: t.accentSoft,
    color: t.accent,
    boxShadow: "inset 0 0 0 1px var(--ring)",
  },
  keyRow: { display: "flex", gap: 8, minHeight: 44, alignItems: "center" },
  pills: { fontSize: "11.5px", fontFamily: d.mono, color: t.faint, overflowWrap: "anywhere" },
  warning: { fontSize: d.small, lineHeight: 1.45, color: t.danger },
  btn: { fontSize: d.small, paddingInline: 8 },
  hr: { marginTop: 19, marginBottom: 15 },
  text: { lineHeight: 1.6, fontSize: d.ui, color: t.muted, overflowWrap: "anywhere" },
  block: {
    display: "block",
    backgroundColor: t.panel,
    borderRadius: d.m,
    padding: "10px 12px",
    color: t.muted,
    fontFamily: d.mono,
    fontSize: d.small,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
});
type Props = { c: Controller; state: State; page: Page };
const pages = [
  ["writing", "Editor", Type],
  ["shortcuts", "Shortcuts", Keyboard],
  ["plugins", "Plugins", Blocks],
  ["vault", "Vaults", FolderOpen],
  ["sync", "Sync and agents", RefreshCw],
] as const;
function Group({ mobile, children }: { mobile: boolean; children: ReactNode }) {
  return mobile ? (
    <div {...stylex.props(p.group, android && p.segmented)}>{children}</div>
  ) : (
    <>{children}</>
  );
}

function Caption({ mobile, children }: { mobile: boolean; children: ReactNode }) {
  return <h3 {...stylex.props(mobile ? [p.label, android && p.mdLabel] : s.label)}>{children}</h3>;
}

function Setting({
  label,
  help,
  children,
  mobile,
  stack,
}: {
  label: string;
  help?: string;
  children: ReactNode;
  mobile: boolean;
  stack?: boolean;
}) {
  return (
    <div
      data-setting={mobile ? undefined : label}
      {...stylex.props(
        mobile ? [p.cell, android ? p.mdCell : p.hairline, p.wrap, stack && p.stack] : s.line,
      )}
    >
      <div {...stylex.props(!(mobile && stack) && ui.fill, mobile && !stack && p.settingLabel)}>
        {label}
        {help && <p {...stylex.props(mobile ? p.help : ui.tip)}>{help}</p>}
      </div>
      {children}
    </div>
  );
}

function Writing({ c, state: { settings, mobile } }: Props) {
  const w = c.w;
  const themes = (
    [
      ["system", "System"],
      ["light", "Light"],
      ["dark", "Dark"],
    ] as const
  ).map(([theme, name]) => {
    const selected = theme === settings.theme;
    return (
      <button
        type="button"
        key={theme}
        title={name}
        aria-label={name}
        aria-pressed={selected}
        {...stylex.props(mobile ? [p.theme, selected && p.ink] : [s.option, selected && s.checked])}
        onClick={() => w.settings({ theme })}
      >
        {mobile ? (
          <>
            <span
              aria-hidden
              {...stylex.props(
                p.example,
                theme === "dark" && p.exampleDark,
                theme === "system" && p.exampleBoth,
                selected && p.picked,
              )}
            >
              <span {...stylex.props(theme === "system" && p.split)}>Aa</span>
            </span>
            {name}
          </>
        ) : (
          name
        )}
      </button>
    );
  });
  return (
    <>
      <Group mobile={mobile}>
        {mobile ? (
          <div
            role="group"
            aria-label="Theme"
            {...stylex.props(p.cell, android ? p.mdCell : p.hairline, p.themes)}
          >
            {themes}
          </div>
        ) : (
          <Setting mobile={false} label="Theme">
            <div {...stylex.props(s.switch)}>{themes}</div>
          </Setting>
        )}
        <Setting mobile={mobile} label="Typeface">
          <div
            role="group"
            aria-label="Typeface"
            {...stylex.props(mobile ? [p.face, android && p.mdFace] : s.switch)}
          >
            {(["sans", "serif", "mono"] as const).map((font) => (
              <button
                type="button"
                key={font}
                {...stylex.props(
                  mobile
                    ? [
                        p.font,
                        android && p.mdFont,
                        font === settings.font && (android ? p.pickedFont : p.selected),
                      ]
                    : [s.option, font === settings.font && s.checked],
                )}
                style={{ fontFamily: "var(--" + font + ")" }}
                aria-pressed={font === settings.font}
                onClick={() => w.settings({ font })}
              >
                {font[0].toUpperCase() + font.slice(1)}
              </button>
            ))}
          </div>
        </Setting>
      </Group>
      {mobile && <div {...stylex.props(p.space)} />}
      <Group mobile={mobile}>
        {(
          [
            ["fontSize", "Text size", 12, 26, 1, " px"],
            ["measure", "Line width", 42, 116, 1, " ch"],
            ["lineHeight", "Line height", 1.25, 2.2, 0.01, ""],
          ] as const
        ).map(([key, name, min, max, step, suffix]) => {
          const value = settings[key] + suffix;
          const slider = (
            <input
              type="range"
              aria-label={name}
              min={min}
              max={max}
              step={step}
              value={settings[key]}
              {...stylex.props(mobile ? [p.slider, android && p.mdSlider] : s.slider)}
              aria-valuetext={value}
              style={
                {
                  "--amount": ((settings[key] - min) / (max - min)) * 100 + "%",
                } as React.CSSProperties
              }
              onChange={(e) => w.settings({ [key]: Number(e.target.value) })}
            />
          );
          return mobile ? (
            <label
              key={key}
              {...stylex.props(p.cell, android ? p.mdCell : p.hairline, p.sliderRow)}
            >
              <span {...stylex.props(p.sliderLabel)}>
                {name}
                <span {...stylex.props(p.metric)}>{value}</span>
              </span>
              {slider}
            </label>
          ) : (
            <Setting mobile={false} label={name} key={key}>
              <span {...stylex.props(s.token)}>{value}</span>
              {slider}
            </Setting>
          );
        })}
      </Group>
      <Caption mobile={mobile}>Editing</Caption>
      <Group mobile={mobile}>
        {!mobile && (
          <Setting mobile={false} label="Tab width">
            <div role="group" aria-label="Tab width" {...stylex.props(s.switch)}>
              {([2, 4] as const).map((tabSize) => (
                <button
                  type="button"
                  key={tabSize}
                  {...stylex.props(s.option, tabSize === settings.tabSize && s.checked)}
                  aria-pressed={tabSize === settings.tabSize}
                  onClick={() => w.settings({ tabSize })}
                >
                  {tabSize} spaces
                </button>
              ))}
            </div>
          </Setting>
        )}
        {(
          [
            ["vim", "Vim keys", "In normal mode, hold a moment after Space to see shortcuts."],
            ["live", "Live preview"],
            ["wrap", "Wrap long lines"],
            ["lineNumbers", "Line numbers"],
            ["spellcheck", "Check spelling"],
            ["reading", "Read only", "Prevent typing while you read."],
          ] as const
        ).map(([key, name, detail]) => {
          const on = settings[key];
          const help = key === "vim" && !on ? undefined : detail;
          const action = (
            <button
              key={key}
              type="button"
              role="switch"
              aria-checked={on}
              aria-label={name}
              aria-describedby={mobile && help ? "help-" + key : undefined}
              {...stylex.props(
                mobile
                  ? [p.cell, android ? p.mdCell : p.hairline, p.pressable]
                  : [s.toggle, on && s.enabled],
              )}
              onClick={() => w.settings({ [key]: !on })}
            >
              {mobile ? (
                <>
                  <span {...stylex.props(ui.fill)}>
                    {name}
                    {help && (
                      <span id={"help-" + key} {...stylex.props(p.help)}>
                        {help}
                      </span>
                    )}
                  </span>
                  <span aria-hidden {...stylex.props(p.switch, android && p.mdSwitch, on && p.on)}>
                    <span
                      {...stylex.props(
                        p.knob,
                        android && p.mdKnob,
                        on && (android ? p.mdMoved : p.moved),
                      )}
                    >
                      {android && on && <Material name="check" size={16} />}
                    </span>
                  </span>
                </>
              ) : (
                <span {...stylex.props(s.knob, on && s.shifted)} />
              )}
            </button>
          );
          return mobile ? (
            action
          ) : (
            <Setting mobile={false} label={name} help={help} key={key}>
              {action}
            </Setting>
          );
        })}
      </Group>
    </>
  );
}
function Shortcuts({ c, state: { settings, mobile } }: Props) {
  const [q, query] = useState(""),
    [record, start] = useState(""),
    [conflict, set] = useState<{ id: string; chord: string }>();
  const [failure, report] = useState("");
  const hits = useMemo(() => commandHits(q, commands), [q]);
  function assign(id: string, chord?: string) {
    c.w.settings({ keymap: rebind(settings, id, chord) });
    set(undefined);
    start("");
    report("");
  }
  return (
    <>
      <div {...stylex.props(ui.row, mobile ? p.search : s.search)}>
        <div {...stylex.props(ui.row, ui.fill, mobile ? p.query : s.gap)}>
          {mobile && android ? (
            <Material name="search" />
          ) : (
            <Search size={mobile ? 20 : 16} aria-hidden />
          )}
          <input
            {...stylex.props(ui.fill, s.input, mobile && p.input)}
            placeholder="Filter shortcuts…"
            value={q}
            aria-label="Filter shortcuts"
            onChange={(e) => query(e.target.value)}
          />
        </div>
        <Button
          xstyle={mobile ? p.plain : [ui.quiet, s.btn]}
          onClick={() => {
            c.w.settings({ keymap: {} });
            start("");
            set(undefined);
            report("");
          }}
        >
          Reset all
        </Button>
      </div>
      {mobile && !q && (
        <p {...stylex.props(p.caption)}>Use a hardware keyboard to change shortcuts.</p>
      )}
      <Group mobile={mobile}>
        {hits.map(({ id, name }) => {
          const binding = c.key(id);
          const shortcut =
            mobile && binding
              ? android
                ? keyNames(binding).join(" ").replace("⇧", "Shift")
                : keyNames(binding).join("")
              : undefined;
          return (
            <div
              key={id}
              {...stylex.props(mobile && [p.cell, android ? p.mdCell : p.hairline, p.shortcut])}
            >
              <div {...stylex.props(s.keyRow, mobile && p.keyRow)}>
                {mobile ? (
                  <span {...stylex.props(ui.fill, p.command)}>{name}</span>
                ) : (
                  <Label>{name}</Label>
                )}
                {Object.hasOwn(settings.keymap, id) && (
                  <Icon
                    label={"Reset " + name}
                    size={mobile ? 19 : 14}
                    xstyle={mobile && p.close}
                    icon={RotateCcw}
                    onClick={() => assign(id)}
                  />
                )}
                <button
                  data-capture={record === id || undefined}
                  aria-label={"Shortcut for " + name}
                  aria-description={shortcut}
                  title="Press a shortcut. Backspace to remove, Escape to cancel."
                  {...stylex.props(mobile ? p.capture : s.capture, record === id && s.recording)}
                  onClick={(event) => {
                    // Safari does not move focus to a button on pointer activation.
                    event.currentTarget.focus({ preventScroll: true });
                    start(mobile && record === id ? "" : id);
                    set(undefined);
                    report("");
                  }}
                  onBlur={() => {
                    if (record === id) start("");
                  }}
                  onKeyDown={(e) => {
                    if (record !== id) return;
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.key === "Escape") {
                      start("");
                      report("");
                      return;
                    }
                    if (e.key === "Backspace" || e.key === "Delete") {
                      assign(id, "");
                      return;
                    }
                    const value = chordOf(e.nativeEvent);
                    if (!value) return;
                    if (!validateChord(value)) {
                      report("Include a modifier or use a function key.");
                      return;
                    }
                    const prior = matchChord(settings, value);
                    if (prior && prior !== id) {
                      set({ id, chord: value });
                      start("");
                      report("");
                      return;
                    }
                    assign(id, value);
                  }}
                >
                  {record === id ? (
                    "Press keys…"
                  ) : binding ? (
                    mobile ? (
                      <kbd {...stylex.props(p.chord)}>{shortcut}</kbd>
                    ) : (
                      <Keys chord={binding} />
                    )
                  ) : (
                    "Set"
                  )}
                </button>
              </div>
              {record === id && (
                <p role="status" {...stylex.props(mobile ? p.helpRow : ui.tip)}>
                  {failure || "Backspace clears the binding. Escape cancels."}
                </p>
              )}
              {conflict?.id === id && (
                <div {...stylex.props(ui.row, s.wrap)}>
                  <span {...stylex.props(ui.fill, mobile ? [p.help, p.command] : ui.tip)}>
                    Used by {registry.get(matchChord(settings, conflict.chord)!)?.name}.
                  </span>
                  <Button xstyle={mobile && p.plain} onClick={() => set(undefined)}>
                    Cancel
                  </Button>
                  <Button
                    xstyle={mobile ? p.button : ui.outline}
                    onClick={() => assign(id, conflict.chord)}
                  >
                    Reassign
                  </Button>
                </div>
              )}
            </div>
          );
        })}
      </Group>
      {!hits.length && <p {...stylex.props(mobile ? p.note : ui.tip)}>No matching actions.</p>}
    </>
  );
}
type Prompt = Extract<Layer, { type: "prompt" }>;
const drafts = new WeakMap<Controller, Partial<Record<Prompt["kind"], string>>>();

function VaultName({ c, prompt, mobile }: { c: Controller; prompt: Prompt; mobile: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [failure, error] = useState("");
  const [busy, pending] = useState(false);
  const creating = prompt.kind === "vault";
  const title = creating ? "New vault" : "Rename vault";
  useLayoutEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  function clear() {
    const draft = drafts.get(c);
    if (draft) delete draft[prompt.kind];
  }
  return (
    <form
      {...stylex.props(
        ui.col,
        s.form,
        mobile && [p.cell, android ? p.mdCell : p.hairline, p.stack],
      )}
      onSubmit={(e) => {
        e.preventDefault();
        if (busy) return;
        pending(true);
        void c
          .submit(prompt, input.current!.value)
          .then(clear)
          .catch((e) => {
            error(e instanceof Error ? e.message : "Couldn’t save.");
            pending(false);
            input.current?.focus();
          });
      }}
    >
      <label {...stylex.props(s.stack)}>
        {title}
        <input
          ref={input}
          {...stylex.props(ui.field, mobile && p.field)}
          defaultValue={drafts.get(c)?.[prompt.kind] ?? prompt.value}
          placeholder="Vault name"
          aria-invalid={!!failure}
          readOnly={busy}
          onChange={(e) => {
            drafts.set(c, { ...drafts.get(c), [prompt.kind]: e.target.value });
            if (failure) error("");
          }}
          spellCheck={false}
          autoComplete="off"
        />
      </label>
      <p {...stylex.props(mobile ? p.help : ui.tip)}>
        {creating
          ? "Starts empty on this device. Your existing vault stays separate."
          : "Changes the name on this device. Files stay in this vault."}
      </p>
      {failure && (
        <p role="alert" {...stylex.props(s.warning)}>
          {failure}
        </p>
      )}
      <div {...stylex.props(ui.row, s.gap)}>
        <span {...stylex.props(ui.fill)} />
        <Button
          disabled={busy}
          xstyle={mobile && p.plain}
          onClick={() => {
            clear();
            c.dismiss();
          }}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={busy} xstyle={mobile ? [p.button, p.primary] : ui.primary}>
          {creating ? "Create" : "Save"}
        </Button>
      </div>
    </form>
  );
}
function Vaults({ c, state }: Props) {
  const { w } = c;
  const { mobile } = state;
  const action = mobile ? p.plain : ui.outline;
  const [filter, query] = useState("");
  const prompt = state.layer?.type === "prompt" ? state.layer : undefined;
  const vaults = desktop ? [] : profiles();
  const filtered = vaults.filter((vault) =>
    vault.name.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  const stats = useMemo(() => {
    const list = w.catalog(state.revision).filter((e) => !e.deleted),
      notes = list.filter((f) => f.kind === "note").length;
    return (
      notes.toLocaleString() +
      (notes === 1 ? " note · " : " notes · ") +
      (list.length - notes).toLocaleString() +
      (list.length - notes === 1 ? " attachment · " : " attachments · ") +
      fileSize(
        list.reduce(
          (sum, e) => sum + (e.asset?.size ?? new TextEncoder().encode(e.text).byteLength),
          0,
        ),
      ).replace(" ", "\u00a0")
    );
  }, [w, state.revision]);
  return (
    <>
      <Group mobile={mobile}>
        {prompt ? <VaultName key={prompt.kind} c={c} prompt={prompt} mobile={mobile} /> : null}
        <Setting
          mobile={mobile}
          label={w.profile.name}
          help={w.vault.replica ? stats : "Folder on disk · " + stats}
        >
          {w.vault.replica ? (
            <Button disabled={!!prompt} xstyle={action} onClick={() => c.ask("label")}>
              Rename
            </Button>
          ) : (
            <Button
              xstyle={action}
              onClick={() =>
                void w.vault.refresh().then(() => w.notify("Folder rescanned."), w.error)
              }
            >
              Rescan
            </Button>
          )}
        </Setting>
      </Group>
      {mobile && <div {...stylex.props(p.space)} />}
      <Group mobile={mobile}>
        <Setting
          mobile={mobile}
          label="Import"
          help="Copy files here and leave originals alone."
          stack={mobile}
        >
          <div {...stylex.props(ui.row, s.gap, mobile && p.fileButtons)}>
            <Button xstyle={mobile ? [p.button, p.wide] : ui.outline} onClick={() => c.choose()}>
              {mobile &&
                (android ? (
                  <Material name="description" size={20} />
                ) : (
                  <File size={17} aria-hidden />
                ))}
              Files
            </Button>
            <Button
              xstyle={mobile ? [p.button, p.wide] : ui.outline}
              onClick={() => c.choose(true)}
            >
              {mobile &&
                (android ? (
                  <Material name="folder_open" size={20} />
                ) : (
                  <FolderOpen size={19} aria-hidden />
                ))}
              Folder
            </Button>
          </div>
        </Setting>
        {!desktop && (
          <Setting mobile={mobile} label="Export ZIP" help="Notes and attachments outside Trash.">
            <Button xstyle={action} onClick={() => c.run("vault.export")}>
              Export
            </Button>
          </Setting>
        )}
        {w.vault.replica && !window.damaiNative && (
          <Setting
            mobile={mobile}
            label="Full backup"
            help="Unencrypted notes, history, Trash, attachments and preferences. Restore creates a new vault."
            stack={mobile}
          >
            <div {...stylex.props(ui.row, s.gap)}>
              <Button
                xstyle={action}
                disabled={!!state.transfer}
                onClick={() => void c.backupVault().catch(w.error)}
              >
                Back up
              </Button>
              <Button
                xstyle={action}
                disabled={!!state.transfer}
                onClick={() => {
                  const input = document.createElement("input");
                  input.type = "file";
                  input.accept = ".damai";
                  input.onchange = () => {
                    const file = input.files?.[0];
                    if (file) void c.restoreBackup(file).catch(w.error);
                  };
                  input.click();
                }}
              >
                Restore copy
              </Button>
            </div>
          </Setting>
        )}
        <ReportActions c={c} />
        <Setting mobile={mobile} label="Trash">
          <Button xstyle={action} onClick={() => c.pick("trash")}>
            View
          </Button>
        </Setting>
      </Group>
      {desktop ? (
        <Setting
          mobile={mobile}
          label="Open another vault"
          help="Your changes are saved before switching folders."
        >
          <Button xstyle={action} onClick={() => c.run("vault.switch")}>
            Open folder…
          </Button>
        </Setting>
      ) : (
        <>
          <Caption mobile={mobile}>On this device</Caption>
          {vaults.length > 6 && (
            <input
              type="search"
              aria-label="Filter vaults"
              placeholder="Filter vaults"
              value={filter}
              onChange={(e) => query(e.target.value)}
              {...stylex.props(ui.field, mobile && p.field, s.filter)}
            />
          )}
          {!filtered.length && <p {...stylex.props(ui.tip)}>No matching vaults.</p>}
          <Group mobile={mobile}>
            {filtered.map((profile) => (
              <button
                key={profile.id}
                disabled={!!state.transfer}
                aria-current={profile.id === w.profile.id || undefined}
                {...stylex.props(
                  mobile ? [p.cell, android ? p.mdCell : p.hairline, p.pressable] : ui.listItem,
                )}
                onClick={() => {
                  if (profile.id !== w.profile.id) void w.switch(profile).catch(w.error);
                }}
              >
                {mobile && android ? (
                  <Material name="folder" />
                ) : (
                  <FolderOpen size={mobile ? 21 : 15} aria-hidden />
                )}
                {mobile ? (
                  <span {...stylex.props(ui.fill)}>{profile.name}</span>
                ) : (
                  <Label>{profile.name}</Label>
                )}
                {profile.id === w.profile.id ? (
                  <span {...stylex.props(mobile && ui.accent)}>
                    {mobile && android ? (
                      <Material name="check" />
                    ) : (
                      <Check size={mobile ? 21 : 16} aria-hidden />
                    )}
                  </span>
                ) : (
                  !(mobile && android) && <ChevronRight size={mobile ? 18 : 14} aria-hidden />
                )}
              </button>
            ))}
            <button
              type="button"
              {...stylex.props(
                mobile
                  ? [p.cell, android ? p.mdCell : p.hairline, p.pressable, ui.accent]
                  : [ui.action, s.label],
              )}
              disabled={!!prompt || !!state.transfer}
              onClick={() => c.ask("vault")}
            >
              {mobile && (android ? <Material name="add" /> : <Plus size={21} aria-hidden />)}
              New vault
            </button>
          </Group>
          <p {...stylex.props(mobile ? p.note : ui.tip)}>
            {w.vault.replica
              ? "Clearing browser or app storage removes local copies. Export your work or pair it with a hub to keep another copy."
              : "This folder saves directly to disk. Only unsaved drafts and preferences stay in the browser."}
          </p>
        </>
      )}
    </>
  );
}

// Keep the unfinished address in this workspace only. The key and connection
// review belong to the mounted setup page and disappear when leaving it.
const addresses = new WeakMap<Controller, string>();
function Connection(props: Props) {
  const { sync } = props.c.w;
  const status = useSyncExternalStore(sync.subscribe, sync.snapshot);
  // Drop credentials, reviews and previews when this or another tab rebinds.
  return (
    <ConnectionForm key={status.binding?.generation ?? "private"} {...props} status={status} />
  );
}
function ConnectionForm({
  c,
  state,
  status: connection,
}: Props & { status: import("../vault/sync").SyncStatus }) {
  const { w } = c,
    sync = w.sync;
  const { mobile } = state;
  const action = mobile ? p.button : ui.outline;
  const primary = mobile ? [p.button, p.primary] : ui.primary;
  const { binding, phase, message } = connection;
  const hostedSetup = usePluginEnabled("hosted");
  const native = window.damaiNative,
    local = native?.hubOrigin ?? location.origin;
  const [url, change] = useState(binding?.origin ?? addresses.get(c) ?? local);
  const [cloud, setCloud] = useState(!!binding?.hub.hosted);
  const [slug, setSlug] = useState(binding?.hub.hosted?.slug ?? "notes");
  const [generated, showGenerated] = useState(false);
  const [key, secret] = useState("");
  const [checked, verify] = useState<Awaited<ReturnType<typeof sync.check>>>();
  const [busy, working] = useState(false),
    [status, say] = useState(""),
    [error, failure] = useState("");
  const [config, preview] = useState<Awaited<ReturnType<typeof sync.config>>>();
  const paired = !!binding && phase !== "locked";
  const [hosted, setHosted] = useState<Awaited<ReturnType<typeof loadHosted>>>();
  const [attempt, retry] = useState(0);
  const wantHosted = !!w.vault.replica && cloud && !paired && (!native || !!native.hubOrigin);
  // Load local code when Workbench is selected. Sign-in must still open
  // its window synchronously within the user gesture, including on Safari.
  useEffect(() => {
    if (!wantHosted || hosted) return;
    let active = true;
    void loadHosted().then(
      (provider) => {
        if (active) setHosted(provider);
      },
      () => {
        if (active) failure("Couldn’t load Workbench sync.");
      },
    );
    return () => {
      active = false;
    };
  }, [wantHosted, hosted, attempt]);
  function run(task: () => Promise<void>) {
    working(true);
    failure("");
    say("");
    void task()
      .catch((e) => failure(e instanceof Error ? e.message : "Unable to connect."))
      .finally(() => working(false));
  }
  if (!w.vault.replica)
    return (
      <Group mobile={mobile}>
        <Setting
          mobile={mobile}
          label="Folder on disk"
          help="Files are saved directly to this folder. External edits appear automatically. Damai sync and version history are off."
        >
          <Button
            xstyle={action}
            onClick={() =>
              run(async () => {
                await w.vault.refresh();
                say("Folder rescanned.");
              })
            }
          >
            Rescan
          </Button>
        </Setting>
        {error && <p role="alert">{error}</p>}
        {status && <p role="status">{status}</p>}
      </Group>
    );
  return (
    <div {...stylex.props(s.stack, mobile && p.connection)}>
      <p {...stylex.props(mobile ? p.prose : s.text)}>
        Notes in <strong>{w.profile.name}</strong> · Journal sync is separate.
      </p>
      {binding && (
        <code {...stylex.props(s.block, mobile && p.code)}>
          {binding.hub.label}
          {"\n"}
          {binding.origin}
        </code>
      )}
      <Group mobile={mobile}>
        <Setting
          mobile={mobile}
          label="Sync"
          help={
            message ??
            (binding
              ? binding.hub.hosted
                ? binding.hub.label + " · encrypted"
                : binding.origin
              : "Saved on this device")
          }
          stack={!!binding}
        >
          {binding && (
            <div {...stylex.props(ui.row, s.wrap)}>
              {paired && (
                <Button disabled={busy} xstyle={action} onClick={() => run(() => sync.now())}>
                  {phase === "offline" || phase === "error" ? "Retry sync" : "Sync now"}
                </Button>
              )}
              <Button
                xstyle={mobile && [p.plain, ui.danger]}
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await sync.detach();
                    preview(undefined);
                    verify(undefined);
                    secret("");
                  })
                }
              >
                Disconnect
              </Button>
            </div>
          )}
        </Setting>
      </Group>
      {!paired &&
        (native && !native.hubOrigin ? (
          <p {...stylex.props(mobile ? p.prose : s.text)}>
            This build is offline only. Import and export files from Vaults.
          </p>
        ) : (
          <>
            {!native && !binding && (
              <div {...stylex.props(ui.row, s.wrap)}>
                {(hostedSetup ? ["Local hub", "Workbench"] : ["Local hub"]).map((name, index) => (
                  <Button
                    key={name}
                    aria-pressed={cloud === !!index}
                    xstyle={cloud === !!index ? primary : action}
                    disabled={busy}
                    onClick={() => {
                      if (cloud === !!index) return;
                      setCloud(!!index);
                      verify(undefined);
                      secret("");
                      failure("");
                      showGenerated(false);
                      change(index ? "https://api.zsheng.app" : (addresses.get(c) ?? local));
                    }}
                  >
                    {name}
                  </Button>
                ))}
              </div>
            )}
            {cloud ? (
              <p {...stylex.props(mobile ? p.prose : s.text)}>
                This pilot requires an enabled Workbench server. Sign in with Google through
                Workbench. Your vault key encrypts notes and attachments before upload. Save it
                separately. You’ll need it on every device and after reloading.
              </p>
            ) : (
              <p {...stylex.props(mobile ? p.prose : s.text)}>
                A hub keeps a second copy of this vault and lets local agents read and edit it. Use
                a separate hub for each vault.
              </p>
            )}
            <label {...stylex.props(s.stack)}>
              <span {...stylex.props(mobile && p.fieldLabel)}>
                {cloud ? "Workbench address" : "Hub address"}
              </span>
              <input
                {...stylex.props(ui.field, mobile && p.field)}
                type="url"
                value={url}
                disabled={!!native || busy || !!binding}
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => {
                  if (!cloud) addresses.set(c, draftHubAddress(e.target.value));
                  change(e.target.value);
                  showGenerated(false);
                  verify(undefined);
                  secret("");
                }}
              />
            </label>
            {wantHosted && !hosted && error && (
              <Button
                xstyle={action}
                onClick={() => {
                  failure("");
                  retry(attempt + 1);
                }}
              >
                Retry
              </Button>
            )}
            {cloud && hosted && (
              <>
                <Button
                  xstyle={action}
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      window.open(hosted.signInUrl(url), "_blank", "noopener,noreferrer");
                    })
                  }
                >
                  Sign in with Google
                </Button>
                <label {...stylex.props(s.stack)}>
                  Vault name
                  <input
                    {...stylex.props(ui.field, mobile && p.field)}
                    disabled={busy || !!binding}
                    value={slug}
                    onChange={(e) => {
                      setSlug(e.target.value);
                      verify(undefined);
                    }}
                    autoComplete="off"
                  />
                </label>
                <label {...stylex.props(s.stack)}>
                  Vault key
                  <input
                    {...stylex.props(ui.field, mobile && p.field)}
                    disabled={busy}
                    type={generated ? "text" : "password"}
                    value={key}
                    onChange={(e) => {
                      secret(e.target.value);
                      verify(undefined);
                    }}
                    autoComplete="off"
                    spellCheck={false}
                  />
                </label>
                {!binding && !key && (
                  <Button
                    xstyle={action}
                    disabled={busy}
                    onClick={() => {
                      secret(hosted.newVaultKey());
                      showGenerated(true);
                      verify(undefined);
                    }}
                  >
                    Generate key for a new vault
                  </Button>
                )}
                {generated && key && (
                  <Button xstyle={action} onClick={() => showGenerated(false)}>
                    Hide key
                  </Button>
                )}
              </>
            )}
            {!cloud &&
              (url.replace(/\/$/, "") !== location.origin ||
                !!native ||
                location.protocol === "https:") && (
                <label {...stylex.props(s.stack)}>
                  <span {...stylex.props(mobile && p.fieldLabel)}>
                    Pairing key · this session only
                  </span>
                  <input
                    {...stylex.props(ui.field, mobile && p.field)}
                    type="password"
                    disabled={busy}
                    value={key}
                    onChange={(e) => {
                      secret(e.target.value);
                      verify(undefined);
                    }}
                    autoComplete="off"
                  />
                </label>
              )}
            {!checked ? (
              <Button
                disabled={busy || (cloud && !hosted)}
                xstyle={action}
                onClick={() =>
                  run(async () => {
                    if (!cloud) verify(await sync.check(url, key));
                    else if (hosted)
                      verify(
                        await hosted.reviewHosted(url, slug, key, new AbortController().signal),
                      );
                  })
                }
              >
                Check connection
              </Button>
            ) : (
              <>
                <code {...stylex.props(s.block, mobile && p.code)}>
                  {checked.pair.origin}
                  {"\n"}
                  {checked.hub.label}
                  {"\n"}
                  {checked.hub.id}
                </code>
                <p {...stylex.props(mobile ? p.prose : s.text)}>
                  Connecting sends all {w.vault.entries.size.toLocaleString()} files, including
                  Trash, to this hub and imports its files.{" "}
                  {cloud
                    ? "Your vault key stays on this device. Confirm the account above before connecting."
                    : "Other connected devices and agents can edit them."}
                </p>
                <Button
                  disabled={busy}
                  xstyle={primary}
                  onClick={() =>
                    run(async () => {
                      if (!w.vault.entries.size) w.update({ catchup: true });
                      await sync.attach(checked);
                      addresses.delete(c);
                      verify(undefined);
                      secret("");
                    })
                  }
                >
                  Connect this vault
                </Button>
              </>
            )}
          </>
        ))}
      {error && (
        <p role="alert" {...stylex.props(s.warning)}>
          {error}
        </p>
      )}
      {status && (
        <p role="status" {...stylex.props(mobile ? p.prose : ui.tip)}>
          {status}
        </p>
      )}
      {paired && !binding.hub.hosted && (
        <>
          <h3 {...stylex.props(mobile ? [p.label, android && p.mdLabel, p.topLabel] : s.label)}>
            Shared preferences
          </h3>
          <p {...stylex.props(mobile ? p.prose : ui.tip)}>
            Read editor settings and shortcuts from the hub or share this device’s preferences.
            Pairing keys stay here.
          </p>
          <div {...stylex.props(ui.row, s.wrap)}>
            <Button
              disabled={busy}
              xstyle={action}
              onClick={() => run(async () => preview(await sync.config()))}
            >
              Review hub settings
            </Button>
            {config && (
              <>
                <Button
                  disabled={busy}
                  xstyle={action}
                  onClick={() =>
                    run(async () => {
                      preview(await sync.config({ ...config, settings: state.settings }));
                      say("Settings shared.");
                    })
                  }
                >
                  Share mine
                </Button>
                <Button
                  disabled={busy}
                  xstyle={primary}
                  onClick={() => {
                    w.settings({ ...defaults, ...config.settings } as Settings);
                    say("Applied hub settings.");
                  }}
                >
                  Use hub settings
                </Button>
              </>
            )}
          </div>
          {config && (
            <pre {...stylex.props(s.block, mobile && p.code)}>
              {JSON.stringify(config.settings, null, 2)}
            </pre>
          )}
        </>
      )}
      <h3 {...stylex.props(mobile ? [p.label, android && p.mdLabel, p.topLabel] : s.label)}>
        Agent access
      </h3>
      <p {...stylex.props(mobile ? p.prose : ui.tip)}>
        The Damai CLI works with the hub’s local database. Agents can search, inspect links, and
        edit a specific saved revision.
      </p>
      <code {...stylex.props(s.block, mobile && p.code)}>
        damai list{"\n"}damai search "path:Ideas"{"\n"}damai read "Ideas/Notes.md"
      </code>
    </div>
  );
}
export function Preferences(props: Props) {
  const {
    c,
    state: { mobile, layer },
  } = props;
  const page = !mobile && props.page === "settings" ? "writing" : props.page;
  const menu = page === "settings";
  const nav = useRef<HTMLElement>(null);
  const last = useRef<Page>("writing");
  const back = useRef<HTMLButtonElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const scroll = useRef(new Map<Page, number>());
  const prompting = layer?.type === "prompt";
  useLayoutEffect(() => {
    const node = content.current;
    if (node && !prompting) node.scrollTop = scroll.current.get(page) ?? 0;
    if (prompting) return;
    if (mobile && !menu) back.current?.focus({ preventScroll: true });
    else if (!nav.current?.contains(document.activeElement))
      nav.current
        ?.querySelector<HTMLButtonElement>('[data-page="' + (menu ? last.current : page) + '"]')
        ?.focus();
    if (!menu) last.current = page;
  }, [mobile, page, menu, prompting]);

  const links = pages
    .filter(([key]) => !desktop || (key !== "plugins" && key !== "sync"))
    .map(([key, name, Symbol]) => (
      <button
        type="button"
        key={key}
        data-page={key}
        {...stylex.props(
          mobile
            ? [p.cell, android ? p.mdCell : p.hairline, p.pressable]
            : [ui.action, s.navItem, key === page && ui.selected],
        )}
        onClick={() => c.w.layer({ type: "preferences", page: key })}
        aria-pressed={mobile ? undefined : key === page}
        aria-label={name}
      >
        {mobile && <Symbol size={20} aria-hidden />}
        <span {...stylex.props(mobile && ui.fill)}>{name}</span>
        {mobile && <ChevronRight size={17} {...stylex.props(ui.faint)} aria-hidden />}
      </button>
    ));
  return (
    <div
      {...stylex.props(mobile ? [ui.col, p.phone, android && p.material] : s.root)}
      data-preferences={page}
      data-docked={!mobile || undefined}
      style={mobile && !android ? { font: "-apple-system-body" } : undefined}
    >
      {mobile ? (
        <header {...stylex.props(p.header, android ? p.appBar : p.iosType)}>
          <button
            ref={back}
            type="button"
            aria-label={menu ? "Close settings" : prompting ? "Back to Vaults" : "Back to Settings"}
            onClick={c.dismiss}
            {...stylex.props(p.close)}
          >
            {android ? (
              <Material name="arrow_back" />
            ) : menu ? (
              <X size={20} aria-hidden />
            ) : (
              <ChevronLeft size={24} aria-hidden />
            )}
          </button>
          <h2 {...stylex.props(p.title, android && p.appTitle)}>
            {pages.find(([key]) => key === page)?.[1] ?? "Settings"}
          </h2>
        </header>
      ) : (
        <header {...stylex.props(ui.row, s.header)}>
          <h2 {...stylex.props(s.title, ui.fill)}>Settings</h2>
          <Icon
            label="Close settings"
            icon={X}
            onClick={() => (prompting ? c.w.layer() : c.dismiss())}
          />
        </header>
      )}
      {(!mobile || menu) && (
        <nav
          ref={nav}
          {...stylex.props(mobile ? [p.content, !android && p.iosType] : s.nav)}
          aria-label="Preferences"
        >
          <Group mobile={mobile}>{links}</Group>
        </nav>
      )}
      {!menu && (
        <div
          key={page}
          ref={content}
          {...stylex.props(mobile ? [p.content, !android && p.iosType] : s.content)}
          onScroll={(e) => {
            if (!prompting) scroll.current.set(page, e.currentTarget.scrollTop);
          }}
        >
          {page === "plugins" ? (
            <Suspense fallback={<p role="status">Opening plugins…</p>}>
              <PluginManager c={c} />
            </Suspense>
          ) : page === "writing" ? (
            <Writing {...props} />
          ) : page === "shortcuts" ? (
            <Shortcuts {...props} />
          ) : page === "vault" ? (
            <Vaults {...props} />
          ) : (
            <Connection {...props} />
          )}
        </div>
      )}
    </div>
  );
}
