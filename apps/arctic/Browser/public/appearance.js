// Match the shelf before React loads and on changes in this or another tab.
(() => {
  const key = "arctic:typography:v1";
  const system = matchMedia("(prefers-color-scheme: dark)");
  function apply() {
    let saved;
    try {
      saved = JSON.parse(localStorage.getItem(key));
    } catch {}
    const dark =
      saved?.mode === "Dark" || (saved?.mode !== "Light" && system.matches);
    const root = document.documentElement;
    root.dataset.theme = saved?.palette || "Original";
    root.dataset.mode = dark ? "dark" : "light";
    const background = getComputedStyle(root).getPropertyValue("--bg").trim();
    if (background) {
      for (const meta of document.querySelectorAll('meta[name="theme-color"]'))
        meta.content = background;
    }
  }
  apply();
  document.addEventListener("DOMContentLoaded", apply);
  system.addEventListener("change", apply);
  window.addEventListener("storage", (event) => {
    if (!event.key || event.key === key) apply();
  });
  window.addEventListener("arctic:study:preferences", apply);
})();
