// HTML documents: what the CLI and the server make of them. The page's side is in ui/frame.js and
// ui/htmlview.js; test/ui.test.mjs has the rules for those that can be checked without a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeHtml, htmlPlain, htmlTitle, isHtmlFile, withBridge } from '../lib/html.mjs';
import { renderDocument } from '../lib/render.mjs';
import { locateQuote } from '../lib/text.mjs';
import * as m from '../lib/model.mjs';
import { createHandler } from '../lib/server.mjs';
import { docName } from '../lib/running.mjs';
import { stateDir, tmpProject } from './helpers.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'rewriter.mjs');
const BRIDGE = '<script src="/ui/frame.js"></script>';

const PAGE = `<!doctype html>
<html lang="en">
<head>
  <title>Q3 &amp; Q4 report</title>
  <style>body { color: red } .x::after { content: "not text" }</style>
  <script>const s = "<body> </head> in a string";</script>
</head>
<body class="page">
  <!-- a comment with <b>markup</b> -->
  <h1>Quarterly <em>report</em></h1>
  <p>Revenue grew 12% caf&eacute; style.</p>
  <table><tr><td>North</td><td>South</td></tr></table>
  <p>Same words. Same words.</p>
  <canvas id="chart"></canvas>
  <script>document.body.append('Rendered by a script');</script>
</body>
</html>
`;

function project(files = { 'docs/report.html': PAGE }) {
  const root = tmpProject();
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  return root;
}

async function boot(root, rel) {
  const doc = join(root, rel);
  m.init(doc);
  m.publish(doc);
  const server = createServer(createHandler(doc));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const state = async () => (await fetch(`${base}/api/state`)).json();
  return { doc, server, base, state };
}

// ---- reading ----

test('a file is an HTML document by its name', () => {
  for (const f of ['a.html', 'a.HTM', '/x/y/index.html']) assert.ok(isHtmlFile(f), f);
  for (const f of ['a.md', 'html', 'a.html.md', '', undefined]) assert.ok(!isHtmlFile(f), String(f));
});

test('plain text: what the body shows, without the head, scripts, styles and comments', () => {
  const plain = htmlPlain(PAGE);
  assert.ok(plain.startsWith('Quarterly report Revenue grew 12% café style.'), plain);
  for (const no of ['in a string', 'not text', 'markup', 'Q3', 'Rendered by']) assert.ok(!plain.includes(no), no);
  assert.equal(htmlPlain('<title>T</title><h1>Hi</h1> a < b and c'), 'Hi a < b and c'); // a fragment, and a stray "<"
  assert.equal(htmlPlain('<head><title>T</title></head><p title="a > b">x</p>'), 'x');
  assert.equal(htmlPlain('<p>a</p><script>"<!--"</script><p>b</p>'), 'ab'); // a "<!--" in a script opens no comment
  assert.equal(htmlPlain('<p>a</p><noscript><p>no</p></noscript><iframe src="x">no</iframe>'), 'a');
});

test('title: <title>, else the first heading, else none', () => {
  assert.equal(htmlTitle(PAGE), 'Q3 & Q4 report');
  assert.equal(htmlTitle('<!-- <title>old</title> --><h1>The <b>one</b></h1>'), 'The one');
  assert.equal(htmlTitle('<p>x</p>'), null);
  assert.equal(htmlTitle('<h1>Chart</h1><svg><title>bars</title></svg>'), 'Chart'); // an svg's title is not the page's
});

test('renderDocument: markdown as before, HTML left as it is', () => {
  assert.match(renderDocument('# Hi', 'a.md').html, /<h1/);
  const r = renderDocument(PAGE, 'a.html');
  assert.deepEqual([r.format, r.title, r.html], ['html', 'Q3 & Q4 report', undefined]);
});

test('the bridge goes first in the head, never before the doctype, and changes nothing else', () => {
  const put = (s) => { const out = withBridge(s); assert.equal(out.replace(BRIDGE, ''), s); return out.indexOf(BRIDGE); };
  assert.equal(put(PAGE), PAGE.indexOf('<head>') + '<head>'.length);
  assert.equal(put('<!doctype html><p>x</p>'), '<!doctype html>'.length); // quirks mode must not come from us
  assert.equal(put('<p>x</p>'), 0);
  // Whatever runs, runs after ours: "<!-->" is a whole comment, and a tag a browser ends sooner is not trusted.
  for (const s of ['<!--><script>1</script><!-- --><!doctype html><head>', '<!-- a --><script>1</script><!-- --><head>',
    '<!doctype html><html a"><script>1</script><p title=">">', '<!---><script>1</script>-->', '<!-- a --!><script>1</script><!-- --><html>']) {
    assert.ok(put(s) <= s.indexOf('<script>'), s);
  }
  const tricky = '<!-- <head> --><!DOCTYPE html>\n<html data-a="b>c">\n<body><header>x</header>';
  assert.equal(put(tricky), tricky.indexOf('\n<body>')); // <header> is not <head>
});

