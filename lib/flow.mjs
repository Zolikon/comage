// While the author has the round, the header says where the round stands and what comes next: which of
// its buttons is the next step, which one makes no sense right now and why, and the same in a line of
// words. This module decides all of that; the page (ui/app.js) draws it, and the server uses the same
// count to refuse an approval the page would not offer. Pure, so that it runs in the browser and under
// test alike.

const SEND_TITLE = 'Hand your comments and decisions to Claude to fix';
const APPROVE_TITLE = 'Final as it is now: nothing more is changed and no comment is acted on';
// Nothing waits for Claude, yet the author may still want changes they cannot pin to a passage ("the whole
// tone is off"): send stays on, and its dialog asks for a general comment, which is then what is sent.
const GENERAL_SEND = { label: 'Send to Claude', disabled: false, general: true, title: 'Send a general comment about the whole document to Claude' };

const answered = (c) => (c.thread || []).some((t) => t.author === 'ai');

// A reviewer comment the author still has to decide on, and one they set aside for this round with "Ignore
// for now": that one stays open and asks for nothing until the next round.
export const needsDecision = (c) => c.author === 'ai' && c.status === 'open' && !c.decision;
export const ignoredForNow = (c) => c.status === 'open' && c.decision?.type === 'ignore';

// Whose move a comment is. It waits for Claude once the author has said what is to happen with it: a
// decision on a reviewer comment (approve, fix as you see fit, their own words, decline), or a comment of
// their own that Claude has not answered. Everything else that is neither resolved nor set aside is the
// author's to look at: reviewer comments without a decision, and what Claude has answered.
const decided = (c) => Boolean(c.decision) && c.decision.type !== 'ignore';
export const waitsForClaude = (c) => c.status !== 'resolved' && (decided(c) || (c.author === 'user' && !answered(c)));
export const needsAttention = (c) => c.status !== 'resolved' && !ignoredForNow(c) && !waitsForClaude(c);

// The status filter of the comment list: what each of its values shows, and the one the list starts on.
// Any other value is a comment status (open, addressed, resolved).
export const DEFAULT_STATUS = 'attention';
export function matchesStatus(c, status) {
  switch (status) {
    case 'attention': return needsAttention(c);
    case 'needs': return needsDecision(c);
    case 'waiting': return waitsForClaude(c);
    case 'active': return c.status !== 'resolved' && !ignoredForNow(c);
    case 'ignored': return ignoredForNow(c);
    case 'all': return true;
    default: return c.status === status;
  }
}
// What a link in the header line shows, by the value of the status filter it sets: the very comments the
// line counts.
export const HINT_FILTERS = { needs: needsDecision, ignored: ignoredForNow, waiting: waitsForClaude };

// What the author can answer a reviewer comment with, in the order of its buttons. A comment that comes
// with a suggested fix can be approved: that fix goes in. One that only names a problem has nothing to
// approve; "fix" agrees with it and leaves the how to Claude. "comment" is the author's own words on it.
export function reactionsFor(c) {
  if (!needsDecision(c)) return [];
  return [c.suggestion ? 'approve' : 'fix', 'comment', 'decline', 'ignore'];
}

// toFix:     what Claude would act on after "Send to Claude": the author's own comments it has not answered
//            yet, and reviewer comments the author decided on (see waitsForClaude).
// undecided: reviewer comments waiting for the author's decision.
// ignored:   reviewer comments set aside for this round. Like the undecided ones they are left as they are
//            by an approval; unlike them they are not a next step.
export function pendingCounts(comments) {
  let toFix = 0;
  let undecided = 0;
  let ignored = 0;
  for (const c of comments || []) {
    if (waitsForClaude(c)) toFix++;
    if (needsDecision(c)) undecided++;
    if (ignoredForNow(c)) ignored++;
  }
  return { toFix, undecided, ignored };
}

const blocked = (toFix) => `${toFix} item(s) are waiting for Claude. Send them first, or delete them / undo the decisions.`;

// Why the document cannot be approved as things stand, or '' when it can: an approval must not be a way
// to drop what the author asked for.
export function approveBlock(review) {
  const { toFix } = pendingCounts(review?.comments);
  return toFix ? blocked(toFix) : '';
}

// What the author is asked before "Close ReWriter" shuts the UI: nothing is sent and nothing is lost, plus
// the one thing that is easy to miss. While the round is with Claude that is Claude's work going on; else
// it is whatever still waits to be sent.
export function closeQuestion(review) {
  const base = 'Close ReWriter? Nothing is sent to Claude. Your comments and decisions are kept, and the review can be opened again later.';
  const round = review?.rounds?.at(-1);
  if (round?.status === 'submitted' || round?.status === 'preparing') {
    return `${base} Claude is still working on round ${round.n} and finishes it. ReWriter stays shut until you ask Claude to open it.`;
  }
  const { toFix } = pendingCounts(review?.comments);
  return toFix ? `${base} ${toFix} item(s) waiting for Claude stay unsent.` : base;
}

// The header for a review as the page sees it, or null when the author does not have the round (it is
// with Claude, or the review is approved): the banner or the stage speaks then.
//   primary:  'send' | 'approve' | null: the one button to highlight; null when the next step is on the
//             comment cards
//   send:     { label, disabled, title, general } for "Send to Claude"; general: nothing waits, so its
//             dialog asks for a general comment to send
//   approve:  { disabled, title } for "Approve document"
//   hint:     the line under the header, as parts: [{ text, filter? }]. A part with a filter is a link
//             that shows those comments (a value of the status filter, see HINT_FILTERS).
export function flowOf(review) {
  const round = review?.rounds?.[review.rounds.length - 1];
  if (!round || round.status !== 'open') return null;
  const { toFix, undecided, ignored } = pendingCounts(review.comments);
  if (toFix) {
    const hint = [
      { text: 'Now: ' },
      { text: `${toFix} item(s) waiting for Claude.`, filter: 'waiting' },
      { text: ' Next: send them. Claude fixes and opens the next round.' },
    ];
    if (undecided) {
      hint[2].text += ' ';
      hint.push({ text: `${undecided} reviewer comment(s) still need your decision.`, filter: 'needs' });
    }
    return {
      toFix, undecided, ignored, primary: 'send',
      send: { label: `Send ${toFix} to Claude`, disabled: false, general: false, title: SEND_TITLE },
      approve: { disabled: true, title: blocked(toFix) },
      hint,
    };
  }
  if (undecided) {
    return {
      toFix, undecided, ignored, primary: null,
      send: { ...GENERAL_SEND },
      approve: { disabled: false, title: APPROVE_TITLE },
      hint: [
        { text: 'Now: ' },
        { text: `${undecided} reviewer comment(s) need your decision.`, filter: 'needs' },
        { text: ' Next: decide on each, then send to Claude.' },
      ],
    };
  }
  // Nothing asks for anything. Comments set aside for now are mentioned, so that an approval is not the
  // first place the author hears of them again.
  const hint = [{ text: 'Now: nothing is waiting for Claude. Next: approve the document as it is now, comment on the text, or send a general comment to ask for changes.' }];
  if (ignored) {
    hint[0].text += ' ';
    hint.push({ text: `${ignored} reviewer comment(s) set aside for now.`, filter: 'ignored' });
  }
  return {
    toFix, undecided, ignored, primary: 'approve',
    send: { ...GENERAL_SEND },
    approve: { disabled: false, title: APPROVE_TITLE },
    hint,
  };
}
