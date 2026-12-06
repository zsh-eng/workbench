/**
 * A control's hover and keyboard focus, shown without a pointer or a
 * keyboard on it. Each style rule of the page's own CSS that applies on
 * `:hover` or `:focus-visible` gets a twin that applies on a class
 * instead, in the same place in the cascade (the same layer and media
 * query, just after the rule; a hover twin leaves out the query for a
 * pointer that can hover). An element given the class shows the state
 * exactly as the app styles it.
 */

export const FORCED_STATE_CLASS = {
  hover: "design-forced-hover",
  focus: "design-forced-focus",
} as const;

const twinned = new WeakSet<CSSStyleSheet>();
const STATE = /:(?:hover|focus-visible)\b/;
const NEGATED_STATE = /:not\([^)]*:(?:hover|focus-visible)/;
/**
 * Hover styles wait for a pointer that can hover. A forced hover shows on
 * a touch screen too, so its twin leaves that query out.
 */
const CAN_HOVER = /^\(hover:\s*hover\)$/;
const CAN_HOVER_BLOCK = /@media \(hover:\s*hover\)/g;

type RuleParent = CSSStyleSheet | CSSGroupingRule | CSSStyleRule;

/** A selector list's selectors, split at its top-level commas. */
function selectorsOf(list: string): string[] {
  const selectors: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < list.length; index++) {
    const character = list[index];
    if (character === "(" || character === "[") depth++;
    else if (character === ")" || character === "]") depth--;
    else if (character === "," && depth === 0) {
      selectors.push(list.slice(start, index).trim());
      start = index + 1;
    }
  }
  selectors.push(list.slice(start).trim());
  return selectors;
}

/** Where a hover twin goes: after the `(hover: hover)` query it is in. */
interface Outside {
  parent: RuleParent;
  index: number;
}

function twinRules(parent: RuleParent, outside?: Outside) {
  let rules: CSSRuleList;
  try {
    rules = parent.cssRules;
  } catch {
    // Another origin's sheet, such as a web font's, cannot be read.
    return;
  }
  // From the end, so a twin added after its rule is not visited.
  for (let index = rules.length - 1; index >= 0; index--) {
    const rule = rules[index];
    if (rule instanceof CSSStyleRule) {
      const selector = rule.selectorText;
      // Only the selectors that hold a state: the others in a list apply
      // already. A selector for a state's absence would hold for every
      // element without the class, a focused one too, so it is left out.
      const states = selectorsOf(selector).filter(
        (one) => STATE.test(one) && !NEGATED_STATE.test(one),
      );
      if (states.length) {
        const twin = states
          .map((one) =>
            one
              .replace(/:hover\b/g, `.${FORCED_STATE_CLASS.hover}`)
              .replace(/:focus-visible\b/g, `.${FORCED_STATE_CLASS.focus}`),
          )
          .join(", ");
        const hover = states.some((one) => /:hover\b/.test(one));
        const place = hover && outside ? outside : { parent, index };
        // As a function, so a `$'` in an attribute selector stays as written.
        let text = rule.cssText.replace(selector, () => twin);
        if (hover) text = text.replace(CAN_HOVER_BLOCK, "@media all");
        try {
          place.parent.insertRule(text, place.index + 1);
        } catch {
          // A selector the class cannot stand in for is left as it is.
        }
      }
      if (rule.cssRules?.length) twinRules(rule);
    } else if (
      rule instanceof CSSMediaRule &&
      CAN_HOVER.test(rule.conditionText)
    ) {
      twinRules(rule, { parent, index });
    } else if (rule instanceof CSSGroupingRule) {
      // Another query or layer inside it keeps its twins in place.
      twinRules(rule);
    }
  }
}

/** Twins every sheet's state rules once; later sheets on a later call. */
export function twinStateRules() {
  for (const sheet of document.styleSheets) {
    if (twinned.has(sheet)) continue;
    twinned.add(sheet);
    twinRules(sheet);
  }
}