test('encodings: what the file says, else UTF-8, else Windows-1252', () => {
  const latin = (s) => Buffer.from(s, 'latin1');
  assert.equal(decodeHtml(latin('<meta charset="windows-1252"><p>Caf\xe9 \xa350 \x80')), '<meta charset="windows-1252"><p>Café £50 €');
  assert.equal(decodeHtml(latin('<meta http-equiv="Content-Type" content="text/html; charset=iso-8859-2"><p>\xf5')), '<meta http-equiv="Content-Type" content="text/html; charset=iso-8859-2"><p>ő');
  assert.equal(decodeHtml(latin('<p>Caf\xe9')), '<p>Café');
  assert.equal(decodeHtml(Buffer.from('<p>Café ő')), '<p>Café ő');
  assert.equal(decodeHtml(Buffer.from('\uFEFF<p>ő', 'utf16le')), '<p>ő');
  assert.equal(decodeHtml(Buffer.from('<meta charset="no-such">é')), '<meta charset="no-such">é');
});

test('entities as a browser reads them, with and without the semicolon, once', () => {
  assert.equal(htmlPlain('<p>&copy 2024 &copy2024 &amp;copy; &notin; &not; a&nbsp;b AT&T &eacute;'), '© 2024 ©2024 &copy; &notin; ¬ a b AT&T é');
});

test('a quote is found when only its whitespace differs, and an exact hit wins', () => {
  assert.deepEqual(locateQuote('NorthSouth and more', { quote: 'North South' }), { start: 0, end: 10 });
  assert.deepEqual(locateQuote('ab cd abcd', { quote: 'abcd' }), { start: 6, end: 10 });
  assert.equal(locateQuote('cab', { quote: 'a b' }), null); // too short to guess by
  assert.equal(locateQuote('nothing', { quote: 'something else' }), null);
});

// ---- the review ----

test('a review of an HTML document: quotes from the page or its source, rounds, snapshots', () => {
  const doc = join(project(), 'docs/report.html');
  m.init(doc, { type: 'report' });
  const add = (over) => m.addComments(doc, [{ severity: 'MINOR', body: 'b', ...over }])[0].anchor;
  assert.equal(add({ quote: 'Revenue grew 12% café style.' }).quote, 'Revenue grew 12% café style.');
  assert.equal(add({ quote: 'Quarterly <em>report</em>' }).quote, 'Quarterly report'); // copied from the source
  assert.equal(add({ quote: '<p>Revenue grew 12% caf&eacute; style.</p>' }).quote, 'Revenue grew 12% café style.');
  assert.equal(add({ quote: 'North South' }).quote, 'NorthSouth');
  assert.equal(add({ quote: 'Rendered by a script' }).quote, 'Rendered by a script'); // text only a script puts there
  for (const quote of ['not in there at all', '<canvas id="chart"></canvas>', 'color: red', 'Q3 & Q4 report', 'a comment with']) {
    assert.throws(() => add({ quote }), /quote not found/, quote); // markup, styles and the title are not text the page shows
  }
  assert.throws(() => add({ quote: 'Same words.' }), /occurs 2 times/);
  assert.deepEqual(add({ anchor: { kind: 'element', tag: 'canvas', key: '#chart' } }), { kind: 'element', tag: 'canvas', key: '#chart', quote: '' });
  m.publish(doc);
  assert.ok(existsSync(join(stateDir(doc), 'rounds', '1.html')));
  assert.equal(m.readArticle(doc, 1), PAGE);
  m.userComment(doc, { anchor: { kind: 'text', quote: 'Rendered by a script' }, body: 'why?' });
  m.setDecision(doc, 'c4', { type: 'fix' });
  m.submit(doc, {});
  assert.deepEqual(m.pending(doc).needsAction.map((x) => [x.id, x.anchored]), [['c4', true], ['c7', true]]);
});

test('markdown reviews are untouched: their snapshots and their strict quotes', () => {
  const doc = join(project({ 'a.md': '# T\n\nNorth\n\nSouth side\n' }), 'a.md');
  m.init(doc);
  assert.throws(() => m.addComments(doc, [{ severity: 'MINOR', body: 'b', quote: '<b>North</b>' }]), /quote not found/);
  m.publish(doc);
  assert.ok(existsSync(join(stateDir(doc), 'rounds', '1.md')));
});

