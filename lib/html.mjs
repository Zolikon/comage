// HTML documents under review. Nothing here changes one: the page is shown as its author wrote it, in a
// sandboxed frame (ui/htmlview.js), with one script of ours added in front (ui/frame.js). What this file
// works out is what the CLI needs of a page without a browser: its text, its title, and where that script goes.
import { decodePageEntities, normalizeWs } from './text.mjs';

export const isHtmlFile = (name) => /\.html?$/i.test(String(name || ''));

// The text of an HTML file, from its bytes: in the encoding it says it is in, as a browser would read it. A file
// that says nothing is UTF-8, or Windows-1252 when it cannot be that.
export function decodeHtml(bytes) {
  const read = (label, fatal = false) => new TextDecoder(label, { fatal }).decode(bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return read('utf-16le');
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return read('utf-16be');
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return read('utf-8');
  const said = /<meta\b[^>]*?charset\s*=\s*["']?\s*([\w:.-]+)/i.exec(bytes.subarray(0, 1024).toString('latin1'))?.[1];
  // Had it been UTF-16, these letters could not have been read: browsers take that for UTF-8.
  if (said) { try { return read(/^utf-?16/i.test(said) ? 'utf-8' : said); } catch { /* no such encoding */ } }
  try { return read('utf-8', true); } catch { return read('windows-1252'); }
}

const ATTRS = '(?:[^>"\']|"[^"]*"|\'[^\']*\')*';
// What a page holds that is not its text. Comments and scripts are found in one pass, so that a "<!--" in a
// script opens no comment and a "</script>" in a comment closes nothing. ui/frame.js leaves out the same
// elements; the two must agree on what the text of a page is.
const NOT_TEXT = new RegExp(`<!--(?:-?>|[\\s\\S]*?(?:--!?>|$))|<(script|style|template|noscript|noembed|noframes|iframe)\\b${ATTRS}>[\\s\\S]*?</\\1\\s*>`, 'gi');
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
  return normalizeWs(decodePageEntities(String(s).replace(NOT_TEXT, '').replace(TAG, ''))).trim();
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

// What the scripts of a page hold, for text that only they put on it.
export function scriptText(source) {
  const out = [];
  for (const m of String(source).matchAll(NOT_TEXT)) if (m[1]?.toLowerCase() === 'script') out.push(m[0].replace(/^<[^>]*>/, '').replace(/<\/script\s*>$/i, ''));
  return out.join('\n');
}

// Our script comes before everything of the page's own, and after the doctype: in front of that, it would
// put the page into quirks mode. It takes its own tag out of the page as it starts.
//
// Nothing of the page's may run before it, so this goes forward only over what a browser is sure to read the
// same way: blanks, comments, the doctype, and an <html> and a <head> tag with well-formed attributes. At
// anything else it stops, and the script goes there; wherever that is, the parser puts it into the head.
const BRIDGE = '<script src="/ui/frame.js"></script>';
const WELL_FORMED = '(?:\\s+[^\\s"\'<>/=]+(?:\\s*=\\s*(?:"[^"]*"|\'[^\']*\'|[^\\s"\'=<>`]+))?)*\\s*>';
const LEAD = [/<!doctype[^>]*>/iy, new RegExp(`<html${WELL_FORMED}`, 'iy'), new RegExp(`<head${WELL_FORMED}`, 'iy')];

// Past blanks and comments, from `at` on.
function pastGap(s, at) {
  for (;;) {
    while (/[\s\uFEFF]/.test(s[at] ?? '')) at++;
    if (!s.startsWith('<!--', at)) return at;
    const short = /^-?>/.exec(s.slice(at + 4, at + 6)); // "<!-->" is a whole comment
    if (short) { at += 4 + short[0].length; continue; }
    const end = /--!?>/g;
    end.lastIndex = at + 4;
    const m = end.exec(s);
    if (!m) return at;
    at = m.index + m[0].length;
  }
}
export function withBridge(source) {
  const s = String(source);
  let at = 0;
  for (const tag of LEAD) {
    tag.lastIndex = pastGap(s, at);
    const m = tag.exec(s);
    if (m) at = m.index + m[0].length;
  }
  return s.slice(0, at) + BRIDGE + s.slice(at);
}
