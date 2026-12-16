// Local HTTP server for the ReWriter UI. Binds 127.0.0.1 only.
// One server per document, whichever Claude session asks: a running server records itself in
// <stateDir>/server.json, and a later `serve` for the same document hands out that server's URL.
import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, renameSync, rmSync, statSync, watch, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, normalize, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import * as m from './model.mjs';
import { approveBlock } from './flow.mjs';
import { acquire } from './lock.mjs';
import { isHtmlFile, withBridge } from './html.mjs';
import { renderDocument } from './render.mjs';
import { isSessionId, sessionTitle } from './session.mjs';
import { pingServer, removeRunning, writeRunning } from './running.mjs';
import { exportLibrary, importLibrary, libraries, listReviewers, MODELS, removeLibraryReviewer, saveLibraryReviewer } from './reviewers.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const UI = join(ROOT, 'ui');
// The plugin's version, shown beside the logo: the author can tell which version a page was served by.
const VERSION = (() => {
  try { return String(JSON.parse(readFileSync(join(ROOT, '.claude-plugin', 'plugin.json'), 'utf8')).version || ''); } catch { return ''; }
})();
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.mp4': 'video/mp4',
};

// What a page of HTML under review may load besides, from its own address (see `/doc/` below).
const DOC_MIME = {
  ...MIME, '.htm': MIME['.html'], '.json': 'application/json; charset=utf-8', '.csv': 'text/csv; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.avif': 'image/avif', '.ico': 'image/x-icon', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.wasm': 'application/wasm',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf',
};

// Article HTML is rendered into the page, so scripts are locked to our own files.
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src * data: blob:; media-src *; "
  + "connect-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'";
const HEADERS = { 'Cache-Control': 'no-store', 'Content-Security-Policy': CSP, 'X-Content-Type-Options': 'nosniff' };
// A page of HTML under review runs as it would on its own, its scripts and whatever it loads from the network
// included, but as a stranger to ReWriter: the sandbox gives it an origin of its own, so it can neither reach
// into ReWriter's page nor call its API. Said by the response and not only by the frame it is shown in, so
// that it holds in a tab of its own as well. Keep in step with SANDBOX in ui/htmlview.js.
// A form's own script may run, but no form is sent anywhere.
const SANDBOX = 'sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox';
const DOC_HEADERS = { 'Cache-Control': 'no-store', 'Content-Security-Policy': `${SANDBOX}; form-action 'none'`, 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };
const LOCAL_HOST = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i;

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, ...HEADERS });
  res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
}

function sendFile(res, file, headers = HEADERS) {
  if (!existsSync(file)) return send(res, 404, { error: 'not found' });
  res.writeHead(200, { 'Content-Type': DOC_MIME[extname(file).toLowerCase()] || 'application/octet-stream', ...headers });
  res.end(readFileSync(file));
}

// Resolve `rel` inside `base`, refusing anything that escapes it.
function safeJoin(base, rel) {
  const p = normalize(join(base, decodeURIComponent(rel)));
  return p === base || p.startsWith(base + sep) ? p : null;
}

function readBody(req) {
  return new Promise((resolveBody, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 1e6) { reject(new m.RwError('body too large', 413)); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) return resolveBody({});
      try { resolveBody(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new m.RwError('invalid JSON')); }
    });
    req.on('error', reject);
  });
}

const pathUrl = (p) => p.split(sep).map(encodeURIComponent).join('/');

