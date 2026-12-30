// Copy into an inert document so custom elements don't run and detached
// media don't fetch. Strip live editors before serializing for Defuddle.
// Keep form wrappers: some sites wrap the entire article in a form.
export function articleSnapshot() {
  const doc = document.implementation.createHTMLDocument("");
  const html = doc.importNode(document.documentElement, true);
  const editors =
    'input,textarea,select,output,datalist,template,[contenteditable]:not([contenteditable="false" i]),[role~="textbox" i],[role~="searchbox" i]';
  if (document.designMode === "on" || html.matches(editors))
    throw Error("Open a published article to save with Arctic.");
  // Limit removal to plain, explicitly associated labels. A nearby
  // heading or a wrapper with other content may belong to the article.
  for (const label of html.querySelectorAll("label")) {
    if (!label.childElementCount && label.control?.matches(editors)) label.remove();
  }
  for (const editor of html.querySelectorAll(editors)) editor.remove();
  // Publishers also use buttons for inline definitions. Defuddle keeps
  // those words, but it never needs a button's separate form value.
  for (const button of html.querySelectorAll("button")) button.removeAttribute("value");
  return html.outerHTML;
}
