// What the header of an open round says and offers (lib/flow.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pendingCounts, approveBlock, flowOf, needsDecision, ignoredForNow, HINT_FILTERS, closeQuestion } from '../lib/flow.mjs';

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
  assert.deepEqual(f.send, { label: 'Send 2 to Claude', disabled: false, title: 'Hand your comments and decisions to Claude to fix' });
  assert.deepEqual(f.approve, { disabled: true, title: '2 item(s) are waiting for Claude. Send them first, or delete them / undo the decisions.' });
  assert.equal(approveBlock(review), f.approve.title);
  assert.equal(text(f), 'Now: 2 item(s) waiting for Claude. Next: send them. Claude fixes and opens the next round. 1 reviewer comment(s) still need your decision.');
  assert.deepEqual(f.hint.filter((p) => p.filter).map((p) => p.filter), ['needs']);
  assert.equal(f.hint.find((p) => p.filter).text, '1 reviewer comment(s) still need your decision.'); // the link has no stray space
  assert.equal(flowOf(open(mine())).hint.length, 1); // nothing undecided: no link
  assert.equal(text(flowOf(open(mine()))), 'Now: 1 item(s) waiting for Claude. Next: send them. Claude fixes and opens the next round.');
});

test('only undecided reviewer comments: deciding is next, no button is highlighted', () => {
  const review = open(theirs(), theirs(), theirs({ decision: { type: 'ignore' } }));
  const f = flowOf(review);
  assert.equal(f.primary, null);
  assert.deepEqual(f.send, { label: 'Send to Claude', disabled: true, title: 'Nothing to send yet' });
  assert.deepEqual(f.approve, { disabled: false, title: 'Final as it is now: nothing more is changed and no comment is acted on' });
  assert.equal(approveBlock(review), '');
  assert.equal(text(f), 'Now: 2 reviewer comment(s) need your decision. Next: approve or decline each, then send to Claude.');
  assert.equal(f.hint.find((p) => p.filter).text, '2 reviewer comment(s) need your decision.');
});

// "Ignore for now" means: not this round. The header must not ask for a decision the author already put off.
test('reviewer comments set aside for now ask for nothing: approval is next, and the line says they are there', () => {
  const f = flowOf(open(theirs({ decision: { type: 'ignore' } }), theirs({ decision: { type: 'ignore' } })));
  assert.equal(f.primary, 'approve');
  assert.equal(f.send.disabled, true);
  assert.equal(text(f), 'Now: nothing is waiting for Claude. Next: approve the document as it is now, or comment on the text to ask for changes. 2 reviewer comment(s) set aside for now.');
  assert.deepEqual(f.hint.find((p) => p.filter), { text: '2 reviewer comment(s) set aside for now.', filter: 'ignored' });
  assert.equal([f.undecided, f.ignored].join(), '0,2');
});

test('a link in the line shows exactly the comments the line counts', () => {
  const lists = [
    [theirs(), theirs({ decision: { type: 'ignore' } }), mine()],
    [theirs(), theirs(), theirs({ decision: { type: 'ignore' } }), theirs({ status: 'resolved' }), theirs({ status: 'addressed' })],
    [theirs({ decision: { type: 'ignore' } }), mine(answered), theirs({ decision: { type: 'ignore' }, status: 'resolved' })],
  ];
  let links = 0;
  for (const comments of lists) {
    for (const part of flowOf(open(...comments)).hint.filter((p) => p.filter)) {
      links++;
      assert.equal(comments.filter(HINT_FILTERS[part.filter]).length, Number(/^\d+/.exec(part.text)[0]), part.text);
    }
  }
  assert.equal(links, 3);
  assert.equal(needsDecision(mine()), false);
  assert.equal(ignoredForNow(theirs({ decision: { type: 'ignore' }, status: 'resolved' })), false);
});

test('nothing pending: approval is next', () => {
  const f = flowOf(open(mine(answered), theirs({ status: 'resolved' })));
  assert.equal(f.primary, 'approve');
  assert.deepEqual(f.send, { label: 'Send to Claude', disabled: true, title: 'Nothing to send yet: comment on the text to ask for changes' });
  assert.equal(f.approve.disabled, false);
  assert.equal(text(f), 'Now: nothing is waiting for Claude. Next: approve the document as it is now, or comment on the text to ask for changes.');
});

test('a review with no comments list is one with nothing pending', () => {
  assert.equal(flowOf({ rounds: [{ n: 1, status: 'open' }] }).primary, 'approve');
  assert.equal(approveBlock({ rounds: [{ n: 1, status: 'open' }] }), '');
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