test('a folder means its index.html when it has no index.md', () => {
  const root = project({ 'site/index.html': PAGE, 'both/index.html': PAGE, 'both/index.md': '# md', 'named/index.html': PAGE, 'named/draft.md': '# d' });
  assert.equal(m.target(join(root, 'site')).file, 'index.html');
  assert.equal(m.target(join(root, 'site')).stateDir, m.target(join(root, 'site/index.html')).stateDir); // one review, either way
  assert.equal(m.target(join(root, 'both')).file, null);
  // --article still says which file a folder's review is about, at the start and from then on
  const named = join(root, 'named');
  m.init(m.locate(named), { article: 'draft.md' });
  assert.match(m.articlePath(m.locate(named)), /draft\.md$/);
  assert.equal(m.target(join(root, 'gone.html')).file, 'gone.html'); // a path that is not there yet
});

test('the CLI takes an HTML document, and says so', () => {
  const doc = join(project(), 'docs/report.html');
  const run = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  assert.equal(run('init', doc, '--type', 'report').status, 0);
  assert.equal(run('publish', doc).status, 0);
  assert.match(run('status', doc).stdout, /report\.html \(report\)/);
  assert.match(run('help').stdout, /HTML/);
  assert.equal(docName('/a/site/index.html'), 'site');
});

// ---- the server ----

test('state: an HTML document comes as a page to frame, not as markup for ReWriter\'s own page', async () => {
  const { server, base, state, doc } = await boot(project(), 'docs/report.html');
  try {
    const { article } = await state();
    assert.equal(article.format, 'html');
    assert.equal(article.title, 'Q3 & Q4 report');
    assert.equal(article.html, undefined);
    assert.match(article.frame, /^\/doc\/[\w-]{20,}\/docs\/report\.html\?/);
    const page = await fetch(base + article.frame);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-type'), /text\/html/);
    const text = await page.text();
    assert.equal(text.replace(BRIDGE, ''), PAGE);
    // sandboxed by the response too, so that it has no access to ReWriter in a tab of its own either
    const csp = page.headers.get('content-security-policy');
    assert.match(csp, /^sandbox /);
    assert.match(csp, /allow-scripts/);
    assert.doesNotMatch(csp, /allow-same-origin|allow-modals|allow-top-navigation/);
    assert.equal((await fetch(`${base}/ui/frame.js`)).status, 200);
    assert.match((await fetch(`${base}/`)).headers.get('content-security-policy'), /frame-src 'self'/);

    // a new text is a new address: that is what reloads the frame
    writeFileSync(doc, PAGE.replace('12%', '13%'));
    const after = (await state()).article.frame;
    assert.notEqual(after, article.frame);
    // an earlier round is its snapshot
    const old = await (await fetch(`${base}/api/round/1`)).json();
    assert.match(await (await fetch(base + old.frame)).text(), /12%/);
    assert.match(await (await fetch(base + after)).text(), /13%/);
  } finally { server.close(); }
});

test('a new round is a new address even when the document is the same: its stylesheet may not be', async () => {
  const { server, state, doc } = await boot(project(), 'docs/report.html');
  try {
    const first = (await state()).article.frame;
    m.submit(doc, {}); m.nextRound(doc); m.publish(doc);
    assert.notEqual((await state()).article.frame, first);
  } finally { server.close(); }
});

test('assets: the project\'s files under the secret address, and nothing else', async () => {
  const root = project({
    'docs/report.html': PAGE, 'docs/data.json': '{}', 'docs/app.js': '1', 'docs/other.html': '<p>x</p>', 'docs/.env.json': '{}',
    'shared/style.css': 'p{}', 'shared/font.woff2': 'f', 'package.json': '{}', '.git/x.json': '{}', 'docs/notes.secret': 's',
  });
  const { server, base, state } = await boot(root, 'docs/report.html');
  try {
    const { frame } = (await state()).article;
    const top = frame.slice(0, frame.indexOf('/docs/'));
    const get = (p) => fetch(base + top + p);
    const cors = (r) => r.headers.get('access-control-allow-origin');
    const data = await get('/docs/data.json');
    assert.deepEqual([data.status, cors(data)], [200, '*']); // the page may fetch() what lies beside it
    assert.match((await get('/docs/app.js')).headers.get('content-type'), /javascript/);
    const css = await get('/shared/style.css'); // "../shared/style.css"
    assert.deepEqual([css.status, cors(css)], [200, null]); // used, but not readable by the page's scripts
    assert.equal(cors(await get('/shared/font.woff2')), '*'); // a font does not load without it
    assert.match((await get('/docs/other.html')).headers.get('content-security-policy'), /^sandbox /);
    for (const p of ['/docs/.env.json', '/.git/x.json', '/docs/notes.secret', '/nope.css', '/..%2f..%2fetc%2fhosts.css', '/%']) {
      assert.ok([400, 403, 404].includes((await get(p)).status), p);
    }
    assert.equal((await fetch(`${base}/doc/wrong-token/docs/report.html`)).status, 404);
    assert.equal((await fetch(`${base}/api/state`)).headers.get('access-control-allow-origin'), null);
    // an HTML file served outside the secret address is no way round the sandbox
    assert.match((await fetch(`${base}/other.html`)).headers.get('content-security-policy'), /sandbox/);
  } finally { server.close(); }
});

