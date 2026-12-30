/** The keystroke belongs to an input method. WebKit may clear isComposing
 * before delivering the Enter that accepts a candidate. */
export function composing(event: KeyboardEvent) {
  return event.isComposing || event.keyCode === 229;
}
