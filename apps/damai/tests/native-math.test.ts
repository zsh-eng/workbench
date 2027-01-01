import { existsSync, readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { expect, it } from "vite-plus/test";

// Exercise the exact scripts staged by native/prepare.py. Deliberately
// provide no DOM and no network, like the app's JavaScriptCore context.
const context = createContext({});
function script(path: string) {
  return readFileSync(new URL("../" + path, import.meta.url), "utf8");
}
runInContext(script("node_modules/katex/dist/katex.min.js"), context);
runInContext(
  script("node_modules/katex/src/fontMetricsData.js").replace(
    "export default ",
    "const katexMetrics = ",
  ),
  context,
);
runInContext(script("native/apple/MathLayout.js"), context);
interface Glyph {
  text: string;
  font: string;
  size: number;
  x: number;
  y: number;
}
const layout: (tex: string, display: boolean) => { glyphs: Glyph[]; rules: unknown[] } | null =
  context.layoutMath;

it("places scripts above and below the baseline using shipped fonts", () => {
  for (const display of [false, true]) {
    const { glyphs } = layout("x_i^2", display)!;
    const find = (label: string) => glyphs.find((g) => g.text === label)!;
    expect(find("2").y).toBeLessThan(find("x").y);
    expect(find("i").y).toBeGreaterThan(find("x").y);
    expect(find("2").size).toBeLessThan(find("x").size);
  }
});

it("typesets the Fieldwork sample, fractions, roots, integrals and matrices", () => {
  for (const tex of [
    "d",
    String.raw`\Delta t = d \cos(\theta) / c`,
    String.raw`1{,}500 \, \mathrm{m/s}`,
    String.raw`\int_{-\infty}^{\infty} e^{-x^2}\,dx`,
    String.raw`\frac{1}{n}\sum_{i=1}^n x_i`,
    String.raw`\begin{pmatrix}a & b \\ c & d\end{pmatrix}`,
  ]) {
    const plan = layout(tex, true);
    expect(plan, tex).not.toBeNull();
    for (const { font } of plan!.glyphs) {
      const path = new URL("../node_modules/katex/dist/fonts/" + font + ".ttf", import.meta.url);
      expect(existsSync(path), font).toBe(true);
    }
  }
  const equation = layout(String.raw`\frac{-b\pm\sqrt{b^2-4ac}}{2a}`, true)!;
  expect(equation.rules).toHaveLength(2);
});

it("leaves ambiguous, unsupported or invalid math as editable text", () => {
  for (const tex of [
    String.raw`\frac{x`,
    String.raw`x\tag{1}`,
    String.raw`1\\2`,
    String.raw`x\mathrlap{+y}`,
    String.raw`x+\smash{y^2}`,
    String.raw`\href{https://example.org}{x}`,
    String.raw`\includegraphics{file:///secret}`,
    String.raw`\def\a{\a}\a`,
  ]) {
    expect(layout(tex, true), tex).toBeNull();
  }
});
