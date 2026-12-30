// The theme's frame color for the first frame, before the app loads
// (themes.ts). A file of its own, not inline, so the host's script-src 'self'
// lets it run.
try {
  // The main window uses Med Light or Dark even if Classic follows the
  // system. Match main.tsx before React and the native frame are visible.
  const classic =
    new URLSearchParams(location.search).get("view") === "classic" ||
    /^\/(?:classic|design|elements|files?|screens)(?:\/|$)/.test(location.pathname);
  // Classic with nothing chosen follows the system.
  const paint = classic
    ? (JSON.parse(localStorage.getItem("med:theme-paint") ?? "null") ?? {
        mode: "system",
        light: "#f5f5f5",
        dark: "#171717",
      })
    : {
        mode: localStorage.getItem("med:v2-theme") === "light" ? "light" : "dark",
        light: "#f6f6f6",
        dark: "#141414",
      };
  const dark =
    paint.mode === "dark" ||
    (paint.mode === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  const root = document.documentElement;
  root.style.colorScheme = dark ? "dark" : "light";
  const color = dark ? paint.dark : paint.light;
  root.style.backgroundColor = color;
  document.querySelector('meta[name="theme-color"]').content = color;
} catch {}