// opts.session: the Claude session that started the server, used to name the page when the review itself
// has no session on record. opts.onSession: called with the id of each Claude session that says it uses
// this server (`serve` finding it already running). opts.onApproved: called when the author approved the
// document through this server. opts.onClosed: called when the author closed ReWriter through it.
// opts.configDir and opts.titlePollMs are there for tests.
export function createHandler(where, { session = null, onSession = () => {}, onApproved = () => {}, onClosed = () => {}, configDir, titlePollMs = 3000 } = {}) {
  const dir = m.target(where);
  const clients = new Set();
  let lastActivity = Date.now();
  // Which reviewer library a request is about: the author's own unless it names the project's.
  const library = (scope) => ({ scope: scope || 'user', root: dir.root });

  // The document as the page shows it: markdown as markup, a page of HTML as the address to frame. That
  // address is under a secret only ReWriter's own page is told (/api/state cannot be read from elsewhere),
  // because what is under it can be read across origins: the framed page is a stranger too. It names the
  // round and the text, so that either one changing loads the page anew; a stylesheet beside the document
  // may have changed with the round although the document did not.
  const docRoot = `/doc/${randomBytes(18).toString('base64url')}/`;
  const rendered = (round = null) => {
    const review = m.load(dir);
    const source = m.readArticle(dir, round);
    const article = renderDocument(source, m.articleName(dir, review));
    if (article.format !== 'html') return article;
    const at = pathUrl(relative(dir.root, m.articlePath(dir, review)));
    const v = createHash('sha256').update(source).digest('hex').slice(0, 12);
    return { ...article, frame: `${docRoot}${at}?${round ? `round=${round}` : `now=${review.rounds.at(-1).n}`}&v=${v}` };
  };
  // Below docRoot lies the project, so that a page's "../shared/style.css" works as it does on disk: the
  // document itself with our script in it, and the files a page loads. Its scripts can read (fetch) what is
  // in the document's folder; from elsewhere in the project a file can be used but not read. Fonts and module
  // scripts are asked for in the way that needs leave to read; the browser says what a request is for, and
  // a page cannot make that up.
  // Nothing hidden (.git, .env, .rewriter) is served, nor anything outside the project, and a link to such a
  // file is no way to it. A document kept in a hidden folder is the author's own choice: that folder is open.
  const USED_AS = ['font', 'script', 'style'];
  const servable = (file) => {
    if (file === m.articlePath(dir)) return file;
    let real;
    try { real = realpathSync(file); } catch { return null; }
    const within = (top, p) => p.startsWith(top + sep);
    for (const p of [file, real]) {
      const top = [dir.dir, dir.root].find((t) => within(t, p));
      if (!top || relative(top, p).split(sep).some((x) => x.startsWith('.'))) return null;
    }
    return real;
  };
  const sendDoc = (req, res, url) => {
    let file = null;
    try { file = safeJoin(dir.root, url.pathname.slice(docRoot.length)); } catch { /* a malformed address */ }
    const type = file && DOC_MIME[extname(file).toLowerCase()];
    const real = type ? servable(file) : null;
    if (!real || !statSync(real, { throwIfNoEntry: false })?.isFile()) return send(res, 404, { error: 'not found' });
    const isDocument = file === m.articlePath(dir);
    const readable = isDocument || real.startsWith(dir.dir + sep) || type.startsWith('font/') || USED_AS.includes(req.headers['sec-fetch-dest']);
    const body = isDocument ? withBridge(m.readArticle(dir, Number(url.searchParams.get('round')) || null)) : readFileSync(real);
    res.writeHead(200, { 'Content-Type': type, ...DOC_HEADERS, ...(readable ? { 'Access-Control-Allow-Origin': '*' } : {}) });
    return res.end(body);
  };

  // The page is named after the session working on the review: the one holding the latest round, else
  // the last one that held a round, else the one that started this server.
  const currentTitle = () => {
    let review = null;
    try { review = m.load(dir); } catch { /* no review (yet) */ }
    const holder = [...(review?.rounds || [])].reverse().find((r) => r.session)?.session || session;
    return sessionTitle(holder, configDir ? { configDir } : undefined);
  };
  // Session titles change while a session runs (Claude Code retitles it, the user renames it), and
  // nothing in the review changes when they do: while a tab is open, look again every few seconds.
  let shownTitle = null;
  let titleTimer = null;
  const watchTitle = () => {
    if (titleTimer) return;
    shownTitle = currentTitle();
    titleTimer = setInterval(() => {
      const title = currentTitle();
      if (title === shownTitle) return;
      shownTitle = title;
      handler.notify();
    }, titlePollMs);
    titleTimer.unref();
  };
  const unwatchTitle = () => { clearInterval(titleTimer); titleTimer = null; };

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    const method = req.method;
    // "Are you there?" is not someone using the server: a session's footer asks every few seconds
    // (`rewriter running`), and a server nobody looks at must still stop after its idle time.
    const isPing = method === 'GET' && path === '/api/ping';
    if (!isPing) lastActivity = Date.now();
    // DNS-rebinding guard: only answer requests addressed to the loopback host.
    if (!LOCAL_HOST.test(String(req.headers.host || ''))) throw new m.RwError('unexpected Host header', 403);

    if (method !== 'GET') {
      // Same-origin JSON only: blocks cross-site form posts against this local server.
      const origin = req.headers.origin;
      if (origin && origin !== `http://${req.headers.host}`) throw new m.RwError('cross-origin request refused', 403);
      if (!String(req.headers['content-type'] || '').startsWith('application/json')) throw new m.RwError('expected application/json', 415);
    }

    if (method === 'GET') {
      // Lets `serve` and `running` tell that this server is alive, which document it shows, and (by its
      // pid) that it is the server a record names and not a later one on the same port.
      // `round` is for the line a session shows about this server; left out when the review cannot be read.
      if (isPing) {
        let round;
        try { round = m.load(dir).rounds.at(-1)?.n; } catch { /* no review (any more) */ }
        return send(res, 200, { rewriter: true, document: documentId(dir), pid: process.pid, tabs: clients.size, round });
      }
      if (path === '/' || path === '/index.html') return sendFile(res, join(UI, 'index.html'));
      if (path.startsWith('/ui/')) { const f = safeJoin(UI, path.slice(4)); return f ? sendFile(res, f) : send(res, 403, { error: 'forbidden' }); }
      // The modules the page shares with the CLI, the server and the tests.
      if (path === '/lib/text.mjs' || path === '/lib/stage.mjs' || path === '/lib/flow.mjs') return sendFile(res, join(ROOT, 'lib', path.slice(5)));
      if (path === '/api/state') {
        const review = m.load(dir);
        let article = null;
        try { article = rendered(); } catch (e) { article = { error: e.message }; }
        shownTitle = currentTitle();
        return send(res, 200, { review, article, dir: dir.dir, articleFile: dir.file || review.article, docType: m.docType(review), sessionTitle: shownTitle, version: VERSION });
      }
      if (path === '/api/reviewers') {
        const review = m.load(dir);
        const last = [...review.rounds].reverse().find((r) => r.request?.aiReview);
        return send(res, 200, { reviewers: listReviewers(review, dir.root), models: MODELS, last: last ? last.request.reviewers : null, libraries: libraries(dir.root) });
      }
      if (path === '/api/reviewers/export') {
        const body = exportLibrary(library(url.searchParams.get('scope')));
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': 'attachment; filename="reviewers.json"', ...HEADERS });
        return res.end(body);
      }
      const rm = /^\/api\/round\/(\d+)$/.exec(path);
      if (rm) return send(res, 200, rendered(Number(rm[1])));
      if (path === '/api/events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', ...HEADERS, Connection: 'keep-alive' });
        // A tab that (re)connects may have missed changes, e.g. while the server was restarted: reload.
        res.write('retry: 1500\n\nevent: change\ndata: {}\n\n');
        clients.add(res);
        watchTitle();
        req.on('close', () => { clients.delete(res); lastActivity = Date.now(); if (!clients.size) unwatchTitle(); });
        return undefined;
      }
      if (path.startsWith(docRoot)) return sendDoc(req, res, url);
      // Anything else: an asset referenced by the article (images etc.), relative to the article dir.
      if (!path.startsWith('/api/') && !path.includes('/.rewriter')) {
        const f = safeJoin(dir.dir, path.slice(1));
        // What can hold scripts of its own (a page, a drawing) is sandboxed as the document is: opened in a
        // tab, on ReWriter's own origin, they could act on the review.
        const active = f && (isHtmlFile(f) || /\.svg$/i.test(f));
        if (f && (active || MIME[extname(f).toLowerCase()])) return sendFile(res, f, active ? DOC_HEADERS : HEADERS);
      }
      return send(res, 404, { error: 'not found' });
    }

    const body = await readBody(req);
    if (method === 'POST' && path === '/api/comments') return send(res, 200, m.userComment(dir, body));
    if (method === 'POST' && path === '/api/comments/approve') return send(res, 200, m.approveComments(dir, body));
    if (method === 'POST' && path === '/api/submit') return send(res, 200, m.submit(dir, body));
    // The third way to end a round: the document is final, the review is closed (and this server stops).
    if (method === 'POST' && path === '/api/approve') {
      // What the page does not offer, the server does not do: nothing the author asked for is dropped by
      // an approval from a tab that has not caught up. (The CLI's `approve` is the author saying so in words.)
      const why = approveBlock(m.load(dir));
      if (why) throw new m.RwError(why, 409);
      const round = m.approve(dir, { note: body?.note });
      send(res, 200, round);
      onApproved();
      return undefined;
    }
    // "Close ReWriter": not a way a round ends. Nothing is sent and the review is kept; this server stops.
    if (method === 'POST' && path === '/api/close') {
      send(res, 200, m.closeUi(dir));
      onClosed();
      return undefined;
    }
    // A Claude session that found this server running: recorded, so its footer can show this server.
    if (method === 'POST' && path === '/api/sessions') {
      if (isSessionId(body?.session)) onSession(body.session);
      return send(res, 200, { ok: true });
    }
    // The reviewer libraries: the author's own (their user file) and the project's. `scope` says which
    // (default: the author's). Saving also drops this review's own copy of that reviewer, so the saved
    // definition is the one in effect.
    if (method === 'PUT' && path === '/api/reviewers') {
      const saved = saveLibraryReviewer(body, m.docType(m.load(dir)), library(body?.scope));
      m.forgetReviewer(dir, saved.persona);
      return send(res, 200, saved);
    }
    // A reviewers file (an exported library) merged into one of the libraries.
    if (method === 'POST' && path === '/api/reviewers/import') {
      const result = importLibrary(body?.data, library(body?.scope));
      for (const persona of result.personas) m.forgetReviewer(dir, persona);
      return send(res, 200, result);
    }
    const rv = /^\/api\/reviewers\/([^/]+)$/.exec(path);
    if (rv && method === 'DELETE') {
      let persona;
      try { persona = decodeURIComponent(rv[1]); } catch { throw new m.RwError('bad reviewer name in URL', 400); }
      return send(res, 200, removeLibraryReviewer(persona, m.docType(m.load(dir)), library(url.searchParams.get('scope'))));
    }
    const cm = /^\/api\/comments\/(c\d+)(?:\/(decision|resolve|reopen))?$/.exec(path);
    if (cm) {
      const [, id, action] = cm;
      if (method === 'DELETE' && !action) return send(res, 200, m.deleteComment(dir, id));
      if (method === 'PUT' && !action) return send(res, 200, m.editComment(dir, id, body));
      if (method === 'POST' && action === 'decision') return send(res, 200, m.setDecision(dir, id, body));
      if (method === 'POST' && action === 'resolve') return send(res, 200, m.resolve(dir, id));
      if (method === 'POST' && action === 'reopen') return send(res, 200, m.reopen(dir, id));
    }
    return send(res, 404, { error: 'not found' });
  }

  const handler = (req, res) => {
    handle(req, res).catch((e) => {
      if (res.headersSent) { res.end(); return; }
      send(res, Number.isInteger(e.status) ? e.status : 500, { error: e.message });
    });
  };

  let timer = null;
  handler.notify = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { for (const c of clients) c.write('event: change\ndata: {}\n\n'); }, 150);
  };
  handler.clients = clients;
  handler.lastActivity = () => lastActivity;
  return handler;
}

