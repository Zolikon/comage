// HTML documents under review. Nothing here changes one: the page is shown as its author wrote it, in a
// sandboxed frame (ui/htmlview.js), with one script of ours added in front (ui/frame.js). What this file
// works out is what the CLI needs of a page without a browser: its text, its title, and where that script goes.
import { decodeEntities, normalizeWs } from './text.mjs';

export const isHtmlFile = (name) => /\.html?$/i.test(String(name || ''));

const ATTRS = '(?:[^>"\']|"[^"]*"|\'[^\']*\')*';
// What a page holds that is not its text. Comments and scripts are found in one pass, so that a "<!--" in a
// script opens no comment and a "</script>" in a comment closes nothing. ui/frame.js leaves out the same
// elements; the two must agree on what the text of a page is.
const NOT_TEXT = new RegExp(`<!--[\\s\\S]*?(?:-->|$)|<(script|style|template|noscript|noembed|noframes|iframe)\\b${ATTRS}>[\\s\\S]*?</\\1\\s*>`, 'gi');
const TAG = new RegExp(`</?[a-z]${ATTRS}>|<![^>]*>|<\\?[^>]*>`, 'gi');
const TITLE = new RegExp(`<title\\b${ATTRS}>([\\s\\S]*?)</title\\s*>`, 'i');

// The first <title> that is the page's own, and not a name inside a drawing.
function pageTitleTag(s) {
  const t = TITLE.exec(s);
  const svg = s.search(/<svg\b/i);
  return t && (svg < 0 || t.index < svg) ? t : null;
}

// Text of a piece of markup: tags out, entities decoded, whitespace collapsed.
export function textOfMarkup(s) {
  return normalizeWs(decodeEntities(String(s).replace(NOT_TEXT, '').replace(TAG, ''))).trim();
}

// The text of a page as it is in its source: what the browser's text nodes hold before any script has run.
export function htmlPlain(source) {
  let s = String(source).replace(NOT_TEXT, '');
  const body = new RegExp(`<body\\b${ATTRS}>`, 'i').exec(s);
  if (body) s = s.slice(body.index + body[0].length);
  else {
    s = s.replace(new RegExp(`<head\\b${ATTRS}>[\\s\\S]*?</head\\s*>`, 'i'), '');
    const t = pageTitleTag(s);
    if (t) s = s.slice(0, t.index) + s.slice(t.index + t[0].length);
  }
  return textOfMarkup(s);
}

export function htmlTitle(source) {
  const s = String(source).replace(NOT_TEXT, '');
  const title = pageTitleTag(s);
  const h1 = new RegExp(`<h1\\b${ATTRS}>([\\s\\S]*?)</h1\\s*>`, 'i').exec(s);
  return (title && textOfMarkup(title[1])) || (h1 && textOfMarkup(h1[1])) || null;
}

// Our script comes before everything of the page's own, and after the doctype: in front of that, it would
// put the page into quirks mode. It takes its own tag out of the page as it starts.
const BRIDGE = '<script src="/ui/frame.js"></script>';
const GAP = '(?:\\s|<!--[\\s\\S]*?-->)*';
const LEAD = new RegExp(`^\\uFEFF?${GAP}(?:<\\?[^>]*>${GAP})?(?:<!doctype[^>]*>)?(?:${GAP}<html\\b${ATTRS}>)?(?:${GAP}<head(?=[\\s>])${ATTRS}>)?`, 'i');
export function withBridge(source) {
  const s = String(source);
  const lead = LEAD.exec(s)[0];
  // Nothing but blanks and comments matched: the page starts with its content, and so do we.
  const at = /<(?:!doctype|html|head)\b/i.test(lead.replace(/<!--[\s\S]*?-->/g, '')) ? lead.length : 0;
  return s.slice(0, at) + BRIDGE + s.slice(at);
}
