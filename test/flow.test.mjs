// What the header of an open round says and offers (lib/flow.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pendingCounts, approveBlock, flowOf, needsDecision, ignoredForNow, HINT_FILTERS, closeQuestion,
  waitsForClaude, needsAttention, matchesStatus, DEFAULT_STATUS, reactionsFor,
} from '../lib/flow.mjs';

const mine = (extra = {}) => ({ author: 'user', status: 'open', decision: null, thread: [], ...extra });
const theirs = (extra = {}) => ({ author: 'ai', status: 'open', decision: null, thread: [], ...extra });
const answered = { thread: [{ author: 'ai', kind: 'fixed' }] };
const open = (...comments) => ({ rounds: [{ n: 1, status: 'open' }], comments });
const text = (f) => f.hint.map((p) => p.text).join('');

test('what waits for Claude, and what waits for the author', () => {
  assert.deepEqual(pendingCounts([]), { toFix: 0, undecided: 0, ignored: 0 });
  assert.deepEqual(pendingCounts([mine(), mine(answered), mine({ status: 'resolved' })]), { toFix: 1, undecided: 0, ignored: 0 });
  assert.deepEqual(pendingCounts([
    theirs(), theirs({ decision: { type: 'ignore' } }),
    theirs({ decision: { type: 'approve' } }), theirs({ decision: { type: 'decline' } }),
    theirs({ decision: { type: 'approve' }, status: 'resolved' }), theirs({ status: 'addressed' }),
  ]), { toFix: 2, undecided: 1, ignored: 1 }); // set aside is not waiting for a decision this round
});

test('no flow unless the author has the round', () => {
  for (const status of ['preparing', 'submitted', 'approved']) assert.equal(flowOf({ rounds: [{ n: 1, status }], comments: [mine()] }), null);
  assert.equal(flowOf(null), null);
  assert.equal(flowOf({ rounds: [], comments: [] }), null);
});

test('items waiting for Claude: send is next, approval is blocked', () => {
  const review = open(mine(), theirs({ decision: { type: 'approve' } }), theirs());
  const f = flowOf(review);
  assert.equal(f.primary, 'send');
  assert.deepEqual(f.send, { label: 'Send 2 to Claude', disabled: false, general: false, title: 'Hand your comments and decisions to Claude to fix' });
  assert.deepEqual(f.approve, { disabled: true, title: '2 item(s) are waiting for Claude. Send them first, or delete them / undo the decisions.' });
  assert.equal(approveBlock(review), f.approve.title);
  assert.equal(text(f), 'Now: 2 item(s) waiting for Claude. Next: send them. Claude fixes and opens the next round. 1 reviewer comment(s) still need your decision.');
  assert.deepEqual(f.hint.filter((p) => p.filter).map((p) => p.filter), ['waiting', 'needs']);
  assert.equal(f.hint.find((p) => p.filter === 'waiting').text, '2 item(s) waiting for Claude.'); // the links have no stray space
  assert.equal(f.hint.find((p) => p.filter === 'needs').text, '1 reviewer comment(s) still need your decision.');
  assert.deepEqual(flowOf(open(mine())).hint.filter((p) => p.filter).map((p) => p.filter), ['waiting']); // nothing undecided: no link for it
  assert.equal(text(flowOf(open(mine()))), 'Now: 1 item(s) waiting for Claude. Next: send them. Claude fixes and opens the next round.');
});

test('only undecided reviewer comments: deciding is next, no button is highlighted', () => {
  const review = open(theirs(), theirs(), theirs({ decision: { type: 'ignore' } }));
  const f = flowOf(review);
  assert.equal(f.primary, null);
  assert.deepEqual(f.send, { label: 'Send to Claude', disabled: false, general: true, title: 'Send a general comment about the whole document to Claude' });
  assert.deepEqual(f.approve, { disabled: false, title: 'Final as it is now: nothing more is changed and no comment is acted on' });
  assert.equal(approveBlock(review), '');
  assert.equal(text(f), 'Now: 2 reviewer comment(s) need your decision. Next: decide on each, then send to Claude.');
  assert.equal(f.hint.find((p) => p.filter).text, '2 reviewer comment(s) need your decision.');
});

