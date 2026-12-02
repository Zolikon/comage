// While the author has the round, the header says where the round stands and what comes next: which of
// its buttons is the next step, which one makes no sense right now and why, and the same in a line of
// words. This module decides all of that; the page (ui/app.js) draws it, and the server uses the same
// count to refuse an approval the page would not offer. Pure, so that it runs in the browser and under
// test alike.

const SEND_TITLE = 'Hand your comments and decisions to Claude to fix';
const APPROVE_TITLE = 'Final as it is now: nothing more is changed and no comment is acted on';

const answered = (c) => (c.thread || []).some((t) => t.author === 'ai');

// toFix:     what Claude would act on after "Send to Claude": the author's own comments it has not answered
//            yet, and reviewer comments the author approved or declined.
// undecided: reviewer comments the author still has to decide on: no decision, or set aside with
//            "Ignore for now".
export function pendingCounts(comments) {
  let toFix = 0;
  let undecided = 0;
  for (const c of comments || []) {
    if (c.status === 'resolved') continue;
    const type = c.decision?.type;
    if (type === 'approve' || type === 'decline' || (c.author === 'user' && !answered(c))) toFix++;
    if (c.author === 'ai' && c.status === 'open' && (!type || type === 'ignore')) undecided++;
  }
  return { toFix, undecided };
}

const blocked = (toFix) => `${toFix} item(s) are waiting for Claude. Send them first, or delete them / undo the decisions.`;

// Why the document cannot be approved as things stand, or '' when it can: an approval must not be a way
// to drop what the author asked for.
export function approveBlock(review) {
  const { toFix } = pendingCounts(review?.comments);
  return toFix ? blocked(toFix) : '';
}

// The header for a review as the page sees it, or null when the author does not have the round (it is
// with Claude, or the review is approved): the banner or the stage speaks then.
//   primary:  'send' | 'approve' | null: the one button to highlight; null when the next step is on the
//             comment cards
//   send:     { label, disabled, title } for "Send to Claude"
//   approve:  { disabled, title } for "Approve document"
//   hint:     the line under the header, as parts: [{ text, filter? }]. A part with a filter is a link
//             that shows those comments (a value of the status filter).
export function flowOf(review) {
  const round = review?.rounds?.[review.rounds.length - 1];
  if (!round || round.status !== 'open') return null;
  const { toFix, undecided } = pendingCounts(review.comments);
  if (toFix) {
    const hint = [{ text: `Now: ${toFix} item(s) waiting for Claude. Next: send them. Claude fixes and opens the next round.` }];
    if (undecided) {
      hint[0].text += ' ';
      hint.push({ text: `${undecided} reviewer comment(s) still need your decision.`, filter: 'needs' });
    }
    return {
      toFix, undecided, primary: 'send',
      send: { label: `Send ${toFix} to Claude`, disabled: false, title: SEND_TITLE },
      approve: { disabled: true, title: blocked(toFix) },
      hint,
    };
  }
  if (undecided) {
    return {
      toFix, undecided, primary: null,
      send: { label: 'Send to Claude', disabled: true, title: 'Nothing to send yet' },
      approve: { disabled: false, title: APPROVE_TITLE },
      hint: [
        { text: 'Now: ' },
        { text: `${undecided} reviewer comment(s) need your decision.`, filter: 'needs' },
        { text: ' Next: approve or decline each, then send to Claude.' },
      ],
    };
  }
  return {
    toFix, undecided, primary: 'approve',
    send: { label: 'Send to Claude', disabled: true, title: 'Nothing to send yet: comment on the text to ask for changes' },
    approve: { disabled: false, title: APPROVE_TITLE },
    hint: [{ text: 'Now: nothing is waiting for Claude. Next: approve the document as it is now, or comment on the text to ask for changes.' }],
  };
}
