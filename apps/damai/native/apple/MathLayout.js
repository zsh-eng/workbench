// JavaScriptCore loads KaTeX and its font metrics before this file. Keep
// the HTML-tree adapter in step with the pinned KaTeX build. No DOM is used.
// All distances are in root ems, y increasing down from the baseline.
globalThis.layoutMath = function layoutMath(tex, display) {
  const glyphs = [];
  const rules = [];
  let nodes = 0;
  const sizes = [0, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.2, 1.44, 1.728, 2.074, 2.488];

  function check(valid) {
    if (!valid) throw new Error("Unsupported math layout");
  }
  function em(value, scale) {
    if (value == null) return 0;
    check(/^-?[\d.]+em$/.test(value));
    const length = parseFloat(value) * scale;
    check(Math.abs(length) <= 128);
    return length;
  }

  function face(classes, inherited) {
    if (classes.includes("delimsizing")) {
      const size = classes.find((c) => /^size[1-4]$/.test(c));
      check(size);
      return "Size" + size[4] + "-Regular";
    }
    for (const c of classes) {
      switch (c) {
        case "small-op":
          return "Size1-Regular";
        case "large-op":
          return "Size2-Regular";
        case "mathnormal":
          return "Math-Italic";
        case "boldsymbol":
          return "Math-BoldItalic";
        case "mathrm":
        case "mainrm":
          return "Main-Regular";
        case "mathit":
          return "Main-Italic";
        case "mathbf":
          return "Main-Bold";
        case "mathbb":
        case "textbb":
        case "amsrm":
          return "AMS-Regular";
        case "mathcal":
          return "Caligraphic-Regular";
        case "mathfrak":
        case "textfrak":
          return "Fraktur-Regular";
        case "mathboldfrak":
        case "textboldfrak":
          return "Fraktur-Bold";
        case "mathscr":
        case "textscr":
          return "Script-Regular";
        case "mathtt":
        case "texttt":
          return "Typewriter-Regular";
        case "mathsf":
        case "textsf":
          return "SansSerif-Regular";
        case "mathboldsf":
        case "textboldsf":
          return "SansSerif-Bold";
        case "mathsfit":
        case "mathitsf":
        case "textitsf":
          return "SansSerif-Italic";
      }
    }
    if (classes.includes("textbf"))
      return classes.includes("textit") ? "Main-BoldItalic" : "Main-Bold";
    if (classes.includes("textit")) return "Main-Italic";
    return inherited;
  }

  function glyph(text, font, x, y, size) {
    check(glyphs.length < 2048 && Math.abs(x) < 256 && Math.abs(y) < 128);
    glyphs.push({ text, font: "KaTeX_" + font, x, y, size });
  }
  function rule(x, y, width, height) {
    check(rules.length < 512 && width > 0 && height > 0 && width < 256 && height < 128);
    rules.push({ x, y, width, height });
  }

  // KaTeX merges neighboring symbols but leaves only the first advance
  // on the node. Recover the others from the very same font metrics.
  function symbols(node, size, font) {
    const chars = Array.from(node.text);
    const dy = em(node.style.top, size);
    const dx = em(node.style.left, size);
    const positions = [];
    let width = 0;
    for (const ch of chars) {
      const metric = katexMetrics[font]?.[ch.codePointAt(0)];
      check(metric);
      positions.push(width);
      width += metric[4] * size;
    }
    width += (node.italic || 0) * size;
    return {
      width,
      draw(x, y) {
        chars.forEach((ch, i) => glyph(ch, font, x + dx + positions[i], y + dy, size));
      },
    };
  }

  // Radicals in the HTML tree are stretchable SVGs. Use the matching
  // TeX radical plus a rule extending over the measured argument.
  function radical(node, size) {
    const path = node.children[0].children[0].pathName;
    check(/^sqrt(Main|Size[1-4])$/.test(path));
    const font = path.slice(4) + "-Regular";
    const [depth, height, , , advance] = katexMetrics[font][8730];
    const scale = (node.height * size) / (depth + height);
    return {
      width: em(node.style.minWidth, size),
      draw(x, y, width) {
        glyph("√", font, x, y - depth * scale, scale);
        const start = (advance - 0.05) * scale;
        rule(x + start, y - height * scale - depth * scale, width - start, 0.04 * scale);
      },
    };
  }

  // buildCommon.makeVList already solved TeX's vertical layout. Its
  // first row contains the real entries, the second is only a depth
  // strut. Each baseline is the wrapper top plus its invisible strut.
  function stack(node, size, font, align, depth) {
    const rows = node.children[0].children[0].children;
    let width = 0;
    const items = rows.map((row) => {
      const [strut, child] = row.children;
      check(row.children.length === 2 && strut.classes.includes("pstrut"));
      const dy = em(row.style.top, size) + em(strut.style.height, size);
      const left = em(row.style.marginLeft, size);
      const right = em(row.style.marginRight, size);
      const part = box(child, size, font, 0, depth + 1);
      const span = left + part.width + right;
      width = Math.max(width, span);
      return { part, dy, left, right, span };
    });
    return {
      width,
      draw(x, y) {
        for (const { part, dy, left, right, span } of items) {
          const shift = part.stretch ? 0 : align * (width - span);
          part.draw(x + left + shift, y + dy, width - left - right);
        }
      },
    };
  }

  function box(node, size, font, align, depth) {
    check(++nodes <= 8192 && depth < 64);
    const classes = node.classes || [];
    const has = (name) => classes.includes(name);
    const style = node.style || {};
    if (has("katex-sizing")) {
      const from = classes.find((c) => c.startsWith("reset-size"));
      const to = classes.find((c) => c.startsWith("size"));
      size *= sizes[Number(to.slice(4))] / sizes[Number(from.slice(10))];
    }
    check(size >= 0.1 && size <= 8);
    font = face(classes, font);
    check(!style.color && !style.backgroundColor && !style.visibility);
    if (typeof node.text === "string") return symbols(node, size, font);
    check(node.children && !node.pathName && !node.attributes?.viewBox);
    if (has("vlist-t")) return stack(node, size, font, align, depth);
    if (has("hide-tail")) return radical(node, size);
    if (has("frac-line") || has("overline-line") || has("underline-line") || has("katex-hline")) {
      const thickness = em(style.borderBottomWidth || style.borderTopWidth, size);
      return { width: 0, stretch: true, draw: (x, y, w) => rule(x, y - thickness, w, thickness) };
    }
    if (has("fbox")) {
      const line = em(style.borderWidth, size);
      const h = em(style.height, size);
      return {
        width: 0,
        stretch: true,
        draw(x, y, w) {
          rule(x, y - h, w, line);
          rule(x, y - line, w, line);
          rule(x, y - h, line, h);
          rule(x + w - line, y - h, line, h);
        },
      };
    }
    check(
      !classes.some((c) =>
        [
          "katex-newline",
          "katex-tag",
          "katex-error",
          "katex-rule",
          "vertical-separator",
          "katex-stretchy",
          "katex-hdashline",
        ].includes(c),
      ),
    );

    const center = has("mfrac") || has("op-limits") || has("katex-accent") || has("col-align-c");
    const alignment = center ? 0.5 : has("col-align-r") ? 1 : 0;
    const pad = has("boxpad") ? 0.3 * size : 0;
    let width = pad + em(style.marginLeft, size) + em(style.paddingLeft, size);
    if (has("katex-root")) width += (5 / 18) * size;
    const top = em(style.top, size);
    const left = em(style.left, size);
    const parts = node.children.map((child) => {
      const offset = width + left;
      const part = box(child, size, font, alignment, depth + 1);
      width += part.width;
      return { part, offset };
    });
    width += pad + em(style.marginRight, size) + em(style.paddingRight, size);
    if (has("nulldelimiter")) width += 0.12 * size;
    if (has("katex-root")) width -= (10 / 18) * size;
    if (has("accent-body") && !has("accent-full")) width = 0;
    if (style.width) {
      check(!parts.length);
      width = em(style.width, size);
    }
    const shift = has("llap") ? -width : has("clap") ? -width / 2 : 0;
    if (has("llap") || has("clap") || has("rlap") || has("katex-thinbox")) width = 0;
    return {
      width,
      draw(x, y) {
        for (const { part, offset } of parts) part.draw(x + shift + offset, y + top, part.width);
      },
    };
  }

  try {
    check(typeof tex === "string" && tex.length <= 16384);
    const tree = katex.__renderToHTMLTree(tex, {
      displayMode: display,
      trust: false,
      throwOnError: true,
      maxExpand: 500,
      maxSize: 8,
      strict: "ignore",
    });
    const root = box(tree, 1, "Main-Regular", 0, 0);
    const width = root.width;
    const ascent = Math.max(0, tree.height);
    const descent = Math.max(0, tree.depth);
    check(width > 0 && width < 256 && ascent + descent > 0 && ascent + descent < 128);
    root.draw(0, 0, width);
    check(glyphs.length > 0);
    // Overlapping TeX can paint outside its reported advance, e.g.
    // \mathrlap or \smash. Never silently drop part of an equation.
    for (const g of glyphs) {
      const metric = katexMetrics[g.font.slice(6)]?.[g.text.codePointAt(0)];
      check(metric);
      const [depth, height, , , advance] = metric;
      check(g.x >= -0.05 && g.x + advance * g.size <= width + 0.05);
      check(g.y - height * g.size >= -ascent - 0.05 && g.y + depth * g.size <= descent + 0.05);
    }
    for (const r of rules) {
      check(r.x >= -0.05 && r.x + r.width <= width + 0.05);
      check(r.y >= -ascent - 0.05 && r.y + r.height <= descent + 0.05);
    }
    return { width, ascent, descent, glyphs, rules };
  } catch {
    return null;
  }
};