// "Ignore for now" means: not this round. The header must not ask for a decision the author already put off.
test('reviewer comments set aside for now ask for nothing: approval is next, and the line says they are there', () => {
  const f = flowOf(open(theirs({ decision: { type: 'ignore' } }), theirs({ decision: { type: 'ignore' } })));
  assert.equal(f.primary, 'approve');
  assert.deepEqual(f.send, { label: 'Send to Claude', disabled: false, general: true, title: 'Send a general comment about the whole document to Claude' });
  assert.equal(text(f), 'Now: nothing is waiting for Claude. Next: approve the document as it is now, comment on the text, or send a general comment to ask for changes. 2 reviewer comment(s) set aside for now.');
  assert.deepEqual(f.hint.find((p) => p.filter), { text: '2 reviewer comment(s) set aside for now.', filter: 'ignored' });
  assert.equal([f.undecided, f.ignored].join(), '0,2');
});

test('a link in the line shows exactly the comments the line counts', () => {
  const lists = [
    [theirs(), theirs({ decision: { type: 'ignore' } }), mine()],
    [theirs(), theirs(), theirs({ decision: { type: 'ignore' } }), theirs({ status: 'resolved' }), theirs({ status: 'addressed' })],
    [theirs({ decision: { type: 'ignore' } }), mine(answered), theirs({ decision: { type: 'ignore' }, status: 'resolved' })],
    [theirs({ decision: { type: 'fix' } }), theirs({ decision: { type: 'comment', note: 'hm' } }), mine(), mine(answered), theirs()],
  ];
  let links = 0;
  for (const comments of lists) {
    for (const part of flowOf(open(...comments)).hint.filter((p) => p.filter)) {
      links++;
      assert.equal(comments.filter(HINT_FILTERS[part.filter]).length, Number(/^\d+/.exec(part.text)[0]), part.text);
    }
  }
  assert.equal(links, 6);
  assert.equal(needsDecision(mine()), false);
  assert.equal(ignoredForNow(theirs({ decision: { type: 'ignore' }, status: 'resolved' })), false);
});

test('nothing pending: approval is next', () => {
  const f = flowOf(open(mine(answered), theirs({ status: 'resolved' })));
  assert.equal(f.primary, 'approve');
  assert.deepEqual(f.send, { label: 'Send to Claude', disabled: false, general: true, title: 'Send a general comment about the whole document to Claude' });
  assert.equal(f.approve.disabled, false);
  assert.equal(text(f), 'Now: nothing is waiting for Claude. Next: approve the document as it is now, comment on the text, or send a general comment to ask for changes.');
});

test('a review with no comments list is one with nothing pending', () => {
  assert.equal(flowOf({ rounds: [{ n: 1, status: 'open' }] }).primary, 'approve');
  assert.equal(flowOf({ rounds: [{ n: 1, status: 'open' }] }).send.general, true); // a fresh document can be sent with a general comment
  assert.equal(approveBlock({ rounds: [{ n: 1, status: 'open' }] }), '');
});

// ---- the reactions to a reviewer comment, and whose move a comment is ----

test('"Fix as you see fit" and a comment in the author\'s own words wait for Claude like an approval', () => {
  assert.deepEqual(pendingCounts([
    theirs({ decision: { type: 'fix' } }), theirs({ decision: { type: 'comment', note: 'use the shorter word' } }), theirs(),
  ]), { toFix: 2, undecided: 1, ignored: 0 });
  assert.equal(flowOf(open(theirs({ decision: { type: 'fix' } }))).primary, 'send');
});

