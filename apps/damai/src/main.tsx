import { attachDesktop, currentFolder, desktop, desktopFolder } from "./desktop";
import "@workbench/workspace-icons/hints.css";
import { installHints } from "@workbench/workspace-icons/hints";
import { createRoot } from "react-dom/client";
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-400-italic.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/inter/latin-700.css";
import "@fontsource/eb-garamond/latin-400.css";
import "@fontsource/eb-garamond/latin-400-italic.css";
import "@fontsource/eb-garamond/latin-600.css";
import "@fontsource/eb-garamond/latin-700.css";
import "./index.css";
import { plugin, unavailable } from "./plugins";
import { Controller } from "./shell/controller";
import { Workspace } from "./shell/workspace";
import { App } from "./App";
import { opensNativeJournal, openNativeJournal } from "./journal/native";

const loadOffline = plugin(
  "offline",
  import.meta.env.MODE === "desktop" ? unavailable : () => import("workbox-window"),
);
const loadStandalone = plugin(
  "standalone",
  import.meta.env.MODE === "desktop" ? unavailable : () => import("./journal/Standalone"),
);

const disposeHints = installHints(document);
import.meta.hot?.dispose(disposeHints);
const root = createRoot(document.getElementById("app")!);
const delay = window.setTimeout(
  () =>
    root.render(
      <div
        role="status"
        style={{ height: "100%", display: "grid", placeContent: "center", color: "#878580" }}
      >
        Opening vault…
      </div>,
    ),
  400,
);
async function start() {
  let w: Workspace;
  if (desktop) {
    const mount = await currentFolder();
    if (!mount) return landing();
    const { FolderVault } = await import("./vault/folder");
    const vault = await FolderVault.connect(desktopFolder(mount));
    w = await Workspace.openBackend(vault, { id: vault.key, name: vault.label });
    attachDesktop(w);
  } else if (
    import.meta.env.VITE_DAMAI_GUIDES_DEMO === "1" &&
    new URLSearchParams(location.search).has("guides")
  ) {
    w = await (await import("./guides/demo")).openDemo();
  } else w = await Workspace.open();
  clearTimeout(delay);
  const c = new Controller(w);
  if (location.hash === "#plugins") w.layer({ type: "preferences", page: "plugins" });
  root.render(<App c={c} />);
  if (
    w.vault.replica &&
    !window.damaiNative &&
    import.meta.env.PROD &&
    "serviceWorker" in navigator
  ) {
    // Keep this build's lazy chunks available until the last window closes.
    // Forcing activation from one tab can interrupt another tab mid-transfer
    // or before its IME input has reached the editor's draft journal.
    const failed = () => {
      if (!navigator.serviceWorker.controller)
        w.notify("Offline launch isn’t available. Keep this tab open.", true);
    };
    const install = () =>
      void loadOffline()
        .then(({ Workbox }) => {
          const worker = new Workbox("/sw.js");
          worker.addEventListener("waiting", () => {
            if (!w.state.hint && !w.state.transfer)
              w.notify("Update ready. Damai will update after all its windows close.");
          });
          worker.addEventListener("redundant", failed);
          return worker.register({ immediate: true });
        })
        .catch(failed);
    // Offline installation downloads the entire build, including plugins.
    // Let the editor render before competing for bandwidth. A background
    // tab may never get an animation frame, so bound the delay.
    const installLater = () => {
      if (window.requestIdleCallback) window.requestIdleCallback(install, { timeout: 1500 });
      else window.setTimeout(install, 0);
    };
    if (document.readyState === "complete") installLater();
    else window.addEventListener("load", installLater, { once: true });
  }
}
void start().catch((error) => {
  clearTimeout(delay);
  if (desktop) void landing(String(error));
  else renderFailure(error);
});
async function landing(message?: string) {
  clearTimeout(delay);
  const { OpenFolder } = await import("./OpenFolder");
  root.render(<OpenFolder message={message} />);
}
async function launchJournal() {
  try {
    if (opensNativeJournal()) return await openNativeJournal();
    const { default: Standalone } = await loadStandalone();
    document.title = "Journal — Damai";
    root.render(<Standalone />);
  } catch (error) {
    renderFailure(error);
  }
}
function renderFailure(error: unknown) {
  root.render(
    <main
      style={{
        height: "100%",
        display: "grid",
        placeContent: "center",
        textAlign: "center",
        gap: 16,
      }}
    >
      <h1>Couldn’t open this vault</h1>
      <p>{error instanceof Error ? error.message : "Check browser storage and try again."}</p>
      <button
        style={{ textAlign: "center", textDecoration: "underline" }}
        onClick={() => location.reload()}
      >
        Try again
      </button>
      <button onClick={() => void launchJournal()}>Open Journal</button>
    </main>,
  );
}
