// Built from apps/arctic/Web/annotations.ts (bun run build:arctic-web). Edit that file, not this one.
(() => {

  // anchor.ts
  var SKIPPED = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE"]);
  function textOf(root) {
    const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: (node) => node.nodeType === Node.TEXT_NODE ? NodeFilter.FILTER_ACCEPT : SKIPPED.has(node.tagName.toUpperCase()) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP
    });
    const nodes = [];
    let text = "";
    for (let node = walker.nextNode();node; node = walker.nextNode()) {
      nodes.push({ node, start: text.length });
      text += node.textContent;
    }
    return { nodes, text };
  }
  function rangeAt(root, { nodes }, start, end) {
    const first = nodes.find((item) => item.start + item.node.length > start);
    const last = nodes.find((item) => item.start + item.node.length >= end);
    if (!first || !last)
      return null;
    const range = root.ownerDocument.createRange();
    range.setStart(first.node, start - first.start);
    range.setEnd(last.node, end - last.start);
    return range;
  }
  function offsetOf({ nodes }, range) {
    for (const item of nodes) {
      if (item.node === range.startContainer)
        return item.start + range.startOffset;
      if (range.comparePoint(item.node, item.node.length) >= 0)
        return item.start;
    }
    const last = nodes.at(-1);
    return last ? last.start + last.node.length : 0;
  }
  var bare = (value) => value.replace(/\s+/g, "");
  function locate(text, quote) {
    if (!quote.exact)
      return -1;
    const end = (index) => index + quote.exact.length;
    const inContext = (index) => (!quote.prefix || text.slice(0, index).endsWith(quote.prefix)) && (!quote.suffix || text.slice(end(index)).startsWith(quote.suffix));
    if (text.slice(quote.start, end(quote.start)) === quote.exact && inContext(quote.start))
      return quote.start;
    const matches = [];
    for (let index = text.indexOf(quote.exact);index >= 0; index = text.indexOf(quote.exact, index + 1))
      matches.push(index);
    const contextual = matches.filter(inContext);
    if (contextual.length === 1)
      return contextual[0];
    const before = bare(quote.prefix ?? "").slice(-16);
    const after = bare(quote.suffix ?? "").slice(0, 16);
    if (matches.length > 1 && (before || after)) {
      const scores = matches.map((index) => (before && bare(text.slice(Math.max(0, index - 160), index)).endsWith(before) ? 1 : 0) + (after && bare(text.slice(end(index), end(index) + 160)).startsWith(after) ? 1 : 0));
      const best = Math.max(...scores);
      if (best > 0 && scores.indexOf(best) === scores.lastIndexOf(best))
        return matches[scores.indexOf(best)];
    }
    return matches.length === 1 ? matches[0] : -1;
  }
  function quoteOf(root, range) {
    if (!root.contains(range.startContainer) || !root.contains(range.endContainer))
      return null;
    const exact = range.toString();
    if (!exact.trim())
      return null;
    const content = textOf(root);
    const start = offsetOf(content, range);
    return {
      exact,
      start,
      prefix: content.text.slice(Math.max(0, start - 48), start),
      suffix: content.text.slice(start + exact.length, start + exact.length + 48)
    };
  }
  function find(root, content, quote) {
    const start = locate(content.text, quote);
    return start < 0 ? null : rangeAt(root, content, start, start + quote.exact.length);
  }

  // ../../../packages/text-highlighter/dist/pen/index.js
  var DEFAULT_HAND = Object.freeze({
    edgeWave: 1.4,
    overshoot: 1.5,
    overshootJitter: 2.5,
    chiselAngle: 12,
    chiselJitter: 4,
    tilt: 0.3,
    pressure: 0.8,
    verticalPad: 2.2
  });
  var TAPER = 0.8;
  var BAND_PRESSURE = 0.35;
  var BAND_CORE = 0.12;
  var BAND_CORE_MIN_PX = 2;
  var BAND_PAD_PX = 2;
  var STRIKE_CENTRE = 0.58;
  var EDGE_SEGMENT_PX = 22;
  var BAND_WAVE_SHARE = 0.95 / 1.4;
  var EDGE_ROUGHNESS = 0.45;
  var CORNER_RADIUS_PX = 3;
  function hashJitter(seed) {
    const x = Math.sin(seed * 9301 + 49297) * 233280;
    return (x - Math.floor(x)) * 2 - 1;
  }
  function seedOf(text) {
    let value = 2166136261;
    for (let index = 0;index < text.length; index++)
      value = Math.imul(value ^ text.charCodeAt(index), 16777619);
    return value >>> 0;
  }
  function edge(from, width, fromY, toY, seed, wave) {
    const vertices = [];
    const first = Math.ceil((from + 0.5) / EDGE_SEGMENT_PX);
    const last = Math.floor((from + width - 0.5) / EDGE_SEGMENT_PX);
    for (let index = first;index <= last; index++) {
      const x = index * EDGE_SEGMENT_PX - from;
      const y = fromY + (toY - fromY) * (x / width) + hashJitter(seed + index * 17) * wave + hashJitter(seed + index * 17 + 911) * wave * EDGE_ROUGHNESS;
      vertices.push({
        x,
        y
      });
    }
    return vertices;
  }
  function smooth(vertices, min, max, end) {
    const inside = vertices.filter((vertex) => vertex.x > min && vertex.x < max);
    if (!inside.length)
      return [["L", end]];
    return inside.map((vertex, index) => {
      const next = inside[index + 1];
      return [
        "Q",
        vertex,
        next ? {
          x: (vertex.x + next.x) / 2,
          y: (vertex.y + next.y) / 2
        } : end
      ];
    });
  }
  function toward(from, to, distance) {
    const t = Math.min(0.5, distance / (Math.hypot(to.x - from.x, to.y - from.y) || 1));
    return {
      x: from.x + (to.x - from.x) * t,
      y: from.y + (to.y - from.y) * t
    };
  }
  function outline(corners, radius, top, bottom) {
    const { startTop, startBottom, endTop, endBottom } = corners;
    const at = (corner, dx) => ({
      x: corner.x + dx,
      y: corner.y
    });
    return [
      ["M", at(startTop, radius)],
      ...smooth(top, startTop.x + radius, endTop.x - radius, at(endTop, -radius)),
      [
        "Q",
        endTop,
        toward(endTop, endBottom, radius)
      ],
      ["L", toward(endBottom, endTop, radius)],
      [
        "Q",
        endBottom,
        at(endBottom, -radius)
      ],
      ...smooth([...bottom].reverse(), startBottom.x + radius, endBottom.x - radius, at(startBottom, radius)),
      [
        "Q",
        startBottom,
        toward(startBottom, startTop, radius)
      ],
      ["L", toward(startTop, startBottom, radius)],
      [
        "Q",
        startTop,
        at(startTop, radius)
      ]
    ];
  }
  var n = (value) => value.toFixed(2);
  function cssPath(commands) {
    return `path("${commands.map(([command, ...points]) => [command, ...points.map(({ x, y }) => `${n(x)} ${n(y)}`)].join(" ")).join(" ")} Z")`;
  }
  function cornerRadius(nib, height) {
    if (nib === "bullet")
      return height / 2;
    if (nib === "fine")
      return Math.min(CORNER_RADIUS_PX, height * 0.25);
    return CORNER_RADIUS_PX;
  }
  function strokeShape(line, seed, nib = "chisel", mark = "highlight", hand = DEFAULT_HAND) {
    const jitter = (salt) => hashJitter(seed + salt);
    const band = mark !== "highlight";
    const core = Math.max(BAND_CORE_MIN_PX, line.height * BAND_CORE);
    const pressure = hand.pressure * (band ? BAND_PRESSURE : 1);
    const swell = jitter(501) * pressure;
    const taper = jitter(502) * pressure * TAPER;
    const height = (band ? core + 4 : line.height + hand.verticalPad * 2) + swell;
    const top = mark === "underline" ? line.top + line.height - core - BAND_PAD_PX - swell / 2 : mark === "strike" ? line.top + line.height * STRIKE_CENTRE - height / 2 : line.top - hand.verticalPad - swell / 2;
    const slant = (salt) => nib === "chisel" ? (hand.chiselAngle + jitter(salt) * hand.chiselJitter) / 90 * height * 0.9 : 0;
    const startSlant = slant(601);
    const endSlant = slant(602);
    const before = hand.overshoot + jitter(0) * hand.overshootJitter + startSlant / 2;
    const after = hand.overshoot + jitter(11) * hand.overshootJitter + endSlant / 2;
    const left = line.left - before;
    const width = Math.max(1, line.width + before + after);
    const wave = band ? hand.edgeWave * BAND_WAVE_SHARE : hand.edgeWave;
    const commands = outline({
      startTop: {
        x: startSlant,
        y: taper / 2
      },
      startBottom: {
        x: 0,
        y: height - taper / 2
      },
      endTop: {
        x: width,
        y: -taper / 2
      },
      endBottom: {
        x: width - endSlant,
        y: height + taper / 2
      }
    }, Math.max(0, Math.min(cornerRadius(nib, height), (width - startSlant - endSlant) / 2, height / 2)), edge(left, width, taper / 2, -taper / 2, seed + 200, wave), edge(left, width, height - taper / 2, height + taper / 2, seed + 300, wave));
    const angle = jitter(701) * hand.tilt * Math.PI / 180;
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const turn = ({ x, y }) => {
      const [dx, dy] = [x - width / 2, y - height / 2];
      return {
        x: width / 2 + dx * cos - dy * sin,
        y: height / 2 + dx * sin + dy * cos
      };
    };
    const turned = commands.map(([command, ...points2]) => [command, ...points2.map(turn)]);
    const points = turned.flatMap(([, ...points2]) => points2);
    const minX = Math.min(0, ...points.map((point) => point.x));
    const minY = Math.min(0, ...points.map((point) => point.y));
    const maxX = Math.max(width, ...points.map((point) => point.x));
    const maxY = Math.max(height, ...points.map((point) => point.y));
    const placed = turned.map(([command, ...points2]) => [command, ...points2.map(({ x, y }) => ({
      x: x - minX,
      y: y - minY
    }))]);
    const end = 1.084;
    return {
      left: left + minX,
      top: top + minY,
      width: maxX - minX,
      height: maxY - minY,
      clipPath: cssPath(placed),
      pool: [
        {
          at: "2px",
          alpha: end
        },
        {
          at: "min(10px, 40%)",
          alpha: 1
        },
        {
          at: "max(calc(100% - 10px), 60%)",
          alpha: 0.9
        },
        {
          at: "calc(100% - 2px)",
          alpha: end * 0.9
        }
      ]
    };
  }
  function inkGradient(pool, colour) {
    const most = Math.max(...pool.map((stop) => stop.alpha));
    return `linear-gradient(86deg, ${pool.map((stop) => `color-mix(in srgb, ${colour} ${Math.round(stop.alpha / most * 100)}%, transparent) ${stop.at}`).join(", ")})`;
  }
  var STREAK_ALPHA = 0.22;
  var grains = /* @__PURE__ */ new Map;
  function grainTile(paper) {
    const made = grains.get(paper);
    if (made)
      return made;
    if (typeof document === "undefined")
      return "none";
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 32;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context)
      return "none";
    context.fillStyle = paper;
    context.fillRect(0, 0, 1, 1);
    const [red = 255, green = 255, blue = 255] = context.getImageData(0, 0, 1, 1).data;
    const image = context.createImageData(256, 32);
    const octaves = [{
      cellX: 64,
      cellY: 4,
      weight: 0.6
    }, {
      cellX: 16,
      cellY: 2,
      weight: 0.4
    }];
    const lattice = (x, y, octave) => (hashJitter(x * 73 + y * 9173 + octave * 31337) + 1) / 2;
    const ease = (t) => t * t * (3 - 2 * t);
    for (let y = 0;y < 32; y++)
      for (let x = 0;x < 256; x++) {
        let value = 0;
        octaves.forEach(({ cellX, cellY, weight }, octave) => {
          const columns = 256 / cellX;
          const rows = 32 / cellY;
          const gx = x / cellX;
          const gy = y / cellY;
          const x0 = Math.floor(gx);
          const y0 = Math.floor(gy);
          const tx = ease(gx - x0);
          const ty = ease(gy - y0);
          const at = (i, j) => lattice(i % columns, j % rows, octave);
          const top = at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx;
          const bottom = at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx;
          value += (top * (1 - ty) + bottom * ty) * weight;
        });
        const skip = Math.min(1, Math.max(0, (0.58 - value) / 0.3));
        const index = (y * 256 + x) * 4;
        image.data[index] = red;
        image.data[index + 1] = green;
        image.data[index + 2] = blue;
        image.data[index + 3] = Math.round(skip * STREAK_ALPHA * 255);
      }
    context.putImageData(image, 0, 0);
    const url = `url(${canvas.toDataURL()})`;
    grains.set(paper, url);
    return url;
  }
  function linesOf(highlights, origin, scale = 1) {
    const lines = /* @__PURE__ */ new Map;
    for (const highlight of highlights) {
      const { id, colour } = highlight;
      const band = highlight.band || colour;
      const deep = highlight.deep ?? false;
      for (const rect of highlight.rects) {
        if (rect.width < 0.5 || rect.height < 0.5)
          continue;
        const left = (rect.left - origin.left) / scale;
        const top = (rect.top - origin.top) / scale;
        const right = (rect.right - origin.left) / scale;
        const bottom = (rect.bottom - origin.top) / scale;
        const at = `${id}@${Math.round((top + bottom) / 2)}`;
        const line = lines.get(at);
        if (line) {
          line.left = Math.min(line.left, left);
          line.right = Math.max(line.right, right);
          line.top = Math.min(line.top, top);
          line.bottom = Math.max(line.bottom, bottom);
          line.deep ||= deep;
          continue;
        }
        lines.set(at, {
          key: at,
          id,
          colour,
          band,
          left,
          top,
          right,
          bottom,
          deep
        });
      }
    }
    const ordered = [...lines.values()].sort((a, b) => a.top - b.top || a.left - b.left);
    const count = /* @__PURE__ */ new Map;
    for (const line of ordered) {
      const index = count.get(line.id) ?? 0;
      count.set(line.id, index + 1);
      line.key = `${line.id}:${index}`;
    }
    return ordered;
  }
  var PEN_MOTION = {
    drawOn: {
      speed: 1.5,
      minMs: 140,
      maxMs: 270,
      easing: [
        0.22,
        0.72,
        0.3,
        1
      ],
      kneeMs: 170,
      maxSpreadMs: 440,
      tauMs: 520
    },
    liftOff: {
      speed: 3,
      minMs: 90,
      maxMs: 160,
      easing: [
        0.5,
        0,
        0.75,
        0
      ],
      kneeMs: 100,
      maxSpreadMs: 210,
      tauMs: 260
    },
    overlap: 0.8,
    cascadeWarp: 0.18,
    cascadePower: 0.78
  };
  var bezier = (easing) => `cubic-bezier(${easing.join(", ")})`;
  var SHOWN = "inset(0 0 0 0)";
  var HIDDEN = "inset(0 100% 0 0)";
  function prefersReducedMotion() {
    return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  }
  function scheduleStrokes(widths, kind = "drawOn", start = 0) {
    if (widths.length === 0)
      return [];
    const profile = PEN_MOTION[kind];
    const durations = widths.map((w) => Math.min(profile.maxMs, Math.max(profile.minMs, w / profile.speed)));
    if (widths.length === 1)
      return [{
        delay: start,
        duration: durations[0]
      }];
    const positions = [0];
    for (let i = 0;i < durations.length - 1; i++)
      positions.push(positions[i] + durations[i]);
    const totalSpan = positions[positions.length - 1];
    const rawSpread = totalSpan * PEN_MOTION.overlap;
    const cascading = rawSpread > profile.kneeMs;
    const targetSpread = cascading ? profile.kneeMs + (profile.maxSpreadMs - profile.kneeMs) * (1 - Math.exp(-(rawSpread - profile.kneeMs) / profile.tauMs)) : rawSpread;
    const warp = cascading ? PEN_MOTION.cascadeWarp * Math.min(1, (rawSpread - profile.kneeMs) / 300) : 0;
    return durations.map((duration, i) => {
      const t = totalSpan > 0 ? positions[i] / totalSpan : 0;
      const easedT = t === 0 ? 0 : (1 - warp) * t + warp * Math.pow(t, PEN_MOTION.cascadePower);
      return {
        delay: start + targetSpread * easedT,
        duration
      };
    });
  }
  function run(strokes, kind, keyframes, options, start = 0) {
    const animations = [];
    const schedule = scheduleStrokes(strokes.map((s) => s.width), kind, start);
    for (let i = 0;i < strokes.length; i++) {
      const { element } = strokes[i];
      if (typeof element.animate !== "function")
        continue;
      const { delay, duration } = schedule[i];
      animations.push(element.animate(keyframes, {
        ...options,
        duration,
        delay
      }));
    }
    return animations;
  }
  function drawOn(strokes, delay = 0) {
    return run(strokes, "drawOn", [{
      clipPath: HIDDEN,
      opacity: 0.78
    }, {
      clipPath: SHOWN,
      opacity: 1
    }], {
      easing: bezier(PEN_MOTION.drawOn.easing),
      fill: "backwards"
    }, delay);
  }
  async function liftOff(strokes) {
    const animations = run([...strokes].reverse(), "liftOff", [{
      clipPath: SHOWN,
      opacity: 1
    }, {
      clipPath: HIDDEN,
      opacity: 0.75
    }], {
      easing: bezier(PEN_MOTION.liftOff.easing),
      fill: "forwards"
    });
    await Promise.all(animations.map((animation) => animation.finished.catch(() => {
      return;
    })));
  }
  var inReadingOrder = (a, b) => a.top - b.top || a.left - b.left;
  function handKeyOf(hand) {
    return Object.keys(DEFAULT_HAND).map((name) => hand[name]).join(",");
  }
  function createPen(layer, { strokeClass = "text-pen-stroke", inkClass = "text-pen-ink" } = {}) {
    const strokes = /* @__PURE__ */ new Map;
    const lifting = /* @__PURE__ */ new Set;
    let seen;
    let destroyed = false;
    function stroke(id) {
      const element = document.createElement("div");
      element.className = strokeClass;
      element.dataset.penId = id;
      element.style.position = "absolute";
      const ink = document.createElement("div");
      ink.className = inkClass;
      Object.assign(ink.style, {
        position: "absolute",
        inset: "0",
        backgroundRepeat: "repeat, no-repeat",
        backgroundSize: `256px 32px, 100% 100%`
      });
      element.appendChild(ink);
      layer.appendChild(element);
      return {
        element,
        ink,
        id,
        width: 0,
        top: 0,
        left: 0,
        look: ""
      };
    }
    function draw(highlights, { nib, mark, paper, animate = true, hand: partial }) {
      if (destroyed || layer.offsetWidth === 0)
        return;
      const hand = partial ? {
        ...DEFAULT_HAND,
        ...partial
      } : DEFAULT_HAND;
      const handKey = partial ? handKeyOf(hand) : "";
      const origin = layer.getBoundingClientRect();
      const lines = linesOf(highlights, origin, origin.width / layer.offsetWidth);
      const grain = paper ? grainTile(paper) : "none";
      const moving = animate && seen !== undefined && !prefersReducedMotion();
      const known = seen ?? /* @__PURE__ */ new Set;
      const fresh = [];
      const keep = /* @__PURE__ */ new Set;
      const present = /* @__PURE__ */ new Set;
      for (const line of lines) {
        keep.add(line.key);
        present.add(line.id);
        let drawn = strokes.get(line.key);
        if (!drawn) {
          drawn = stroke(line.id);
          strokes.set(line.key, drawn);
          if (moving && !known.has(line.id))
            fresh.push(drawn);
        }
        const seed = seedOf(line.key);
        const shape = strokeShape({
          left: line.left,
          top: line.top,
          width: line.right - line.left,
          height: line.bottom - line.top
        }, seed, nib, mark, hand);
        drawn.width = line.right - line.left;
        drawn.top = line.top;
        drawn.left = line.left;
        const colour = mark === "highlight" ? line.colour : line.band;
        const look = `${shape.left},${shape.top},${shape.width},${shape.height},${nib},${mark},${colour},${grain},${handKey}`;
        if (drawn.look !== look) {
          drawn.look = look;
          const { element, ink } = drawn;
          element.style.left = `${shape.left}px`;
          element.style.top = `${shape.top}px`;
          element.style.width = `${shape.width}px`;
          element.style.height = `${shape.height}px`;
          ink.style.clipPath = shape.clipPath;
          ink.style.backgroundImage = `${grain}, ${inkGradient(shape.pool, colour)}`;
          ink.style.backgroundPosition = `${Math.round(hashJitter(seed) * 256)}px 0, 0 0`;
        }
        if (drawn.ink.hasAttribute("data-deep") !== line.deep)
          drawn.ink.toggleAttribute("data-deep", line.deep);
      }
      const gone = [];
      for (const [key, drawn] of strokes) {
        if (keep.has(key))
          continue;
        strokes.delete(key);
        if (moving && !present.has(drawn.id))
          gone.push(drawn);
        else
          drawn.element.remove();
      }
      if (gone.length) {
        for (const drawn of gone) {
          lifting.add(drawn.element);
          known.delete(drawn.id);
        }
        liftOff(gone.sort(inReadingOrder)).then(() => {
          for (const { element } of gone) {
            element.remove();
            lifting.delete(element);
          }
        });
      }
      for (const id of present)
        known.add(id);
      seen = known;
      drawOn(fresh);
    }
    function retrace(id, delay = 0) {
      const mine = [...strokes.values()].filter((drawn) => drawn.id === id).sort(inReadingOrder);
      if (destroyed || !mine.length)
        return false;
      if (prefersReducedMotion())
        return true;
      for (const { element } of mine)
        for (const animation of element.getAnimations?.() ?? [])
          animation.cancel();
      drawOn(mine, delay);
      return true;
    }
    function destroy() {
      destroyed = true;
      for (const { element } of strokes.values())
        element.remove();
      for (const element of lifting)
        element.remove();
      strokes.clear();
      lifting.clear();
      seen = undefined;
    }
    return {
      draw,
      retrace,
      destroy
    };
  }

  // ink.ts
  var COLOURS = ["yellow", "sage", "rose", "blue"];
  var FLAT = "pre, table";
  function inkable(range) {
    const common = range.commonAncestorContainer;
    const element = common.nodeType === Node.ELEMENT_NODE ? common : common.parentElement;
    if (!element || element.closest(FLAT))
      return false;
    for (const block of element.querySelectorAll(FLAT))
      if (range.intersectsNode(block))
        return false;
    return true;
  }
  var STROKE_CLASS = "arctic-stroke";
  var INK_CLASS = "arctic-ink";
  function createInk(layer, text, colour) {
    const pen = createPen(layer, {
      strokeClass: `text-pen-stroke ${STROKE_CLASS}`,
      inkClass: `text-pen-ink ${INK_CLASS}`
    });
    const doc = layer.ownerDocument;
    const win = doc.defaultView;
    let passages = [];
    let focused;
    const paper = () => {
      const background = win.getComputedStyle(doc.body).backgroundColor;
      return background && !/^(transparent|rgba\(0, 0, 0, 0\))$/.test(background) ? background : undefined;
    };
    function paint(animate) {
      pen.draw(passages.map((passage) => ({
        id: passage.id,
        colour: colour(passage.colour),
        rects: passage.range.getClientRects(),
        deep: passage.id === focused
      })), { nib: "chisel", mark: "highlight", paper: paper(), animate });
    }
    let frame = 0;
    let alive = true;
    const redraw = () => {
      if (!alive)
        return;
      win.cancelAnimationFrame(frame);
      frame = win.requestAnimationFrame(() => paint(false));
    };
    const sizes = new win.ResizeObserver(redraw);
    sizes.observe(text);
    const themes = new win.MutationObserver(redraw);
    themes.observe(doc.documentElement, {
      attributes: true,
      attributeFilter: ["class", "style", "data-theme", "data-mode"]
    });
    const scheme = win.matchMedia("(prefers-color-scheme: dark)");
    scheme.addEventListener("change", redraw);
    doc.fonts?.ready.then(redraw);
    return {
      draw(next, animate = true) {
        passages = next;
        paint(animate);
      },
      focus(id) {
        if (id === focused)
          return;
        focused = id;
        paint(false);
      },
      retrace: (id, delay) => pen.retrace(id, delay),
      get size() {
        return passages.length;
      },
      destroy() {
        alive = false;
        win.cancelAnimationFrame(frame);
        sizes.disconnect();
        themes.disconnect();
        scheme.removeEventListener("change", redraw);
        pen.destroy();
      }
    };
  }

  // annotations.ts
  var RETRACE_DELAY_MS = 300;
  (() => {
    if (globalThis.arcticAnnotations)
      return;
    const reader = document.getElementById("reader-content");
    const rootElement = () => {
      if (reader)
        return reader;
      const frame = document.querySelector('iframe[title="Article content"]');
      return frame?.contentDocument?.body ?? document.body;
    };
    const css = `
    :root { --annotation-yellow: rgba(245,199,64,.38); --annotation-sage: rgba(75,171,111,.24);
      --annotation-rose: rgba(229,104,140,.24); --annotation-blue: rgba(56,164,209,.24); }
    :root[data-theme="Ink"], :root[data-theme="Night"] {
      --annotation-yellow: rgba(245,199,64,.30); --annotation-sage: rgba(99,200,134,.30);
      --annotation-rose: rgba(241,137,166,.30); --annotation-blue: rgba(102,197,234,.30); }
    /* A stroke's felt streaks let paper through, so on a light page its ink is
       a little stronger than a flat highlight's. */
    :root { --annotation-ink-yellow: rgba(245,199,64,.5); --annotation-ink-sage: rgba(75,171,111,.32);
      --annotation-ink-rose: rgba(229,104,140,.32); --annotation-ink-blue: rgba(56,164,209,.32); }
    :root[data-theme="Ink"], :root[data-theme="Night"] {
      --annotation-ink-yellow: var(--annotation-yellow); --annotation-ink-sage: var(--annotation-sage);
      --annotation-ink-rose: var(--annotation-rose); --annotation-ink-blue: var(--annotation-blue); }
    ${COLOURS.map((colour) => `::highlight(arctic-${colour}) {
      background-color: var(--annotation-${colour}); color: inherit;
    } mark[data-arctic-highlight="${colour}"] {
      background: var(--annotation-${colour}); color: inherit;
    }`).join(`
`)}
    .${INK_CLASS} { transition: filter .15s ease; }
    .${INK_CLASS}[data-deep] { filter: brightness(.92) saturate(1.2); }
    :root:is([data-theme="Ink"], [data-theme="Night"]) .${INK_CLASS}[data-deep] { filter: brightness(1.35); }
    @media (prefers-color-scheme: dark) {
      :root:not([data-theme]) .${INK_CLASS}[data-deep] { filter: brightness(1.35); }
    }
  `;
    let resolved = new Map;
    let hitRanges = [];
    let documentToken = "";
    let focused = "";
    let revealing = false;
    let painted = null;
    let flat = 0;
    let lastActivity = -Infinity;
    const activity = (event) => {
      if (!event.isTrusted || !documentToken || document.hidden)
        return;
      const now = performance.now();
      if (now - lastActivity < 1000)
        return;
      lastActivity = now;
      globalThis.webkit?.messageHandlers?.arcticReadingActivity?.postMessage(documentToken);
    };
    const colourOf = (record) => COLOURS.includes(record.colour) ? record.colour : "yellow";
    let ink;
    function inkFor(root) {
      if (ink)
        return ink;
      const layer = document.createElement("div");
      layer.setAttribute("aria-hidden", "true");
      Object.assign(layer.style, {
        position: "absolute",
        left: "0",
        top: "0",
        width: "100%",
        height: "0",
        zIndex: "-1",
        pointerEvents: "none",
        userSelect: "none"
      });
      document.body.append(layer);
      ink = createInk(layer, root, (colour) => `var(--annotation-ink-${colour})`);
      return ink;
    }
    function focus(id) {
      focused = id;
      ink?.focus(id || undefined);
    }
    function notify(id = "") {
      if (!id && !focused)
        return;
      focus(id);
      globalThis.webkit?.messageHandlers?.arcticAnnotationTap?.postMessage({
        id,
        token: documentToken
      });
    }
    const prepared = new WeakSet;
    function prepare(doc) {
      if (prepared.has(doc))
        return;
      prepared.add(doc);
      const win = doc.defaultView;
      const style = doc.createElement("style");
      style.textContent = css;
      (doc.head ?? doc.documentElement).append(style);
      for (const name of ["click", "keydown"]) {
        doc.addEventListener(name, activity, { passive: true, capture: true });
      }
      doc.addEventListener("click", (event) => {
        const target = event.target;
        if (!rootElement().contains(target) || !win.getSelection()?.isCollapsed || target?.closest?.("a")) {
          notify();
          return;
        }
        for (const { id, range } of [...hitRanges].reverse()) {
          if ([...range.getClientRects()].some((rect) => event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom)) {
            event.preventDefault();
            notify(id);
            return;
          }
        }
        notify();
      });
      doc.addEventListener("selectionchange", () => {
        if (!win.getSelection()?.isCollapsed)
          notify();
      });
      win.addEventListener("scroll", () => {
        if (!revealing)
          notify();
      }, { passive: true });
    }
    prepare(document);
    const current = () => {
      const root = rootElement();
      prepare(root.ownerDocument);
      return root;
    };
    function unwrap(root) {
      for (const mark of root.querySelectorAll("mark[data-arctic-highlight]")) {
        mark.replaceWith(...mark.childNodes);
      }
      root.normalize();
    }
    function fallbackMark(root, { nodes }, intervals) {
      for (const item of nodes) {
        const pieces = intervals.map(([start, end, colour]) => [
          Math.max(0, start - item.start),
          Math.min(item.node.length, end - item.start),
          colour
        ]).filter(([start, end]) => end > start);
        const boundaries = [...new Set(pieces.flatMap(([start, end]) => [start, end]))].sort((a, b) => a - b);
        const merged = [];
        for (let i = 0;i + 1 < boundaries.length; i++) {
          const start = boundaries[i];
          const end = boundaries[i + 1];
          const owner = [...pieces].reverse().find((piece) => piece[0] <= start && piece[1] >= end);
          if (!owner)
            continue;
          const previous = merged[merged.length - 1];
          if (previous && previous[1] === start && previous[2] === owner[2])
            previous[1] = end;
          else
            merged.push([start, end, owner[2]]);
        }
        for (const [start, end, colour] of merged.reverse()) {
          const selected = item.node.splitText(start);
          selected.splitText(end - start);
          const mark = root.ownerDocument.createElement("mark");
          mark.dataset.arcticHighlight = colour;
          selected.replaceWith(mark);
          mark.append(selected);
        }
      }
    }
    function clearPaint(win) {
      for (const colour of COLOURS) {
        const name = "arctic-" + colour;
        win?.CSS?.highlights?.get(name)?.clear();
        win?.CSS?.highlights?.delete(name);
      }
    }
    const shiftOf = (root) => root.ownerDocument === document ? { x: 0, y: 0 } : root.ownerDocument.defaultView.frameElement.getBoundingClientRect();
    globalThis.arcticAnnotations = {
      setFocused(id, token) {
        if (token === documentToken)
          focus(id);
      },
      clearSelection() {
        rootElement().ownerDocument.defaultView?.getSelection()?.removeAllRanges();
      },
      selection() {
        const root = current();
        const selection = root.ownerDocument.defaultView?.getSelection();
        if (!selection?.rangeCount || selection.isCollapsed)
          return null;
        return quoteOf(root, selection.getRangeAt(0));
      },
      render(records, token = "") {
        const sameDocument = token === documentToken;
        documentToken = token;
        const root = current();
        const win = root.ownerDocument.defaultView;
        if (painted && painted !== win)
          clearPaint(painted);
        clearPaint(win);
        painted = win;
        unwrap(root);
        const content = textOf(root);
        const ranges = new Map(COLOURS.map((colour) => [colour, []]));
        const intervals = [];
        const inked = [];
        const missing = [];
        hitRanges = [];
        resolved = new Map;
        for (const record of records) {
          if (!record.quote)
            continue;
          const start = locate(content.text, record.quote);
          const end = start + record.quote.exact.length;
          const range = start < 0 ? null : rangeAt(root, content, start, end);
          if (!range) {
            missing.push(record.id);
            continue;
          }
          resolved.set(record.id, record.quote);
          hitRanges.push({ id: record.id, range });
          if (!record.isHighlighted)
            continue;
          const colour = colourOf(record);
          if (reader && inkable(range)) {
            inked.push({ id: record.id, colour, range });
            continue;
          }
          ranges.get(colour).push(range);
          intervals.push([start, end, colour]);
        }
        flat = intervals.length;
        const Paint = win.Highlight;
        if (win.CSS?.highlights && Paint) {
          for (const colour of COLOURS) {
            const paint = ranges.get(colour);
            if (paint.length)
              win.CSS.highlights.set("arctic-" + colour, new Paint(...paint));
          }
        } else if (intervals.length) {
          fallbackMark(root, content, intervals);
          const rebuilt = textOf(root);
          hitRanges = [...resolved].flatMap(([id, quote]) => {
            const range = find(root, rebuilt, quote);
            return range ? [{ id, range }] : [];
          });
          const fresh = new Map(hitRanges.map(({ id, range }) => [id, range]));
          for (const passage of inked)
            passage.range = fresh.get(passage.id) ?? passage.range;
        }
        if (reader && (inked.length || ink))
          inkFor(root).draw(inked, sameDocument);
        return missing;
      },
      painted() {
        return flat + (ink?.size ?? 0);
      },
      bounds(id) {
        const range = hitRanges.find((item) => item.id === id)?.range;
        if (!range)
          return null;
        const rect = range.getBoundingClientRect();
        const shift = shiftOf(rootElement());
        return {
          x: rect.x + shift.x,
          y: rect.y + shift.y,
          width: rect.width,
          height: rect.height
        };
      },
      reveal(id) {
        const quote = resolved.get(id);
        if (!quote)
          return false;
        const root = current();
        const range = find(root, textOf(root), quote);
        if (!range)
          return false;
        const distance = () => range.getBoundingClientRect().top + shiftOf(root).y - window.innerHeight * 0.3;
        revealing = true;
        window.scrollTo({
          top: Math.max(0, window.scrollY + distance()),
          behavior: "instant"
        });
        if (root.ownerDocument !== document && Math.abs(distance()) > 1) {
          root.ownerDocument.defaultView.scrollBy({
            top: distance(),
            behavior: "instant"
          });
        }
        requestAnimationFrame(() => requestAnimationFrame(() => {
          revealing = false;
        }));
        ink?.retrace(id, RETRACE_DELAY_MS);
        return true;
      }
    };
  })();
})();