test('a suggested fix can be approved; a comment without one is handed to Claude to fix as it sees fit', () => {
  assert.deepEqual(reactionsFor(theirs({ suggestion: 'The cat bolted.' })), ['approve', 'comment', 'decline', 'ignore']);
  assert.deepEqual(reactionsFor(theirs({ suggestion: null })), ['fix', 'comment', 'decline', 'ignore']);
  assert.deepEqual(reactionsFor(theirs()), ['fix', 'comment', 'decline', 'ignore']);
  // Nothing to react to: an own comment, one already decided on, one that is not open.
  assert.deepEqual(reactionsFor(mine()), []);
  assert.deepEqual(reactionsFor(theirs({ suggestion: 'x', decision: { type: 'decline' } })), []);
  assert.deepEqual(reactionsFor(theirs({ suggestion: 'x', status: 'addressed' })), []);
});

test('every comment that is not resolved is either the author\'s move, Claude\'s, or set aside', () => {
  const yours = [theirs(), theirs({ status: 'addressed' }), mine({ status: 'addressed', ...answered }), mine(answered)];
  const claudes = [
    mine(), theirs({ decision: { type: 'approve' } }), theirs({ decision: { type: 'decline' } }),
    theirs({ decision: { type: 'fix' } }), theirs({ decision: { type: 'comment', note: 'x' } }),
  ];
  const neither = [theirs({ decision: { type: 'ignore' } }), theirs({ status: 'resolved' }), mine({ status: 'resolved' }),
    theirs({ status: 'resolved', decision: { type: 'approve' } })];
  for (const c of yours) assert.deepEqual([needsAttention(c), waitsForClaude(c)], [true, false], JSON.stringify(c));
  for (const c of claudes) assert.deepEqual([needsAttention(c), waitsForClaude(c)], [false, true], JSON.stringify(c));
  for (const c of neither) assert.deepEqual([needsAttention(c), waitsForClaude(c)], [false, false], JSON.stringify(c));
  // What waits for Claude is what "Send to Claude" counts.
  const all = [...yours, ...claudes, ...neither];
  assert.equal(all.filter(waitsForClaude).length, pendingCounts(all).toFix);
});

test('the comment list starts on what needs the author\'s attention, and every status filter is known', () => {
  assert.equal(DEFAULT_STATUS, 'attention');
  const undecided = theirs();
  const sent = theirs({ decision: { type: 'approve' } });
  const aside = theirs({ decision: { type: 'ignore' } });
  const done = theirs({ status: 'resolved' });
  const fixed = theirs({ status: 'addressed' });
  const all = [undecided, sent, aside, done, fixed];
  const shown = (status) => all.filter((c) => matchesStatus(c, status));
  assert.deepEqual(shown('attention'), [undecided, fixed]);
  assert.deepEqual(shown('needs'), [undecided]);
  assert.deepEqual(shown('waiting'), [sent]);
  assert.deepEqual(shown('active'), [undecided, sent, fixed]);
  assert.deepEqual(shown('ignored'), [aside]);
  assert.deepEqual(shown('open'), [undecided, sent, aside]);
  assert.deepEqual(shown('addressed'), [fixed]);
  assert.deepEqual(shown('resolved'), [done]);
  assert.deepEqual(shown('all'), all);
});

// ---- "Close ReWriter": what the author is asked before the UI shuts ----

const CLOSE = 'Close ReWriter? Nothing is sent to Claude. Your comments and decisions are kept, and the review can be opened again later.';

test('closeQuestion says what stays unsent and what Claude still does', () => {
  assert.equal(closeQuestion(open()), CLOSE);
  assert.equal(closeQuestion(open(theirs())), CLOSE, 'a reviewer comment nobody decided on is not waiting for Claude');
  assert.equal(closeQuestion(open(mine(), mine())), `${CLOSE} 2 item(s) waiting for Claude stay unsent.`);
  for (const status of ['submitted', 'preparing']) {
    assert.equal(closeQuestion({ rounds: [{ n: 2, status: 'open' }, { n: 3, status }], comments: [mine()] }),
      `${CLOSE} Claude is still working on round 3 and finishes it. ReWriter stays shut until you ask Claude to open it.`);
  }
});
