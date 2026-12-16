// A page of HTML under review, in a frame of its own inside ReWriter's page. The frame is what keeps the two
// apart: neither's styles reach the other, `body`, `100vh` and media queries mean what they mean in a tab,
// and the page's scripts run without any access to ReWriter (the sandbox gives them an origin of their own).
// What ReWriter needs done in there is done by ui/frame.js; this is the near end of the line to it.

// The same as the response's own sandbox, see SANDBOX in lib/server.mjs.
const SANDBOX = 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox';
// A page that takes itself somewhere else right after loading would do so again and again: it is followed or
// brought back this many times, until it has stood still for a while.
const TRIES = 3;
const SETTLED_MS = 2000;
// How long our script has to say it is still there: a short while when another page has already greeted us in
// its place, a long one when the page may only be busy.
const ANSWER_MS = 500;
const BUSY_MS = 8000;

const num = (x) => (Number.isFinite(x) ? x : 0);
const asRect = (r) => ({ left: num(r?.left), right: num(r?.right), top: num(r?.top), bottom: num(r?.bottom) });

// mount: where the frame goes. on: what is called with what happens in the page:
//   text()              its text is known, or has changed: see view.plain
//   layout({ scrolled, moved })   where the marks are (view.places) or how far the page is scrolled (view.scroll) has changed
//   hover(block), leave()   block: { span: {start, end} } or { element: {tag, key, quote} }, and its rect
//   selection(sel, done)   sel: { start, end, rect }, or null when nothing is selected (any more); done: the
//                       mouse was let go, as opposed to a selection still being made
//   click(ids, rect)    a marked passage was clicked
//   down({ onMark })    the mouse went down somewhere in the page
//   key({ key, repeat })   one of ReWriter's keys
//   hidden(id)          asked to go to a mark that is in no visible part of the page
//   gone()              the page took itself elsewhere and cannot be brought back
// A rect is measured from the top left of the page in the frame; view.onScreen turns it into one on screen.
export function createHtmlView(mount, on) {
  let frame = null;
  let port = null;
  let version = 0;
  let builtAt = 0;
  let tries = 0;
  let checking = null; // the wait for our script's answer
  let moved = null; // where a page that greeted us later says it is
  let away = false; // ReWriter shows something else in the page's place: the browser forgets how far it was scrolled
  const view = { src: null, plain: null, complete: false, places: new Map(), scroll: { x: 0, y: 0 } };
  const post = (type, data) => port?.postMessage({ rw: type, ...data });

  // A new element each time: giving the old one a new address would add a step to the tab's history.
  function build(src, at = src) {
    port?.close();
    port = null;
    version = 0;
    clearTimeout(checking); checking = null; moved = null;
    builtAt = performance.now();
    Object.assign(view, { src, plain: null, complete: false, places: new Map() });
    on.selection(null, false);
    on.leave();
    frame = document.createElement('iframe');
    frame.setAttribute('sandbox', SANDBOX);
    frame.title = 'Document under review';
    frame.src = at;
    const mine = frame;
    // Also a link within the page that was followed (Safari calls that a load), so this only asks.
    frame.addEventListener('load', () => { if (mine === frame) check(); });
    setTimeout(() => { if (mine === frame && !checking) check(); }, SETTLED_MS + 100);
    mount.replaceChildren(frame);
  }

  // Is our script still in the page? Not after the page reloaded or redirected itself.
  function check() {
    clearTimeout(checking);
    const mine = frame;
    checking = setTimeout(() => { checking = null; if (mine === frame) bringBack(); }, moved ? ANSWER_MS : BUSY_MS);
    post('there?');
  }
  // To where it went, if that is the same document under another query ("?theme=light"), else to the start.
  // Which round and version it is stays ours to say.
  function bringBack() {
    if (++tries > TRIES) { on.gone(); return; }
    const ours = new URL(view.src, location.href);
    let at = null;
    try { at = moved && new URL(moved); } catch { /* not an address */ }
    if (at?.origin !== ours.origin || at.pathname !== ours.pathname) { build(view.src); return; }
    for (const name of ['round', 'now', 'v']) at.searchParams.delete(name);
    for (const [name, value] of ours.searchParams) at.searchParams.set(name, value);
    build(view.src, at.href);
  }

  // The first greeting is our script's, which runs before the page's own. A later one may be anyone's: no port
  // is taken from it, it only has us look whether our script is still there.
  window.addEventListener('message', (e) => {
    if (!frame || e.source !== frame.contentWindow || e.data?.rw !== 'hello') return;
    if (port) { moved = String(e.data.href); check(); return; }
    if (!e.ports[0]) return;
    [port] = e.ports;
    const back = { ...view.scroll };
    port.onmessage = ({ data }) => receive(data, back);
  });

  function receive(data, back) {
    if (data.version !== undefined && data.rw !== 'text' && data.version !== version) return; // about a text that is gone
    switch (data.rw) {
      case 'text': {
        const first = view.plain === null;
        version = data.version;
        view.plain = String(data.plain);
        view.complete = Boolean(data.complete);
        if (first && (back.x || back.y)) post('restore', back); // where the author was before the reload
        on.text();
        break;
      }
      case 'layout': {
        if (away) break;
        const scroll = { x: num(data.scroll?.x), y: num(data.scroll?.y) };
        const scrolled = scroll.x !== view.scroll.x || scroll.y !== view.scroll.y;
        const places = new Map(data.items.map((i) => [i.id, { found: Boolean(i.found), at: num(i.at), rect: i.rect ? asRect(i.rect) : null }]));
        const moved = JSON.stringify([...places]) !== JSON.stringify([...view.places]);
        Object.assign(view, { scroll, places });
        on.layout({ scrolled, moved });
        break;
      }
      case 'hover': on.hover({ span: data.span, element: data.element, rect: asRect(data.rect) }); break;
      case 'leave': on.leave(); break;
      case 'selection': on.selection(data.selection && { start: num(data.selection.start), end: num(data.selection.end), rect: asRect(data.selection.rect) }, Boolean(data.done)); break;
      case 'click': on.click(data.ids, asRect(data.rect)); break;
      case 'down': on.down({ onMark: Boolean(data.onMark) }); break;
      case 'key': on.key({ key: String(data.key), repeat: Boolean(data.repeat) }); break;
      case 'here':
        clearTimeout(checking); checking = null; moved = null;
        if (performance.now() - builtAt > SETTLED_MS) tries = 0;
        break;
      case 'hidden': on.hidden(data.id); break;
      default:
    }
  }

  return Object.assign(view, {
    // The page at this address; the same address again changes nothing.
    show(src) {
      if (src !== view.src) { tries = 0; build(src); }
      else if (away) post('restore', view.scroll);
      away = false;
    },
    // Out of sight for now. How far it was scrolled is kept, for when it or its next round is shown.
    leave() { away = true; },
    clear() {
      if (!frame) return;
      port?.close(); port = null; frame = null;
      clearTimeout(checking); checking = null;
      Object.assign(view, { src: null, plain: null, complete: false, places: new Map(), scroll: { x: 0, y: 0 } });
      mount.replaceChildren();
    },
    // [{ id, sev, addressed, active, start, end }] for passages, with `element` instead of start and end for an element
    mark(marks) { if (version) post('marks', { version, marks }); },
    go(id) { post('go', { id }); },
    wheel(x, y) { post('wheel', { x, y }); },
    onScreen(rect) {
      const f = mount.getBoundingClientRect();
      const x = f.left - view.scroll.x;
      const y = f.top - view.scroll.y;
      return { left: rect.left + x, right: rect.right + x, top: rect.top + y, bottom: rect.bottom + y };
    },
  });
}
