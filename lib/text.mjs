// Text and anchor utilities shared by the CLI (Node) and the browser UI.
// Keep this file free of Node and DOM APIs: the server serves it to the browser as-is.

const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  mdash: '—', ndash: '–', hellip: '…', lsquo: '‘', rsquo: '’',
  ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', copy: '©',
  reg: '®', trade: '™', times: '×', larr: '←', rarr: '→',
  harr: '↔', middot: '·', bull: '•', deg: '°', euro: '€',
  rArr: '⇒', lArr: '⇐', hArr: '⇔', uarr: '↑', darr: '↓', check: '✓',
  cross: '✗', frac12: '½', frac14: '¼', frac34: '¾', le: '≤', ge: '≥',
  ne: '≠', plusmn: '±', minus: '−', sect: '§', para: '¶', dagger: '†',
  Dagger: '‡', prime: '′', Prime: '″', shy: '­', ensp: ' ', emsp: ' ',
  thinsp: ' ', zwj: '‍', zwnj: '‌', infin: '∞', asymp: '≈', divide: '÷',
  cent: '¢', pound: '£', yen: '¥', iexcl: '¡', iquest: '¿', sbquo: '‚',
  bdquo: '„', lsaquo: '‹', rsaquo: '›', star: '☆', starf: '★', hearts: '♥',
};

// The letters of Latin-1, in the order of their code points from 192 on, and the Greek ones a formula uses.
const LATIN = ('Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute '
  + 'Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute '
  + 'ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml').split(' ');
LATIN.forEach((name, i) => { NAMED[name] = String.fromCharCode(192 + i); });
Object.assign(NAMED, {
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', theta: 'θ', lambda: 'λ', mu: 'μ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ',
  phi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω', Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Pi: 'Π', Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
  micro: 'µ', ordm: 'º', ordf: 'ª', sup1: '¹', sup2: '²', sup3: '³', not: '¬', permil: '‰', sum: '∑', prod: '∏', radic: '√', part: '∂',
  int: '∫', isin: '∈', cap: '∩', cup: '∪', sub: '⊂', sup: '⊃', equiv: '≡', tilde: '˜', circ: 'ˆ', loz: '◊', spades: '♠', clubs: '♣', diams: '♦',
  lsqb: '[', rsqb: ']', lbrace: '{', rbrace: '}', num: '#', dollar: '$', percnt: '%', ast: '*', comma: ',', period: '.', colon: ':', semi: ';',
  excl: '!', quest: '?', commat: '@', sol: '/', bsol: '\\', lowbar: '_', grave: '`', vert: '|', lpar: '(', rpar: ')', plus: '+', equals: '=',
  curren: '¤', brvbar: '¦', uml: '¨', macr: '¯', acute: '´', cedil: '¸',
  Scaron: 'Š', scaron: 'š', OElig: 'Œ', oelig: 'œ', Yuml: 'Ÿ', fnof: 'ƒ', crarr: '↵', rarrw: '↝', starf: '★', bigstar: '★',
});

// Names from before the semicolon was required: in the text of a page, browsers take them without it.
const BARE = [...LATIN, ...('nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute '
  + 'micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest amp lt gt quot').split(' ')].sort((a, b) => b.length - a.length);
const IN_PAGE = new RegExp(`&(?:#[xX][0-9a-fA-F]+|#\\d+|[a-zA-Z][a-zA-Z0-9]*);|&(?:${BARE.join('|')})`, 'g');
// decodeEntities for a page of HTML.
export const decodePageEntities = (s) => s.replace(IN_PAGE, (m) => decodeEntities(m.endsWith(';') ? m : `${m};`));

// The browser tab's title. Several Claude sessions each have tabs open: the session's title comes first,
// so that it is the part still visible on a narrow tab.
export function pageTitle(sessionTitle, docTitle) {
  return sessionTitle ? `${sessionTitle} · ${docTitle}` : `ReWriter: ${docTitle}`;
}

export function normalizeWs(s) {
  return String(s).replace(/\s+/g, ' ');
}

