// Runs inside a page of HTML under review, before anything of the page's own (lib/html.mjs puts it there).
// It is ReWriter's hands in the sandboxed frame: it reads the page's text, marks passages, says where they
// are, and passes on what the author does there (select, click, point at a block, press a key). What any of
// it means is decided by ReWriter's own page, on the other end (ui/htmlview.js).
//
// The page must look and work as it does without ReWriter. So nothing is wrapped or inserted: text is marked
// with the CSS Custom Highlight API, which paints ranges and leaves the document alone; our styles are a
// constructed stylesheet and know only our own names. All that is ever written to the page's elements is the
// attribute that outlines a commented image or chart.
//
// The page's scripts are not to be trusted with the review. They cannot reach ReWriter's page (the sandbox),
// and they cannot speak for the author: we talk over a port that only this closure holds, and events a
// script made up (isTrusted) are not passed on. They share this realm, though, and can replace what is built
// in: whatever touches the port or says which key was pressed goes through functions taken before any of them ran.
(() => {
  'use strict';
  document.currentScript?.remove();

  // In a sandbox these throw when touched, which would stop a page that merely remembers a theme or a tab.
  // Here they work, and forget everything when the frame goes.
  const storage = () => {
    const kept = new Map();
    const own = {
      getItem: (k) => (kept.has(String(k)) ? kept.get(String(k)) : null),
      setItem: (k, v) => { kept.set(String(k), String(v)); },
      removeItem: (k) => { kept.delete(String(k)); },
      clear: () => kept.clear(),
      key: (i) => [...kept.keys()][i] ?? null,
    };
    return new Proxy({}, {
      get: (_, k) => (k === 'length' ? kept.size : (Object.hasOwn(own, k) ? own[k] : kept.get(String(k)))),
      set: (_, k, v) => { own.setItem(k, v); return true; },
      has: (_, k) => kept.has(String(k)),
      deleteProperty: (_, k) => { own.removeItem(k); return true; },
      ownKeys: () => [...kept.keys()],
      getOwnPropertyDescriptor: (_, k) => (kept.has(String(k)) ? { value: kept.get(String(k)), writable: true, enumerable: true, configurable: true } : undefined),
    });
  };
  for (const name of ['localStorage', 'sessionStorage']) {
    try { void window[name]; } catch {
      try { Object.defineProperty(window, name, { value: storage(), configurable: true }); } catch { /* the page gets the error it would get */ }
    }
  }
  try { void document.cookie; } catch {
    try { Object.defineProperty(document, 'cookie', { get: () => '', set: () => {}, configurable: true }); } catch { /* as above */ }
  }

  if (window.parent === window) return; // in a tab of its own: nobody to talk to

  const { apply } = Reflect;
  const getter = (proto, name) => { const { get } = Object.getOwnPropertyDescriptor(proto, name); return (o) => apply(get, o, []); };
  const dataOf = getter(MessageEvent.prototype, 'data');
  const keyOfEvent = getter(KeyboardEvent.prototype, 'key');
  const later = window.setTimeout.bind(window);

  const { port1: port, port2 } = new MessageChannel();
  const send = port.postMessage.bind(port);
  const post = (type, data) => send({ rw: type, ...data });
  window.parent.postMessage({ rw: 'hello', href: location.href }, '*', [port2]);

  // ---------- the page's text ----------
  // The same text the CLI works out from the source (lib/html.mjs), as far as no script has changed it:
  // whitespace collapsed, trimmed. map[i] is where plain[i] stands in the text nodes laid end to end.
  const NOT_TEXT = 'script, style, template, noscript, noembed, noframes, iframe';
  let index = { nodes: [], plain: '', map: [] };
  let version = 0;

  function readText() {
    const nodes = [];
    const map = [];
    let plain = '';
    let raw = 0;
    let space = -1;
    if (document.body) {
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT,
        (n) => (n.parentElement?.closest(NOT_TEXT) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT));
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const { data } = n;
        nodes.push({ node: n, start: raw, end: raw + data.length });
        for (let i = 0; i < data.length; i++, raw++) {
          if (/\s/.test(data[i])) { if (space < 0) space = raw; continue; }
          if (space >= 0 && plain) { plain += ' '; map.push(space); }
          space = -1;
          plain += data[i]; map.push(raw);
        }
      }
    }
    return { nodes, plain, map };
  }

  // The first place in plain that stands at or after a raw position.
  function plainAt(raw) {
    let lo = 0;
    let hi = index.map.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (index.map[mid] < raw) lo = mid + 1; else hi = mid; }
    return lo;
  }
  // A stretch of raw text as [start, end) in plain, without spaces at its ends; null when nothing is left.
  function plainSpan(a, b) {
    let start = plainAt(a);
    let end = plainAt(b);
    while (start < end && index.plain[start] === ' ') start++;
    while (end > start && index.plain[end - 1] === ' ') end--;
    return start < end ? { start, end } : null;
  }
  function spanOfRange(r) {
    let a = null;
    let b = null;
    for (const t of index.nodes) {
      if (!r.intersectsNode(t.node)) { if (a === null) continue; break; }
      a ??= t.start + (t.node === r.startContainer ? r.startOffset : 0);
      b = t.node === r.endContainer ? t.start + r.endOffset : t.end;
    }
    return a === null ? null : plainSpan(a, b);
  }
  function spanOfElement(el) {
    const inside = index.nodes.filter((t) => el.contains(t.node));
    return inside.length ? plainSpan(inside[0].start, inside.at(-1).end) : null;
  }
  // Where an element stands in the text: the text that follows its start.
  function placeOfElement(el) {
    const next = index.nodes.find((t) => el.compareDocumentPosition(t.node) & Node.DOCUMENT_POSITION_FOLLOWING);
    return next ? plainAt(next.start) : index.plain.length;
  }
  // A passage as ranges, one for each text node that shows some of it.
  function rangesOf(start, end) {
    const a = index.map[start];
    const b = index.map[end - 1] + 1;
    const out = [];
    for (const t of index.nodes) {
      if (t.end <= a) continue;
      if (t.start >= b) break;
      const from = Math.max(0, a - t.start);
      const to = Math.min(t.end, b) - t.start;
      if (!t.node.data.slice(from, to).trim()) continue;
      const r = document.createRange();
      r.setStart(t.node, from);
      r.setEnd(t.node, to);
      out.push(r);
    }
    return out;
  }

  // ---------- elements: what has no text of its own to select ----------
  const MEDIA = 'img, video, canvas, iframe, object, embed, audio, input, textarea, select, progress, meter';
  const squeeze = (s) => String(s || '').replace(/\s+/g, ' ').trim();

  // What an element is called, for the author's card and for Claude: its own label, else the heading it is under.
  function labelOf(el) {
    const own = squeeze(el.getAttribute('aria-label') || el.getAttribute('alt') || el.getAttribute('title') || el.getAttribute('placeholder')
      || [...el.children].find((c) => c.localName === 'title')?.textContent || el.closest('figure')?.querySelector('figcaption')?.textContent);
    if (own) return own.slice(0, 200);
    let heading = null;
    for (const x of document.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
      if (!(x.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) break;
      if (squeeze(x.textContent)) heading = x;
    }
    return heading ? `under "${squeeze(heading.textContent).slice(0, 120)}"` : '';
  }
  const only = (sel, el) => { const all = document.querySelectorAll(sel); return all.length === 1 && all[0] === el; };
  // How Claude and a later round find the element: the file an image shows, else a selector.
  function keyOf(el) {
    const src = el.matches('img, video') ? el.getAttribute('src') || '' : '';
    if (src && !src.startsWith('data:') && src.length < 500 && only(`${el.localName}[src="${CSS.escape(src)}"]`, el)) return src;
    const steps = [];
    for (let e = el; e && e !== document.body && e.parentElement; e = e.parentElement) {
      if (e.id && only(`#${CSS.escape(e.id)}`, e)) { steps.unshift(`#${CSS.escape(e.id)}`); return steps.join(' > '); }
      const same = [...e.parentElement.children].filter((x) => x.localName === e.localName);
      steps.unshift(CSS.escape(e.localName) + (same.length > 1 ? `:nth-of-type(${same.indexOf(e) + 1})` : ''));
    }
    return ['body', ...steps].join(' > ');
  }
  function findElement({ tag, key, quote }) {
    const all = [...document.querySelectorAll(CSS.escape(tag))];
    if (tag === 'img' || tag === 'video') {
      const bySrc = key && (all.find((e) => e.getAttribute('src') === key) || all.find((e) => (e.getAttribute('src') || '').endsWith(key)));
      if (bySrc) return bySrc;
    }
    let at = null;
    try { at = key ? document.querySelector(key) : null; } catch { /* not a selector */ }
    if (at?.localName !== tag) at = null;
    if (!quote || (at && labelOf(at) === quote)) return at;
    return all.find((e) => labelOf(e) === quote) || at || all.find((e) => squeeze(e.textContent).includes(squeeze(quote))) || null;
  }

  // ---------- marks ----------
  const COLOUR = { NITPICK: '107,114,128', MINOR: '37,99,235', MAJOR: '217,119,6', BLOCKER: '220,38,38', USER: '124,58,237' };
  const RANK = { USER: 0, NITPICK: 1, MINOR: 2, MAJOR: 3, BLOCKER: 4 };
  const line = (rgb, style, width = 2) => `text-decoration-line: underline; text-decoration-style: ${style}; text-decoration-color: rgb(${rgb}); text-decoration-thickness: ${width}px; text-decoration-skip-ink: none;`;
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(Object.entries(COLOUR).map(([sev, rgb]) => `
    ::highlight(rw-${sev}) { background-color: rgba(${rgb}, .2); ${line(rgb, sev === 'USER' ? 'dashed' : 'solid')} }
    ::highlight(rw-${sev}-addressed) { ${line(rgb, 'dotted')} }
    [data-rw-mark~="${sev}"] { outline: 3px ${sev === 'USER' ? 'dashed' : 'solid'} rgb(${rgb}) !important; outline-offset: -3px !important; }`).join('') + `
    ::highlight(rw-active) { background-color: rgba(37, 99, 235, .26); text-decoration-line: underline; text-decoration-thickness: 3px; }
    ::highlight(rw-flash) { background-color: rgba(37, 99, 235, .5); }
    [data-rw-mark~="active"] { outline-width: 5px !important; outline-offset: -5px !important; }
    [data-rw-mark~="flash"] { outline-color: rgb(37, 99, 235) !important; }`);
  const pointing = new CSSStyleSheet(); // on while the mouse is over a marked passage
  pointing.replaceSync('* { cursor: pointer !important; }');
  pointing.disabled = true;
  function putStyles() {
    const have = document.adoptedStyleSheets;
    if (!have.includes(sheet)) document.adoptedStyleSheets = [...have, sheet, pointing];
  }

  const registry = window.CSS?.highlights; // a browser without it shows the bubbles and the cards, unmarked text
  const paint = (name, ranges, priority) => {
    if (!registry) return;
    if (!ranges.length) { registry.delete(name); return; }
    const hl = new Highlight(...ranges);
    hl.priority = priority;
    registry.set(name, hl);
  };

  let wanted = []; // what ReWriter asked to have marked: { id, start, end } or { id, element: {tag, key, quote} }, with sev, addressed, active
  let marks = []; // the same, found in the page: with ranges or el
  let flashing = null;

  function applyMarks() {
    putStyles();
    marks = wanted.map((w) => (w.element ? { ...w, el: findElement(w.element) } : { ...w, ranges: rangesOf(w.start, w.end) }));
    for (const sev of Object.keys(COLOUR)) {
      const of = (addressed) => marks.filter((k) => k.ranges && k.sev === sev && Boolean(k.addressed) === addressed).flatMap((k) => k.ranges);
      paint(`rw-${sev}`, of(false), RANK[sev]);
      paint(`rw-${sev}-addressed`, of(true), RANK[sev]);
    }
    paint('rw-active', marks.filter((k) => k.ranges && k.active).flatMap((k) => k.ranges), 10);
    paint('rw-flash', marks.filter((k) => k.ranges && k.id === flashing).flatMap((k) => k.ranges), 11);
    const worn = new Map(); // element -> the words of its attribute
    for (const k of [...marks].sort((a, b) => RANK[a.sev] - RANK[b.sev])) {
      if (k.el) worn.set(k.el, [k.sev, k.active || (worn.get(k.el) || []).includes('active') ? 'active' : '', k.id === flashing ? 'flash' : ''].filter(Boolean));
    }
    for (const el of document.querySelectorAll('[data-rw-mark]')) if (!worn.has(el)) el.removeAttribute('data-rw-mark');
    for (const [el, words] of worn) { const v = words.join(' '); if (el.getAttribute('data-rw-mark') !== v) el.setAttribute('data-rw-mark', v); }
    layout();
  }

  const rectsOf = (k) => (k.el ? [k.el.getBoundingClientRect()] : (k.ranges || []).flatMap((r) => [...r.getClientRects()])).filter((r) => r.width > 0 && r.height > 0);

  // Where the marks are, measured from the top left of the page (not of what is on screen), so that plain
  // scrolling moves them all alike. Said only when something moved.
  let said = '';
  function layout() {
    const x = window.scrollX;
    const y = window.scrollY;
    const items = marks.map((k) => {
      const r = rectsOf(k)[0];
      return {
        id: k.id,
        found: Boolean(k.el || k.ranges?.length),
        at: k.el ? placeOfElement(k.el) : (k.start ?? 0),
        rect: r ? { left: Math.round(r.left + x), right: Math.round(r.right + x), top: Math.round(r.top + y), bottom: Math.round(r.bottom + y) } : null,
      };
    });
    const now = JSON.stringify([version, x, y, items]);
    if (now === said) return;
    said = now;
    post('layout', { version, scroll: { x, y }, items });
    sayHovered();
  }
  let framed = false;
  function layoutSoon() {
    if (framed) return;
    framed = true;
    requestAnimationFrame(() => { framed = false; layout(); });
  }

  // ---------- following the page as it changes ----------
  let timer = null;
  let cost = 0;
  let complete = null;
  function refresh() {
    timer = null;
    const t0 = performance.now();
    const fresh = readText();
    const changed = fresh.plain !== index.plain;
    const done = document.readyState !== 'loading';
    index = fresh;
    if (changed || done !== complete) {
      complete = done;
      version++;
      // Old positions mean nothing in a new text: ReWriter sends new ones for this version.
      if (changed) { wanted = wanted.filter((w) => w.element); }
      post('text', { version, plain: index.plain, complete });
      sayHovered();
      if (changed) saySelection();
    }
    applyMarks(); // the text may be the same and the nodes new
    cost = performance.now() - t0;
  }
  // At once for the first change, then at a pace the page's size allows.
  const refreshSoon = () => { timer ??= setTimeout(refresh, Math.max(100, cost * 10)); };
  new MutationObserver((list) => {
    if (list.some((x) => x.type !== 'attributes')) refreshSoon();
    if (list.some((x) => x.type === 'attributes' && x.attributeName !== 'data-rw-mark')) layoutSoon();
  }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true });
  document.addEventListener('readystatechange', refreshSoon);
  for (const type of ['load', 'toggle', 'transitionend', 'animationend']) window.addEventListener(type, layoutSoon, true);
  window.addEventListener('resize', layoutSoon);
  window.addEventListener('scroll', layoutSoon, true);
  document.fonts?.addEventListener?.('loadingdone', layoutSoon);
  const sizes = new ResizeObserver(layoutSoon);
  sizes.observe(document.documentElement);
  document.addEventListener('DOMContentLoaded', () => { if (document.body) sizes.observe(document.body); });

  // ---------- what the author does ----------
  const pageRect = (r) => ({ left: r.left + window.scrollX, right: r.right + window.scrollX, top: r.top + window.scrollY, bottom: r.bottom + window.scrollY });
  const size = (k) => (k.el ? Infinity : k.end - k.start);

  // The marks under the mouse, the shortest passage first. What lies over a passage (a sticky header, say)
  // is not the passage: the element that was hit has to have to do with it.
  function marksAt(e) {
    const hits = marks.filter((k) => {
      if (k.el) return k.el.contains(e.target);
      return k.ranges.some((r) => r.intersectsNode(e.target)) && rectsOf(k).some((r) => e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom);
    });
    return hits.sort((a, b) => size(a) - size(b));
  }

  function selection() {
    const s = document.getSelection();
    if (!s || s.isCollapsed || !s.rangeCount) return null;
    const r = s.getRangeAt(0);
    const span = spanOfRange(r);
    return span && { ...span, rect: pageRect(r.getBoundingClientRect()) };
  }

  const passed = (fn) => (e) => { if (e.isTrusted) fn(e); };
  window.addEventListener('mousedown', passed((e) => post('down', { onMark: marksAt(e).length > 0 })), true);
  // What is selected is told as it changes, however the author does it; the end of a drag is when the button
  // to comment on it comes up.
  const saySelection = (done = false) => post('selection', { version, selection: selection(), done });
  window.addEventListener('mouseup', passed(() => later(() => saySelection(true), 0)), true);
  let selecting = false;
  document.addEventListener('selectionchange', () => {
    if (selecting) return;
    selecting = true;
    later(() => { selecting = false; saySelection(); }, 50);
  });
  window.addEventListener('click', passed((e) => {
    // A link leads out of the review, to a tab of its own, as in a markdown document; one within the page works.
    const a = e.target.closest?.('a[href], area[href]');
    if (a && /^(https?|mailto|tel):/i.test(a.href) && a.href.split('#')[0] !== location.href.split('#')[0]) { a.target = '_blank'; a.rel = 'noopener'; }
    if (document.getSelection()?.isCollapsed === false) return;
    const hit = marksAt(e);
    if (!hit.length) return;
    const r = hit[0].el ? hit[0].el.getBoundingClientRect() : rectsOf(hit[0])[0];
    post('click', { ids: hit.map((k) => k.id), rect: pageRect(r) });
  }), true);

  // The block under the mouse, which the "+" is for: the nearest one with words of its own, or an element
  // without any (an image, a chart, a form field). A box that only holds other blocks is not one.
  const inline = (el) => /^(inline|contents|ruby.*)$/.test(getComputedStyle(el).display);
  const hasWords = (el) => [...el.childNodes].some((n) => (n.nodeType === Node.TEXT_NODE ? n.data.trim()
    : n.nodeType === Node.ELEMENT_NODE && !n.matches(NOT_TEXT) && inline(n) && hasWords(n)));
  function blockAt(target) {
    let el = target;
    if (!(el instanceof Element)) return null;
    if (el.matches(MEDIA)) return el;
    let svg = el.closest('svg');
    while (svg?.parentElement?.closest('svg')) svg = svg.parentElement.closest('svg');
    if (svg) {
      const r = svg.getBoundingClientRect();
      if (r.width >= 40 || r.height >= 40) return svg;
      el = svg.parentElement; // an icon belongs to the words beside it
    }
    while (el && el !== document.body && inline(el)) el = el.parentElement;
    return el && el !== document.body && el !== document.documentElement && hasWords(el) ? el : null;
  }
  let hovered = null; // { el, version, span, element }
  // Says which block it is and where: again whenever the page moved or its text changed under the mouse.
  function sayHovered() {
    if (!hovered) return;
    const { el } = hovered;
    if (!el.isConnected) { hovered = null; post('leave'); return; }
    if (hovered.version !== version) {
      const bare = el.matches(MEDIA) || el.localName === 'svg';
      Object.assign(hovered, { version, span: bare ? null : spanOfElement(el), element: bare ? { tag: el.localName, key: keyOf(el), quote: labelOf(el) } : null });
    }
    if (!hovered.span && !hovered.element) { hovered = null; return; }
    post('hover', { version, span: hovered.span, element: hovered.element, rect: pageRect(el.getBoundingClientRect()) });
  }
  window.addEventListener('mouseover', passed((e) => {
    const el = blockAt(e.target);
    if (!el || el === hovered?.el) return;
    hovered = { el, version: null };
    sayHovered();
  }), true);
  document.addEventListener('mouseleave', () => { hovered = null; post('leave'); });
  let moved = null;
  window.addEventListener('mousemove', passed((e) => {
    if (!moved) requestAnimationFrame(() => { pointing.disabled = !marksAt(moved).length; moved = null; });
    moved = { target: e.target, clientX: e.clientX, clientY: e.clientY };
  }), true);

  // ReWriter's keys work while the page has the focus, unless the page wants the key: it is typed into a
  // field, or a script of the page has dealt with it.
  window.addEventListener('keydown', passed((e) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
    if (e.target.isContentEditable || e.target.closest?.('input, textarea, select')) return;
    const key = keyOfEvent(e);
    if (key === 'c') saySelection(); // it is about what is selected now
    if (key === 'Escape' || /^[a-z?]$/.test(key)) post('key', { key, repeat: e.repeat });
  }));

  // ---------- what ReWriter asks for ----------
  const scrolls = (el) => el.scrollHeight > el.clientHeight + 1 && /auto|scroll|overlay/.test(getComputedStyle(el).overflowY);

  // Brings a mark to a third of the way down, in whatever scrolls around it: the page, or a box in the page.
  function goTo(id) {
    if (id === null) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    const k = marks.find((x) => x.id === id);
    if (!k) return;
    const at = k.el || k.ranges[0]?.startContainer.parentElement;
    if (!at) return;
    for (let d = at.closest('details:not([open])'); d; d = d.parentElement?.closest('details:not([open])')) d.open = true;
    const r = rectsOf(k)[0];
    if (!r) { post('hidden', { id }); return; }
    let box = at;
    while (box && box !== document.body && box !== document.documentElement && !scrolls(box)) box = box.parentElement;
    const inner = box && box !== document.body && box !== document.documentElement ? box : null;
    if (r.left < 0 || r.right > window.innerWidth) at.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (inner) {
      inner.scrollBy({ top: r.top - inner.getBoundingClientRect().top - inner.clientHeight / 3, behavior: 'smooth' });
      const b = inner.getBoundingClientRect();
      if (b.top < 0 || b.top > window.innerHeight * 0.6) window.scrollBy({ top: b.top - 20, behavior: 'smooth' });
    } else window.scrollBy({ top: r.top - window.innerHeight / 3, behavior: 'smooth' });
    flashing = id;
    applyMarks();
    setTimeout(() => { if (flashing === id) { flashing = null; applyMarks(); } }, 900);
  }

  // While an event is being handled, any function of the page's that gets called can look it up (window.event),
  // and this one would lead to the port: so it is over before anything is done about what it said.
  port.onmessage = (e) => {
    const data = dataOf(e);
    later(() => obey(data), 0);
  };
  function obey(data) {
    if (data.rw === 'marks') {
      // Positions in a text that is no longer the page's: new ones are on their way.
      if (data.version !== version) return;
      wanted = data.marks;
      applyMarks();
    } else if (data.rw === 'go') goTo(data.id);
    else if (data.rw === 'wheel') {
      // Of a page that keeps still and scrolls a box in its middle, that box.
      let box = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
      while (box && box !== document.body && box !== document.documentElement && !(scrolls(box) && box.clientHeight > window.innerHeight / 2)) box = box.parentElement;
      (box && box !== document.body && box !== document.documentElement ? box : window).scrollBy({ left: data.x, top: data.y, behavior: 'instant' });
    }
    else if (data.rw === 'restore') {
      const back = () => window.scrollTo({ left: data.x, top: data.y, behavior: 'instant' });
      back();
      // Not all there yet: again when it is, unless the author has moved on by then.
      if (document.readyState !== 'complete') {
        const y = window.scrollY;
        window.addEventListener('load', () => { if (Math.abs(window.scrollY - y) < 2) back(); }, { once: true });
      }
    } else if (data.rw === 'there?') post('here');
  }
  refreshSoon();
})();
