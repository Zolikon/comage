// Rules for the browser UI that can be checked without a browser (see CLAUDE.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const UI = join(dirname(fileURLToPath(import.meta.url)), '..', 'ui');

test('the UI never opens a native browser dialog', () => {
  const files = readdirSync(UI).filter((f) => /\.(js|mjs|html)$/.test(f));
  assert.ok(files.includes('app.js'));
  for (const f of files) {
    const lines = readFileSync(join(UI, f), 'utf8').split('\n');
    lines.forEach((line, i) => {
      const call = /(?<![\w$.])(?:window\.)?(alert|confirm|prompt)\s*\(/.exec(line);
      assert.equal(call, null, `${f}:${i + 1} calls ${call?.[1]}(): use toast() or ask() instead`);
    });
  }
});

test('the page has the element in-page questions are shown in', () => {
  assert.match(readFileSync(join(UI, 'index.html'), 'utf8'), /<div id="ask" hidden><\/div>/);
  assert.match(readFileSync(join(UI, 'app.js'), 'utf8'), /function ask\(/);
});

// While a round is with Claude the document and its comments make way for the stage (lib/stage.mjs).
test('the page has the stage, outside the document area it replaces', () => {
  const html = readFileSync(join(UI, 'index.html'), 'utf8');
  assert.match(html, /<section id="stage" hidden><\/section>\s*<main>/);
  const app = readFileSync(join(UI, 'app.js'), 'utf8');
  assert.match(app, /from '\/lib\/stage\.mjs'/);
  assert.match(app, /mainEl\.hidden = Boolean\(st\)/); // document and comments go when the stage comes
});

test('the stage is built without anything from outside, and stands still for those who ask for no motion', () => {
  const css = readFileSync(join(UI, 'styles.css'), 'utf8');
  const reduced = /@media \(prefers-reduced-motion: reduce\) \{[^}]*#stage \*[^}]*animation: none !important/.exec(css);
  assert.ok(reduced, 'styles.css switches the stage animations off under prefers-reduced-motion');
  // every animation the stage uses has its keyframes in the stylesheet
  const used = new Set([...css.matchAll(/animation: (st-[a-z]+)/g)].map((x) => x[1]));
  assert.ok(used.size > 5);
  for (const name of used) assert.match(css, new RegExp(`@keyframes ${name} \\{`), `@keyframes ${name}`);
  for (const f of ['index.html', 'app.js', 'styles.css']) {
    const text = readFileSync(join(UI, f), 'utf8');
    assert.doesNotMatch(text, /(?:src|href)=["']https?:|url\(\s*["']?https?:|@import|from ['"]https?:/, `${f} loads nothing from the network`);
  }
});

// While the author has the round, the header says what comes next (lib/flow.mjs).
test('the header is drawn from lib/flow.mjs, under its new names', () => {
  const html = readFileSync(join(UI, 'index.html'), 'utf8');
  const app = readFileSync(join(UI, 'app.js'), 'utf8');
  assert.match(app, /from '\/lib\/flow\.mjs'/);
  assert.match(html, /<div id="banner" hidden><\/div>\s*<div id="flow" hidden><\/div>/);
  assert.match(html, /<button id="submit-btn"[^>]*>Send to Claude<\/button>/);
  assert.match(html, /<button id="approve-btn"[^>]*>Approve document<\/button>/);
  assert.doesNotMatch(html, /id="(submit|approve)-btn" class=/); // the highlight is set by the flow, not fixed
  for (const text of [html, app]) assert.doesNotMatch(text, /Submit round/);
  assert.doesNotMatch(app, /function pendingCounts/); // one place counts: lib/flow.mjs
});

test('an own comment can be edited from its card', () => {
  const app = readFileSync(join(UI, 'app.js'), 'utf8');
  assert.match(app, /api\('PUT', `\/api\/comments\/\$\{f\.id\}`/);
  assert.match(readFileSync(join(UI, 'index.html'), 'utf8'), /<kbd>e<\/kbd>/);
});

test('the large editor is an in-page overlay the other click handlers leave alone', () => {
  const html = readFileSync(join(UI, 'index.html'), 'utf8');
  const app = readFileSync(join(UI, 'app.js'), 'utf8');
  assert.match(html, /<div id="editor" hidden><\/div>/);
  assert.match(app, /function openBig\(/);
  // Clicks and selections inside it must not close the popover behind it or drop the form.
  assert.match(app, /closest\('#sel-btn, #popover, #sidebar, header, #editor'\)/);
  assert.match(app, /closest\('#popover, \.bubble, #doc \[data-ids\], #sel-btn, \.rw-plus, #editor, #ask'\)/); // nor a question asked over it
});

test('approving the document says what it means, and many comments can be approved at once', () => {
  const html = readFileSync(join(UI, 'index.html'), 'utf8');
  const app = readFileSync(join(UI, 'app.js'), 'utf8');
  assert.match(html, /<button id="approve-all"[^>]*hidden/);
  assert.match(app, /api\('POST', '\/api\/comments\/approve'/);
  // The approval dialog spells out the three things an approval means.
  assert.match(app, /exactly as you see it now/);
  assert.match(app, /Claude makes no further changes/);
  assert.match(app, /No comment is acted on/);
});

// Typed words are never thrown away without the author having said so.
test('nothing clears a comment form behind the author\'s back', () => {
  const app = readFileSync(join(UI, 'app.js'), 'utf8');
  assert.doesNotMatch(app, /^\s*closePopover\(\); ui\.form = null;/m); // dialogs and the round list go through holdForm / closeForm
  for (const opener of ['openSubmitDialog', 'openApproveDialog', 'openReviewDialog', 'openForm', 'newComment']) {
    const body = app.slice(app.indexOf(`function ${opener}(`)).split('\n}\n')[0];
    assert.match(body, /holdForm\(\)/, `${opener} asks holdForm first`);
  }
  assert.doesNotMatch(app, /onclick: closeForm \}, 'Cancel'\)/); // Cancel asks when there are unsent words
});

// "Close ReWriter": the off switch. Not one of the ways a round ends, and never a way to lose typed words.
test('the header can close ReWriter, with a question in the page and without losing typed text', () => {
  const html = readFileSync(join(UI, 'index.html'), 'utf8');
  const app = readFileSync(join(UI, 'app.js'), 'utf8');
  assert.match(html, /<button id="close-btn" class="ghost" title="Stop ReWriter and close this tab\. Nothing is sent to Claude\.">Close ReWriter<\/button>/);
  assert.ok(html.indexOf('id="close-btn"') < html.indexOf('id="review-btn"'), 'apart from the three that end a round');
  assert.match(html, /<b>Close ReWriter<\/b>/); // the help says what it does
  assert.match(app, /closeQuestion\(/);
  assert.match(app, /'\/api\/close'/);
  assert.match(app, /ok: 'Close ReWriter', cancel: 'Keep reviewing'/);
  const body = app.slice(app.indexOf('async function closeRewriter(')).split('\n}\n')[0];
  assert.match(body, /holdForm\(\)/, 'closeRewriter asks holdForm first');
  // The link a Claude Code session shows: the page asks at once, and not again after a reload.
  assert.match(app, /location\.hash !== '#close'/);
  assert.match(app, /history\.replaceState/);
  // A tab that holds unsent words neither closes itself nor drops them when ReWriter is closed elsewhere.
  assert.match(app, /uiClosedAt[^\n]*!formDirty\(\)[^\n]*closeTab\(\)/);
  assert.match(app, /!\(uiClosed\(\) && formDirty\(\)\)/);
});

// ---- answering a reviewer comment ----

const fnBody = (app, name) => app.slice(app.indexOf(`function ${name}(`)).split('\n}\n')[0];

test('a reviewer comment is answered with what fits it: approve a suggested fix, or "Fix as you see fit"', () => {
  const html = readFileSync(join(UI, 'index.html'), 'utf8');
  const app = readFileSync(join(UI, 'app.js'), 'utf8');
  assert.match(app, /reactionsFor\(c\)/); // lib/flow.mjs says which buttons a card gets
  assert.match(app, /'Fix as you see fit'/);
  // "Approve + comment" made way for a comment in the author's own words.
  for (const text of [html, app]) assert.doesNotMatch(text, /Approve \+ comment|approve with comment|Approve with a note/i);
  assert.doesNotMatch(app, /kind === 'approve'|openForm\([^)]*'approve'\)/);
  assert.match(app, /openForm\(c\.id, 'comment'\)/);
  assert.match(app, /type: 'comment', note: text/);
  assert.match(html, /<kbd>f<\/kbd><\/td><td>Fix as you see fit/);
  assert.match(html, /<kbd>m<\/kbd><\/td><td>Comment/);
  assert.doesNotMatch(html, /<kbd>A<\/kbd>/);
});

test('a decline is just a decline: the card does not say what Claude makes of it', () => {
  assert.doesNotMatch(readFileSync(join(UI, 'app.js'), 'utf8'), /accepts or challenges/);
});

test('a card the author has answered leaves the popover, which closes with its last card', () => {
  const app = readFileSync(join(UI, 'app.js'), 'utf8');
  assert.match(app, /function leavePopover\(id\)/);
  assert.match(fnBody(app, 'leavePopover'), /closePopover\(\)/);
  for (const fn of ['decide', 'sendForm', 'resolve']) assert.match(fnBody(app, fn), /leavePopover\(/, `${fn} lets go of the popover`);
});

test('the list starts on what needs the author\'s attention, and the page knows every filter it offers', async () => {
  const html = readFileSync(join(UI, 'index.html'), 'utf8');
  const app = readFileSync(join(UI, 'app.js'), 'utf8');
  assert.match(app, /status: DEFAULT_STATUS,/);
  const select = /<select id="status-filter"[^>]*>([\s\S]*?)<\/select>/.exec(html)[1];
  const values = [...select.matchAll(/<option value="([a-z]+)">/g)].map((x) => x[1]);
  const { DEFAULT_STATUS, HINT_FILTERS } = await import('../lib/flow.mjs');
  assert.equal(values[0], DEFAULT_STATUS); // what the page shows before the first render
  assert.deepEqual(values, ['attention', 'needs', 'waiting', 'active', 'open', 'addressed', 'ignored', 'resolved', 'all']);
  for (const f of Object.keys(HINT_FILTERS)) assert.ok(values.includes(f), `a link in the header line can set "${f}"`);
  assert.match(app, /matchesStatus\(c, ui\.status\)/);
});

test('the severity pills count what the other filters show', () => {
  const app = readFileSync(join(UI, 'app.js'), 'utf8');
  const chips = fnBody(app, 'renderChips');
  assert.match(chips, /comments\.filter\(inFilter\)/);
  assert.doesNotMatch(chips, /status !== 'resolved'/); // not a fixed count of everything unresolved
  // The pills are the severity filter: a pill's own count is not narrowed by the pills.
  assert.doesNotMatch(fnBody(app, 'inFilter'), /ui\.sev/);
  assert.match(app, /const passes = \(c\) => inFilter\(c\) && /);
});

// A comment Claude has addressed says so at a glance: a check mark on its status pill and on its bubble.
test('an addressed comment carries a check mark on its pill and its bubble', () => {
  const app = readFileSync(join(UI, 'app.js'), 'utf8');
  assert.match(app, /class: `pill st-\$\{c\.status\}` \}, c\.status === 'addressed' \? '✅ addressed' : c\.status/);
  assert.match(app, /c\.status === 'addressed' \? `✅ \$\{whoLabel\(c\)\}` : whoLabel\(c\)/);
  assert.match(readFileSync(join(UI, 'styles.css'), 'utf8'), /\.pill\.st-addressed \{ color: var\(--ok\)/);
});

// A first review starts with no comment: the comment list is hidden until the author makes one.
test('the comment list is hidden while there is no comment, and comes up on the first one', () => {
  const html = readFileSync(join(UI, 'index.html'), 'utf8');
  const app = readFileSync(join(UI, 'app.js'), 'utf8');
  const css = readFileSync(join(UI, 'styles.css'), 'utf8');
  assert.match(app, /classList\.toggle\('no-comments', bare\)/);
  assert.match(css, /\.no-comments aside#sidebar \{ display: none; \}/);
  assert.match(css, /\.no-comments main \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  // "General comment" lives in the hidden list: the header has it meanwhile.
  assert.match(html, /<header id="top">[\s\S]*<button id="new-general-top"[^>]*hidden>[\s\S]*<\/header>/);
  assert.match(app, /\$\('#new-general-top'\)\.hidden = !bare \|\| readOnly\(\)/);
  assert.match(app, /\['#new-general', '#new-general-top'\]/);
  // The author's comment is not under the filter the list starts on: the list moves to where it is,
  assert.match(app, /if \(listEmpty && !passes\(c\)\) \{ ui\.status = 'waiting'; ui\.sev\.clear\(\); ui\.reviewer = ''; \}/);
  // and back when the next round brings Claude's answers.
  assert.match(app, /latest\(\)\.n !== roundBefore && ui\.status === 'waiting'\) ui\.status = DEFAULT_STATUS/);
});

// Nothing waits for Claude (a fresh document, say), yet the author sees a problem with the whole of it: send
// asks for a general comment, saves it as a whole-document comment, and then sends the round.
test('the send dialog asks for a general comment when nothing waits', () => {
  const app = readFileSync(join(UI, 'app.js'), 'utf8');
  assert.match(app, /There are no comments on the text yet\./);
  assert.match(app, /' Write a general comment about the whole document to send this round\.'/);
  assert.match(app, /api\('POST', '\/api\/comments', \{ anchor: \{ kind: 'article' \}/);
  assert.match(app, /ui\.flow\?\.send\.general/);
});

test('the general-comment send: honest copy, one comment per send, and help that says so', () => {
  const app = readFileSync(join(UI, 'app.js'), 'utf8');
  const html = readFileSync(join(UI, 'index.html'), 'utf8');
  // the "no comments" line only when there are none; otherwise it says nothing waits
  assert.match(app, /Nothing is waiting for Claude yet\./);
  // typing while the send is on its way must not turn the button back on
  assert.match(app, /send\.disabled = sending \|\| !body\.value\.trim\(\)/);
  assert.doesNotMatch(html, /off while there is nothing to send/);
  assert.match(html, /asks for a general comment/);
});

// ---- a page of HTML under review (ui/htmlview.js here, ui/frame.js in the page) ----

const sandboxWords = (s) => s.split(/\s+/).filter((w) => w.startsWith('allow-')).sort();

test('a page of HTML is framed as a stranger: the frame and the response give it the same, and never ReWriter\'s origin', () => {
  const view = readFileSync(join(UI, 'htmlview.js'), 'utf8');
  const server = readFileSync(join(UI, '..', 'lib', 'server.mjs'), 'utf8');
  const here = sandboxWords(/const SANDBOX = '([^']+)'/.exec(view)[1]);
  assert.deepEqual(here, sandboxWords(/const SANDBOX = '([^']+)'/.exec(server)[1]));
  assert.ok(here.includes('allow-scripts'));
  for (const no of ['allow-same-origin', 'allow-top-navigation', 'allow-modals']) assert.ok(!here.includes(no), no);
  assert.match(readFileSync(join(UI, 'index.html'), 'utf8'), /<div id="frame"><\/div>/);
});

test('the script in the page leaves its document alone, and takes no orders from it', () => {
  const frame = readFileSync(join(UI, 'frame.js'), 'utf8');
  assert.match(frame, /CSS\?\.highlights/); // marks are painted, not wrapped around the text
  assert.doesNotMatch(frame, /\.(append|appendChild|prepend|insertBefore|insertAdjacent\w+|replaceWith|innerHTML|className|classList)\b/);
  assert.deepEqual([...new Set([...frame.matchAll(/setAttribute\('([^']+)'/g)].map((x) => x[1]))], ['data-rw-mark']);
  // The line to ReWriter is a port of our own, and what a script of the page made up is not passed on.
  assert.match(frame, /new MessageChannel\(\)/);
  assert.match(frame, /e\.isTrusted/);
  // What is built in can be replaced by the page, and an event leads to the port it came by.
  assert.match(frame, /port\.onmessage = \(e\) => \{\s*const data = dataOf\(e\);\s*later\(\(\) => obey\(data\), 0\);\s*\};/);
  assert.match(frame, /const key = keyOfEvent\(e\)/);
  assert.doesNotMatch(frame, /e\.key\b/);
  for (const type of ['mousedown', 'mouseup', 'click', 'mouseover', 'keydown']) assert.match(frame, new RegExp(`addEventListener\\('${type}', passed\\(`), type);
});

test('the page and the CLI leave out the same elements when they read a page\'s text', () => {
  const frame = readFileSync(join(UI, 'frame.js'), 'utf8');
  const lib = readFileSync(join(UI, '..', 'lib', 'html.mjs'), 'utf8');
  const inPage = /const NOT_TEXT = '([^']+)'/.exec(frame)[1].split(', ').sort();
  assert.deepEqual(inPage, /<\((script\|[a-z|]+)\)/.exec(lib)[1].split('|').sort());
});

test('a page of HTML gets every way of commenting a markdown document has', () => {
  const app = readFileSync(join(UI, 'app.js'), 'utf8');
  for (const said of ['text', 'layout', 'hover', 'leave', 'selection', 'click', 'down', 'key', 'hidden', 'gone']) assert.match(app, new RegExp(`^  ${said}[(:]`, 'm'), said);
  assert.match(fnBody(app, 'selectionAnchor'), /isHtml\(\)/);
  assert.match(fnBody(app, 'renderBubbles'), /isHtml\(\)/);
  // ReWriter's keys pressed in the page go through the one place that handles keys.
  assert.match(app, /dispatchEvent\(new KeyboardEvent\('keydown'/);
});