// ---- which server shows which document ----

const recordFile = (dir) => join(dir.stateDir, 'server.json');

function documentId(dir) {
  const p = m.articlePath(dir);
  try { return realpathSync(p); } catch { return p; }
}

function readRecord(dir) {
  try { return JSON.parse(readFileSync(recordFile(dir), 'utf8')); } catch { return null; }
}

// The live server of a document, if it has one: { url, port, tabs }, else null.
export async function servedBy(where) {
  const dir = m.target(where);
  return findRunning(dir, readRecord(dir));
}

// The server already showing this document, if there is one. The record alone proves nothing: that
// process may be gone, and its port may belong to another document's server by now. So ask the port.
async function findRunning(dir, record) {
  if (!Number.isInteger(record?.port)) return null;
  const url = `http://127.0.0.1:${record.port}/`;
  const info = await pingServer(url);
  return info?.document === documentId(dir) ? { url, port: record.port, tabs: info.tabs } : null;
}

// Tells a running server that `session` uses it too. A server from before sessions were recorded answers
// 404, and one that is busy may not answer in time: either way the URL is still good, so nothing is thrown.
async function announce(url, session) {
  try {
    await fetch(`${url}api/sessions`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session }), signal: AbortSignal.timeout(1000),
    });
  } catch { /* the footer link is all that is lost */ }
}

