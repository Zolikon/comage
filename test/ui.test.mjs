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
