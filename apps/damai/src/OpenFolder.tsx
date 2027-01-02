import { useState } from "react";
import { pickFolder } from "./desktop";
import { Button, ui } from "./design/ui";
import * as stylex from "@stylexjs/stylex";
import { t } from "./design/tokens.stylex";

const s = stylex.create({
  main: { height: "100%", display: "grid", placeContent: "center" },
  body: { maxWidth: 365, display: "grid", justifyItems: "start", gap: 12 },
  title: { fontSize: 21, letterSpacing: "-.035em", fontWeight: 550 },
  hint: { fontSize: 14, lineHeight: 1.55, color: t.muted, marginBottom: 10 },
});
export function OpenFolder({ message }: { message?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, report] = useState(message);
  async function open() {
    setBusy(true);
    try {
      if (await pickFolder()) location.reload();
    } catch (e) {
      report(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main {...stylex.props(s.main)}>
      <div {...stylex.props(s.body)}>
        <h1 {...stylex.props(s.title)}>Open a vault</h1>
        <p {...stylex.props(s.hint)}>
          Choose an Obsidian vault or a folder of Markdown files. Damai saves edits directly to the
          folder.
        </p>
        <Button disabled={busy} onClick={() => void open()} xstyle={ui.primary}>
          Open folder…
        </Button>
        {error && (
          <p role="alert" {...stylex.props(ui.danger)}>
            {error}
          </p>
        )}
      </div>
    </main>
  );
}
