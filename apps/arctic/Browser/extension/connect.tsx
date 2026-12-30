import { createRoot } from "react-dom/client";
import { showToast, dismissToast } from "../src/state";
import { Toaster } from "../src/ui";

// Injected only on Arctic. Reuse this site's live theme and the same alert
// motion, reduced-motion overrides, focus handling and dismissal as the shelf.
const mount = document.createElement("div");
mount.dataset.arcticConnect = "";
document.body.append(mount);
const root = createRoot(mount);
root.render(<Toaster portal={mount} />);
const dismiss = (event: KeyboardEvent) => {
  if (event.key === "Escape") dismissToast();
};
document.addEventListener("keydown", dismiss);
mount.addEventListener("animationend", (event) => {
  if (event.animationName !== "toast-out") return;
  document.removeEventListener("keydown", dismiss);
  root.unmount();
  mount.remove();
});
const waiting = setTimeout(() => showToast("Connecting to Arctic…"), 450);
void chrome.runtime
  .sendMessage({ target: "worker", request: { op: "connect" } })
  .then(({ error, fromArticle }) => {
    if (error) showToast("Sign in here, then click Arctic in the toolbar.");
    else if (fromArticle) showToast("Connected. Return to the article and click Arctic to save.");
    else showToast("Connected to Arctic", undefined, { brief: true });
  })
  .catch(() => showToast("Could not connect. Try the Arctic button again."))
  .finally(() => clearTimeout(waiting));
