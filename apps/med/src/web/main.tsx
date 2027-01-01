import * as stylex from "@stylexjs/stylex";
import { tokens } from "./theme.stylex";
import { createRoot } from "react-dom/client";
import { applyWindowTheme, readInitialTheme } from "../v2/app/use-theme-mode";
import { initializeTheme } from "./themes";
import { authorizeBrowser } from "./data/auth";
import { browserFetch } from "./data/live";
import { startSettingsFile } from "./data/settings-file";
import { watchTitleBar } from "./data/title-bar";
import { routeFirstRun } from "./data/setup";
import "./reset.css";
import "./components/TitleRow.css";

if (import.meta.env.DEV) {
  void import("virtual:stylex:runtime");
  const css = document.createElement("link");
  css.rel = "stylesheet";
  css.href = "/virtual:stylex.css";
  document.head.append(css);
}

const isDesignRoute = ["/design", "/elements"].includes(location.pathname);
const standalone = location.pathname === "/files" || location.pathname.startsWith("/file/");
// Fetch one window while the browser exchanges its launch token. Neither
// window mounts until authorization and any first-run redirect have settled.
const entry = isDesignRoute
  ? import("../v2/design/DesignPage")
  : standalone
    ? import("./StandaloneFiles")
    : import("../v2/app/MedV2App");

async function prepare() {
  if (isDesignRoute) {
    document.title = "Med · Design";
    return;
  }
  watchTitleBar();
  await authorizeBrowser().catch(() => {});
  if (!standalone && location.pathname === "/") await routeFirstRun();
}

// The host can restart with a new set of assets between index.html and
// the first import. Leave the address intact and let the reader retry.
const [loaded] = await Promise.all([entry.catch(() => null), prepare()]);
if (isDesignRoute) initializeTheme();
else applyWindowTheme(readInitialTheme());
// A shortcut can change while the reader is in a thread. Follow the
// agent-editable file over the same live connection as the conversation.
// Opening a v2 window never writes existing browser values into that file.
if (loaded && !isDesignRoute) {
  startSettingsFile(browserFetch, { syncAppearance: false, seed: false });
}

const root = document.getElementById("root");
if (!root) throw new Error("Application root is missing");
const MedWindow = loaded?.default ?? WindowUnavailable;
createRoot(root).render(<MedWindow />);

function WindowUnavailable() {
  return (
    <main {...stylex.props(styles.window)}>
      <span role="alert">Med could not load this window.</span>
      <button type="button" onClick={() => location.reload()} {...stylex.props(styles.retry)}>
        Reload Med
      </button>
    </main>
  );
}

const styles = stylex.create({
  window: {
    height: "100%",
    display: "grid",
    placeContent: "center",
    justifyItems: "center",
    gap: 12,
    backgroundColor: tokens.canvas,
    color: tokens.muted,
    fontFamily: "system-ui, sans-serif",
    fontSize: 14,
  },
  retry: {
    color: tokens.text,
    backgroundColor: tokens.hover,
    borderWidth: 0,
    borderRadius: 8,
    paddingInline: 16,
    minHeight: 40,
    cursor: "pointer",
  },
});