function listen(server, port) {
  return new Promise((res) => {
    const failed = () => { server.off('listening', ok); res(false); };
    const ok = () => { server.off('error', failed); res(true); };
    server.once('error', failed);
    server.once('listening', ok);
    server.listen(port, '127.0.0.1');
  });
}

function openBrowser(url) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try { spawn(cmd, args, { stdio: 'ignore', detached: true }).unref(); } catch { /* print URL only */ }
}

const DEFAULT_PORT = 4870;
// How long a server stays up after its review was approved: long enough for open tabs to fetch the final state.
const APPROVED_STOP_MS = 1000;
// File-change events can be lost (a write right after the watch starts, a busy machine), and a lost one
// would leave an approved review's server running for good. So the question is also asked on a timer.
const APPROVED_POLL_MS = 2000;
const PORT_TRIES = 20;
// How long `serve` waits for a server the author closed to be gone: its 2 s check, its 1 s goodbye, and room.
const CLOSING_WAIT_MS = 5000;

// opts: port (first of 20 to try), open (the browser), idleMinutes (stop after this long with no browser
// tab connected and no request; 0 = never), session (the Claude session starting it, see createHandler),
// log and opener (replaceable output and browser launcher).
// Resolves to { url, port, reused, close(), closed }. `reused` means a server for this document was
// already running: nothing was started, and `closed` is already resolved.
export async function startServer(where, { port, open = true, idleMinutes = 120, session = null, log = (t) => process.stdout.write(t), opener = openBrowser } = {}) {
  const dir = m.target(where);
  const doc = m.articlePath(dir);
  // An approved review is over and about to be removed: there is nothing to show.
  if (m.load(dir).rounds.at(-1)?.status === 'approved') {
    throw new m.RwError(`${doc} was approved: its review is closed. To review it again, start a new review (init)`, 409);
  }
  // Two sessions starting `serve` for one document at the same moment: the second waits and reuses.
  const release = acquire(join(dir.stateDir, 'serve.lock'), { timeout: 10000 });
  try {
    const record = readRecord(dir);
    let running = await findRunning(dir, record);
    // The author closed ReWriter and its server has not gone yet (it says goodbye to its tabs first, and
    // may take two seconds to notice a close made from the CLI): its URL is about to die, so it is not
    // handed out. Wait for it to stop, then start a new one. One that never stops is reused, as before.
    if (running && m.load(dir).uiClosedAt) {
      for (const until = Date.now() + CLOSING_WAIT_MS; running && Date.now() < until;) {
        await new Promise((r) => { setTimeout(r, 100); });
        running = await findRunning(dir, record);
      }
    }
    if (running) {
      if (isSessionId(session)) await announce(running.url, session);
      log(`ReWriter: already running for ${doc}\nReWriter: ${running.url}\n`);
      if (open && !running.tabs) opener(running.url);
      return { url: running.url, port: running.port, reused: true, close: async () => {}, closed: Promise.resolve() };
    }

    // The registry of running servers (lib/running.mjs): this server's record, and who asked for it.
    const sessions = isSessionId(session) ? [session] : [];
    let registered = null;
    const register = () => {
      if (!registered) return;
      try { writeRunning({ ...registered, sessions }); } catch { /* no footer link; the review still works */ }
    };
    // An approved review is over: when this server sees its review become approved (the UI button, or
    // `rewriter approve` from a session), it tells the tabs, waits a moment for them and for any `wait` to
    // read the approval, stops, and removes the review's state. In that order: a tab that is told to reload
    // must still find a state to load, so the state goes only once the server no longer answers.
    // What is removed is that approval and nothing else: if the document has a new review by then, it stays.
    const approvedAt = () => {
      try { const r = m.load(dir).rounds.at(-1); return r?.status === 'approved' ? r.approvedAt : null; } catch { return null; }
    };
    // The same goes for "Close ReWriter" (the UI button, or `rewriter close`), with one difference: the
    // review is kept. If it is approved during the goodbye, it is removed as an approved review is.
    const closedByAuthor = () => {
      try { return Boolean(m.load(dir).uiClosedAt); } catch { return false; }
    };
    let closing = false;
    let removeOnClose = null; // the approval (its approvedAt) whose review goes once the server has closed
    let stopTimer = null;
    const stopIfOver = () => {
      if (closing || stopTimer) return;
      if (!approvedAt() && !closedByAuthor()) return;
      handler.notify();
      stopTimer = setTimeout(() => {
        const at = approvedAt();
        log(at ? `ReWriter: ${doc} was approved, the review is closed: stopping and removing its state\n`
          : `ReWriter: closed by the author, nothing was sent: stopping (run serve again to reopen ${url})\n`);
        removeOnClose = at;
        close();
      }, APPROVED_STOP_MS);
      stopTimer.unref();
    };
    let approvalTimer = null;
    const handler = createHandler(dir, {
      session,
      onSession: (id) => { if (!sessions.includes(id)) { sessions.push(id); register(); } },
      onApproved: () => stopIfOver(),
      onClosed: () => stopIfOver(),
    });
    const articleFile = basename(doc);
    // A UI is about to be up again: the mark that the author had closed it comes off, before anything
    // here watches the review (this server must not stop over an old close).
    m.uiOpened(dir);
    const server = createServer(handler);
    // A restarted server takes its old port back when it can, so the URL the author has still works.
    const first = port ?? DEFAULT_PORT;
    const ports = Array.from({ length: PORT_TRIES }, (_, i) => first + i);
    if (port === undefined && Number.isInteger(record?.port)) ports.unshift(record.port);
    let bound = null;
    for (const p of ports) {
      if (await listen(server, p)) { bound = p; break; }
    }
    if (bound === null) throw new m.RwError(`no free port in ${first}-${first + PORT_TRIES - 1}`, 500);

    const url = `http://127.0.0.1:${bound}/`;
    const tmp = `${recordFile(dir)}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ pid: process.pid, port: bound, url, document: doc, startedAt: new Date().toISOString() }, null, 2)}\n`);
    renameSync(tmp, recordFile(dir));
    registered = { pid: process.pid, port: bound, url, document: documentId(dir), startedAt: new Date().toISOString() };
    register();
    const watchers = [
      watch(dir.dir, (_, f) => { if (!f || basename(String(f)) === articleFile) handler.notify(); }),
      watch(dir.stateDir, (_, f) => { if (!f || String(f) === 'review.json') { handler.notify(); stopIfOver(); } }),
    ];

    let idleTimer = null;
    let finished;
    const closed = new Promise((res) => { finished = res; });
    const onSignal = () => { close(); process.exit(0); };
    function close() {
      if (closing) return closed;
      closing = true;
      clearInterval(idleTimer);
      clearTimeout(stopTimer);
      clearInterval(approvalTimer);
      process.off('SIGINT', onSignal);
      process.off('SIGTERM', onSignal);
      watchers.forEach((w) => w.close());
      const mine = readRecord(dir);
      if (mine?.pid === process.pid && mine.port === bound) rmSync(recordFile(dir), { force: true });
      removeRunning(process.pid, bound);
      server.close(() => {
        if (removeOnClose) { try { m.removeApproved(dir, removeOnClose); } catch { /* the sweep gets it on the next touch */ } }
        finished();
      });
      server.closeAllConnections();
      return closed;
    }
    process.on('SIGINT', onSignal);
    process.on('SIGTERM', onSignal);

    approvalTimer = setInterval(stopIfOver, APPROVED_POLL_MS);
    approvalTimer.unref();

    // A server nobody looks at would hold its port for good (its session may be long gone).
    const idleMs = idleMinutes * 60000;
    if (idleMs > 0) {
      idleTimer = setInterval(() => {
        if (handler.clients.size || Date.now() - handler.lastActivity() < idleMs) return;
        log(`ReWriter: no browser tab for ${idleMinutes} minutes, stopping (run serve again to reopen ${url})\n`);
        close();
      }, Math.min(60000, Math.max(20, idleMs / 2)));
    }

    log(`ReWriter: reviewing ${doc}\nReWriter: ${url}\n`);
    if (open) opener(url);
    return { server, url, port: bound, reused: false, close, closed };
  } finally { release(); }
}
