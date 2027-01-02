import { pluginEnabled, subscribePlugins } from "../pluginPreferences";
import { plugin, unavailable } from "../plugins";
import { Compartment, Facet, StateField, type Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

// Scan the prefix only. Don't force a whole Loro-backed note into a string on
// each edit. A closing marker cut off at the scan limit isn't a delimiter.
export function headerText(doc: Text) {
  if (!/^\ufeff?---/.test(doc.sliceString(0, 4))) return "";
  const limit = 32 * 1024;
  const text = doc.sliceString(0, limit + 2);
  const match = /^\ufeff?---[ \t]*\n[\s\S]*?^(?:---|\.\.\.)[ \t]*(?=\n|$)/m.exec(text);
  // Paired thematic breaks in an ordinary essay must still render as Markdown.
  return match?.index === 0 && match[0].length <= limit && /^[^\s#][^\n]*:(?:\s|$)/m.test(match[0])
    ? match[0]
    : "";
}

export const showProperties = Facet.define<boolean, boolean>({
  combine: (values) => values.some(Boolean),
});
export const header = StateField.define<string>({
  create: (state) => headerText(state.doc),
  update(value, tr) {
    return tr.docChanged && (!value || tr.changes.touchesRange(0, value.length + 1))
      ? headerText(tr.newDoc)
      : value;
  },
});

export const loadProperties = plugin(
  "properties",
  import.meta.env.MODE === "desktop" ? unavailable : () => import("./PropertyPreview"),
);

// Most notes have no metadata. Only load the YAML parser and property UI
// when a note with a complete header is open, including after a paste.
export function liveProperties(onError: (error: unknown) => void) {
  const slot = new Compartment();
  let requested = false;
  function load(view: EditorView) {
    if (requested || !pluginEnabled("properties") || !view.state.field(header)) return;
    requested = true;
    void loadProperties()
      .then(({ propertyPreview }) => {
        if (view.dom.isConnected && pluginEnabled("properties"))
          view.dispatch({ effects: slot.reconfigure(propertyPreview) });
      })
      .catch(onError);
  }
  return {
    attach(view: EditorView) {
      load(view);
      return subscribePlugins(() => {
        if (pluginEnabled("properties")) load(view);
        else if (requested) {
          requested = false;
          view.dispatch({ effects: slot.reconfigure([]) });
        }
      });
    },
    extension: [
      slot.of([]),
      EditorView.updateListener.of((update) => {
        if (!requested && update.docChanged) load(update.view);
      }),
    ],
  };
}
