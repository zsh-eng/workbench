import { useSyncExternalStore, type ComponentType } from "react";
import { Delayed } from "./ui";

// Like Reader, prepare the next screen once and render already-loaded code
// synchronously. Sequential suspense fallbacks can each cost a reveal delay.
function view<P extends object>(load: () => Promise<{ default: ComponentType<P> }>, label: string) {
  let active: ComponentType<P> | "failed" | undefined;
  let pending: Promise<void> | undefined;
  function warm() {
    return (pending ??= load().then(
      (mod) => {
        active = mod.default;
      },
      () => {
        active = "failed";
      },
    ));
  }
  const snapshot = () => active;
  const subscribe = (change: () => void) => {
    let live = true;
    void warm().then(() => {
      if (live) change();
    });
    return () => {
      live = false;
    };
  };
  function Screen(props: P) {
    const Component = useSyncExternalStore(subscribe, snapshot);
    if (Component === "failed")
      return (
        <div className="blank" role="alert">
          <h2>Couldn’t open {label}</h2>
          <p>Reconnect to download the app, then try again.</p>
          <a className="secondary" href="#/library">
            Back to library
          </a>
          <button className="primary" onClick={() => location.reload()}>
            Reload
          </button>
        </div>
      );
    if (!Component)
      return (
        <Delayed>
          <div className="opening" role="status">
            Opening {label}…
          </div>
        </Delayed>
      );
    return <Component {...props} />;
  }
  return Object.assign(Screen, { warm });
}
export const Desk = view(() => import("./notes/Desk"), "editor");
export const Reader = view(() => import("./reader/Reader"), "paper");
export const PDF = view(() => import("./reader/PdfView"), "PDF");
export const Article = view(() => import("./reader/Article"), "article");
export const ArticleSearch = view(() => import("./ArticleSearch"), "articles");

export function prepareReader(withPdf: boolean) {
  void Reader.warm();
  void Article.warm();
  if (withPdf) void PDF.warm();
}

export function whenIdle(task: () => void) {
  if (typeof requestIdleCallback === "function") {
    const id = requestIdleCallback(task, { timeout: 1500 });
    return () => cancelIdleCallback(id);
  }
  const id = window.setTimeout(task, 160);
  return () => clearTimeout(id);
}