test('a link to a hidden file, or out of the project, is no way to it', async () => {
  const root = project({ 'docs/report.html': PAGE, '.env': 'SECRET=1', '.git/config.txt': 'x', 'shared/ok.txt': 'fine' });
  const outside = project({ 'secret.txt': 'x' });
  symlinkSync(join(root, '.env'), join(root, 'docs/a.txt'));
  symlinkSync(join(root, '.git'), join(root, 'docs/git'));
  symlinkSync(join(outside, 'secret.txt'), join(root, 'docs/b.txt'));
  symlinkSync(join(root, 'shared/ok.txt'), join(root, 'docs/c.txt'));
  const { server, base, state } = await boot(root, 'docs/report.html');
  try {
    const { frame } = (await state()).article;
    const get = (p) => fetch(base + frame.slice(0, frame.indexOf('/docs/')) + p);
    for (const p of ['/docs/a.txt', '/docs/git/config.txt', '/docs/b.txt']) assert.equal((await get(p)).status, 404, p);
    const ok = await get('/docs/c.txt');
    assert.deepEqual([ok.status, ok.headers.get('access-control-allow-origin')], [200, null]); // where it really is decides who may read it
  } finally { server.close(); }
});

test('a document in a hidden folder can be reviewed, with the files beside it', async () => {
  const { server, base, state } = await boot(project({ '.superpowers/mock/a.html': PAGE, '.superpowers/mock/a.css': 'p{}', '.superpowers/other.css': 'p{}' }), '.superpowers/mock/a.html');
  try {
    const { frame } = (await state()).article;
    assert.equal((await fetch(base + frame)).status, 200);
    assert.equal((await fetch(base + frame.replace(/a\.html.*/, 'a.css'))).status, 200);
    assert.equal((await fetch(base + frame.replace(/mock\/a\.html.*/, 'other.css'))).status, 404);
  } finally { server.close(); }
});

test('a module from elsewhere in the project can be used as one, which needs leave to read', async () => {
  const { server, base, state } = await boot(project({ 'docs/report.html': PAGE, 'shared/m.js': '1' }), 'docs/report.html');
  const { request } = await import('node:http');
  try {
    const url = new URL(base + (await state()).article.frame.replace(/docs\/report\.html.*/, 'shared/m.js'));
    const cors = (dest) => new Promise((r) => { request(url, { headers: { 'sec-fetch-dest': dest } }, (res) => { res.resume(); r(res.headers['access-control-allow-origin']); }).end(); });
    assert.equal(await cors('script'), '*');
    assert.equal(await cors('empty'), undefined); // fetch()
  } finally { server.close(); }
});

test('a drawing beside the document is sandboxed as a page is: it can hold scripts', async () => {
  const { server, base } = await boot(project({ 'docs/report.html': PAGE, 'docs/pic.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>' }), 'docs/report.html');
  try {
    const res = await fetch(`${base}/pic.svg`);
    assert.equal(res.headers.get('content-type'), 'image/svg+xml');
    assert.match(res.headers.get('content-security-policy'), /^sandbox /);
  } finally { server.close(); }
});

test('a page in another encoding is read, kept and served as what it says', async () => {
  const root = project({});
  const doc = join(root, 'old.html');
  writeFileSync(doc, Buffer.from('<!doctype html><meta charset="windows-1252"><p>Caf\xe9 \xa350</p>', 'latin1'));
  const { server, base, state } = await boot(root, 'old.html');
  try {
    assert.equal((await state()).article.plain, 'Café £50');
    const old = await (await fetch(`${base}/api/round/1`)).json();
    for (const f of [(await state()).article.frame, old.frame]) assert.match(await (await fetch(base + f)).text(), /Café £50/);
  } finally { server.close(); }
});

test('the sandboxed page cannot act on the review', async () => {
  const { server, base } = await boot(project(), 'docs/report.html');
  try {
    const res = await fetch(`${base}/api/submit`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'null' }, body: '{}' });
    assert.equal(res.status, 403);
  } finally { server.close(); }
});

test('markdown documents keep coming as markup', async () => {
  const { server, state } = await boot(project({ 'a.md': '# T\n\ntext\n' }), 'a.md');
  try {
    const { article } = await state();
    assert.match(article.html, /<h1/);
    assert.equal(article.frame, undefined);
  } finally { server.close(); }
});
