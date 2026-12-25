import { previewAnnotations } from "./useStudyHighlights";
import { Tooltip } from "@base-ui/react/tooltip";
import { LiftMenuHost } from "@workbench/elements/lift-menu";
import { Toaster } from "../ui";
import "@zsh-eng/text-highlighter/pen.css";
import { createRoot } from "react-dom/client";
import "@workbench/elements/type.css";
import "../styles.css";
import "../calm.css";
import { cleanArticle, cleanByline } from "../content";
import { Study } from "./Study";
import { Shelf, type Entry } from "./Shelf";
import { displayTitle } from "../articles";

const articles: (Entry & { html: string })[] = JSON.parse(
  document.getElementById("samples")!.textContent!,
);
for (const a of articles) a.byline = cleanByline(a.byline);
const dark = matchMedia("(prefers-color-scheme: dark)");
function appearance() {
  document.documentElement.dataset.mode = dark.matches ? "dark" : "light";
}
appearance();
dark.addEventListener("change", appearance);
const container = document.getElementById("root")!;
const root = createRoot(container);
const display = (content: React.ReactNode) =>
  root.render(
    <Tooltip.Provider delay={500}>
      {content}
      <Toaster />
      <LiftMenuHost />
    </Tooltip.Provider>,
  );
const read = async (id: string) => {
  const a = articles.find((item) => item.id === id)!;
  // Parse the disconnected copy in an inert template first. Do not try to
  // fetch publisher media or leave broken image icons in the reading column.
  const template = document.createElement("template");
  template.innerHTML = a.html;
  // Some exports keep a second, zero-padded label glued to every note.
  // Strip it only when the entire list matches its own numbered IDs.
  const notes = Array.from(template.content.querySelectorAll('li[id^="fn:"]'));
  const labels = notes.map((note, i) => {
    const first = note.querySelector(":scope > p")?.firstChild;
    const label = String(i + 1).padStart(2, "0");
    if (note.id !== "fn:" + (i + 1) || !(first instanceof Text)) return;
    const text = first.data.trimStart();
    if (text.startsWith(label) && /^[A-Z]/.test(text.slice(label.length)))
      return { first, label, text };
  });
  if (labels.length > 1 && labels.every((label) => !!label)) {
    for (const { first, label, text } of labels)
      first.data = text.slice(label.length);
  }
  for (const media of template.content.querySelectorAll(
    "source, video, audio, img",
  )) {
    if (
      media instanceof HTMLImageElement &&
      media.getAttribute("src")?.startsWith("data:image/")
    ) {
      media.removeAttribute("srcset");
    } else {
      media.replaceWith(media.getAttribute("alt")?.trim() ?? "");
    }
  }
  return cleanArticle(template.innerHTML, a.url, {
    title: a.title,
    author: a.byline,
  });
};
if (container.hasAttribute("data-shelf")) {
  for (const a of articles)
    a.title = displayTitle(a.title, new URL(a.url).hostname).title;
  const seed = articles
    .filter((a) => !a.place)
    .filter(
      (_, index) =>
        index % Math.max(1, Math.floor(Math.min(20, articles.length) / 4)) ===
        0,
    )
    .slice(0, 3)
    .map((a) => a.id);
  history.scrollRestoration = "manual";
  const render = () =>
    display(
      <Shelf
        articles={articles}
        scope="offline"
        annotations={previewAnnotations(articles)}
        read={read}
        seed={seed}
        current={location.hash.slice(1).split("/")[0]!}
        passage={location.hash.split("/")[1]}
        navigate={(id, replace, passage) => {
          const path = (id || "library") + (passage ? "/" + passage : "");
          if (replace) location.replace("#" + path);
          else location.hash = path;
        }}
      />,
    );
  window.addEventListener("hashchange", render);
  window.addEventListener("storage", render);
  window.addEventListener("focus", render);
  render();
} else display(<Study articles={articles} read={read} />);