export function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e) => {
    if (e[0] === '#') {
      const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return String.fromCodePoint(cp); } catch { return m; }
    }
    const v = NAMED[e]; // HTML entity names are case-sensitive (&rArr; is not &rarr;)
    return v === undefined ? m : v;
  });
}

// Plain text of rendered HTML, matching what the browser computes from the
// article's text nodes: tags removed, entities decoded, whitespace collapsed, trimmed.
export function plainFromHtml(html) {
  const noTags = String(html)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|template)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<(?:[^>"']|"[^"]*"|'[^']*')*>/g, '');
  return normalizeWs(decodeEntities(noTags)).trim();
}

function allIndexes(hay, needle) {
  const out = [];
  if (!needle) return out;
  let i = hay.indexOf(needle);
  while (i !== -1) { out.push(i); i = hay.indexOf(needle, i + 1); }
  return out;
}

function tailMatch(a, b) { // number of matching chars counted from the end
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

function headMatch(a, b) {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

const noWs = (x) => x.replace(/\s+/g, '');

// All occurrences of an anchor's quote, best match first. Prefix/suffix are compared with
// whitespace removed, so "Later the" matches "Later the " right before the quote.
export function quoteMatches(plain, anchor) {
  if (!anchor || typeof anchor.quote !== 'string') return [];
  const quote = normalizeWs(anchor.quote).trim();
  const prefix = noWs(anchor.prefix || '');
  const suffix = noWs(anchor.suffix || '');
  const out = [];
  for (const h of allIndexes(plain, quote)) {
    const before = noWs(plain.slice(Math.max(0, h - prefix.length * 2 - 8), h));
    const after = noWs(plain.slice(h + quote.length, h + quote.length + suffix.length * 2 + 8));
    out.push({ start: h, end: h + quote.length, score: tailMatch(before, prefix) + headMatch(after, suffix) });
  }
  return out.sort((a, b) => b.score - a.score || a.start - b.start);
}

// Locate a text anchor in normalized plain text: best prefix/suffix match wins, ties go to the first.
export function findQuote(plain, anchor) {
  const best = quoteMatches(plain, anchor)[0];
  return best ? { start: best.start, end: best.end } : null;
}

// A text without its whitespace, and where each character left of it stands.
function compact(s) {
  let text = '';
  const at = [];
  for (let i = 0; i < s.length; i++) if (!/\s/.test(s[i])) { text += s[i]; at.push(i); }
  return { text, at };
}

// How much of a quote there must be for a match that ignores whitespace: "a b" would be found in "cab".
const LOOSE_MIN = 5;

// quoteMatches for a page of HTML, where the whitespace between two blocks depends on who looks: a quote that
// is nowhere to be found as it is may be there with other whitespace ("NorthSouth" for two table cells).
export function looseMatches(plain, anchor) {
  const exact = quoteMatches(plain, anchor);
  const quote = noWs(String(anchor?.quote || ''));
  if (exact.length || quote.length < LOOSE_MIN) return exact;
  const c = compact(plain);
  return quoteMatches(c.text, { quote, prefix: noWs(anchor.prefix || ''), suffix: noWs(anchor.suffix || '') })
    .map((h) => ({ start: c.at[h.start], end: c.at[h.end - 1] + 1, score: h.score }));
}

// findQuote for a page of HTML.
export function locateQuote(plain, anchor) {
  const best = looseMatches(plain, anchor)[0];
  return best ? { start: best.start, end: best.end } : null;
}

export function makeTextAnchor(plain, start, end, ctx = 32) {
  return {
    kind: 'text',
    quote: plain.slice(start, end),
    prefix: plain.slice(Math.max(0, start - ctx), start),
    suffix: plain.slice(end, end + ctx),
  };
}

// Remove inline markdown so a quote copied from the .md source matches rendered text.
export function stripInlineMd(s) {
  return String(s)
    .replace(/^[ \t]*(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+|\d+[.)][ \t]+)/gm, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`+/g, '')
    .replace(/\*\*|__|~~/g, '')
    .replace(/(^|[^\p{L}\p{N}])[*_]([^*_\n]+)[*_](?=[^\p{L}\p{N}]|$)/gu, '$1$2');
}
