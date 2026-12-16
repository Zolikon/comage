// A page of HTML under review, in a frame of its own inside ReWriter's page. The frame is what keeps the two
// apart: neither's styles reach the other, `body`, `100vh` and media queries mean what they mean in a tab,
// and the page's scripts run without any access to ReWriter (the sandbox gives them an origin of their own).
// What ReWriter needs done in there is done by ui/frame.js; this is the near end of the line to it.

// The same as the response's own sandbox, see SANDBOX in lib/server.mjs.
const SANDBOX = 'allow-scripts allow-popups allow-popups-to-escape-sandbox';
// A page that takes itself somewhere else right after loading would do so again: it is not brought back.
const SETTLED_MS = 2000;
// How long our script has to say it is still there.
const ANSWER_MS = 500;

const num = (x) => (Number.isFinite(x) ? x : 0);
const asRect = (r) => ({ left: num(r?.left), right: num(r?.right), top: num(r?.top), bottom: num(r?.bottom) });

// mount: where the frame goes. on: what is called with what happens in the page:
//   text()              its text is known, or has changed: see view.plain
//   layout({ scrolled, moved })   where the marks are (view.places) or how far the page is scrolled (view.scroll) has changed
//   hover(block), leave()   block: { span: {start, end} } or { element: {tag, key, quote} }, and its rect
//   selection(sel)      sel: { start, end, rect }, or null when nothing is selected (any more)
//   click(ids, rect)    a marked passage was clicked
//   down({ onMark })    the mouse went down somewhere in the page
//   key({ key, repeat })   one of ReWriter's keys
//   hidden(id)          asked to go to a mark that is in no visible part of the page
// A rect is measured from the top left of the page in the frame; view.onScreen turns it into one on screen.
export function createHtmlView(mount, on) {
  let frame = null;
  let port = null;
  let version = 0;
  let loadedAt = 0;
  let answered = false;
  let away = false; // ReWriter shows something else in the page's place: the browser forgets how far it was scrolled
  const view = { src: null, plain: null, complete: false, places: new Map(), scroll: { x: 0, y: 0 } };
  const post = (type, data) => port?.postMessage({ rw: type, ...data });

  // A new element each time: giving the old one a new address would add a step to the tab's history.
  function build(src) {
    port?.close();
    port = null;
    version = 0;
    Object.assign(view, { src, plain: null, complete: false, places: new Map() });
    frame = document.createElement('iframe');
    frame.setAttribute('sandbox', SANDBOX);
    frame.title = 'Document under review';
    frame.src = src;
    let loads = 0;
    const mine = frame;
    frame.addEventListener('load', () => {
      if (mine !== frame) return;
      const settled = performance.now() - loadedAt > SETTLED_MS;
      loadedAt = performance.now();
      if (++loads === 1 || !settled) return;
      // Either a link within the page was followed (Safari calls that a load too), or the page reloaded
      // itself or left, and our script went with it: then it is brought back.
      answered = false;
      post('there?');
      setTimeout(() => { if (mine === frame && !answered) build(src); }, ANSWER_MS);
    });
    mount.replaceChildren(frame);
  }

  // The first greeting is our script's, which runs before the page's own; a later one is not ours.
  window.addEventListener('message', (e) => {
    if (!frame || port || e.source !== frame.contentWindow || e.data?.rw !== 'hello' || !e.ports[0]) return;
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
      case 'selection': on.selection(data.selection && { start: data.selection.start, end: data.selection.end, rect: asRect(data.selection.rect) }); break;
      case 'click': on.click(data.ids, asRect(data.rect)); break;
      case 'down': on.down({ onMark: Boolean(data.onMark) }); break;
      case 'key': on.key({ key: String(data.key), repeat: Boolean(data.repeat) }); break;
      case 'here': answered = true; break;
      case 'hidden': on.hidden(data.id); break;
      default:
    }
  }

  return Object.assign(view, {
    // The page at this address; the same address again changes nothing.
    show(src) {
      if (src !== view.src) build(src);
      else if (away) post('restore', view.scroll);
      away = false;
    },
    // Out of sight for now. How far it was scrolled is kept, for when it or its next round is shown.
    leave() { away = true; },
    clear() {
      if (!frame) return;
      port?.close(); port = null; frame = null;
      Object.assign(view, { src: null, plain: null, complete: false, places: new Map(), scroll: { x: 0, y: 0 } });
      mount.replaceChildren();
    },
    // [{ id, sev, addressed, active, start, end }] for passages, with `element` instead of start and end for an element
    mark(marks) { if (version) post('marks', { version, marks }); },
    go(id) { post('go', { id }); },
    wheel(x, y) { post('wheel', { x, y }); },
    unselect() { post('unselect'); },
    onScreen(rect) {
      const f = mount.getBoundingClientRect();
      const x = f.left - view.scroll.x;
      const y = f.top - view.scroll.y;
      return { left: rect.left + x, right: rect.right + x, top: rect.top + y, bottom: rect.bottom + y };
    },
  });
}
