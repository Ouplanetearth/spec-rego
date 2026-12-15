// Character classes, POSIX classes, Unicode properties, and escapes for Go RE2 (L073-re2).

export const isWordCp = (cp) =>
  (cp >= 48 && cp <= 57) || (cp >= 65 && cp <= 90) || (cp >= 97 && cp <= 122) || cp === 95;

const isDigitCp = (cp) => cp >= 48 && cp <= 57;
const isSpaceCp = (cp) => cp === 9 || cp === 10 || cp === 11 || cp === 12 || cp === 13 || cp === 32;
const isAsciiSpaceCp = (cp) => cp === 9 || cp === 10 || cp === 12 || cp === 13 || cp === 32;

const POSIX_TESTS = {
  alnum: (cp) => isDigitCp(cp) || (cp >= 65 && cp <= 90) || (cp >= 97 && cp <= 122),
  alpha: (cp) => (cp >= 65 && cp <= 90) || (cp >= 97 && cp <= 122),
  ascii: (cp) => cp <= 0x7f,
  blank: (cp) => cp === 9 || cp === 32,
  cntrl: (cp) => cp <= 0x1f || cp === 0x7f,
  digit: isDigitCp,
  graph: (cp) => cp >= 0x21 && cp <= 0x7e,
  lower: (cp) => cp >= 97 && cp <= 122,
  print: (cp) => cp >= 0x20 && cp <= 0x7e,
  punct: (cp) =>
    (cp >= 0x21 && cp <= 0x2f) || (cp >= 0x3a && cp <= 0x40) || (cp >= 0x5b && cp <= 0x60) || (cp >= 0x7b && cp <= 0x7e),
  space: isSpaceCp,
  upper: (cp) => cp >= 65 && cp <= 90,
  word: isWordCp,
  xdigit: (cp) => isDigitCp(cp) || (cp >= 65 && cp <= 70) || (cp >= 97 && cp <= 102),
};

const SIMPLE_ESCAPES = { a: 7, f: 12, n: 10, r: 13, t: 9, v: 11 };

export function parseError(msg, expr) {
  return new Error(`error parsing regexp: ${msg}: \`${expr}\``);
}

/** Case-folds a code point to lower case (ASCII fast path, Unicode fallback). */
export function foldCp(cp) {
  if (cp >= 65 && cp <= 90) return cp + 32;
  if (cp < 128) return cp;
  return String.fromCodePoint(cp).toLowerCase().codePointAt(0);
}

function unfoldCp(cp) {
  if (cp >= 97 && cp <= 122) return cp - 32;
  if (cp < 128) return cp;
  return String.fromCodePoint(cp).toUpperCase().codePointAt(0);
}

/** Tests whether `cp` matches a single-character predicate `{ranges, preds, negated, fold}`. */
export function matchCharClass(cls, cp) {
  const low = cls.fold ? foldCp(cp) : cp;
  const high = cls.fold ? unfoldCp(cp) : cp;
  let hit = false;
  for (const [lo, hi] of cls.ranges) {
    if ((cp >= lo && cp <= hi) || (cls.fold && ((low >= lo && low <= hi) || (high >= lo && high <= hi)))) {
      hit = true;
      break;
    }
  }
  if (!hit) {
    for (const pred of cls.preds) {
      if (pred(cp) || (cls.fold && (pred(low) || pred(high)))) {
        hit = true;
        break;
      }
    }
  }
  return cls.negated ? !hit : hit;
}

function buildUnicodePred(name, negated, pat) {
  if (name === 'Any') return (cp) => (!negated && cp >= 0) || (negated && false);
  if (name === 'ASCII') return (cp) => (cp <= 0x7f) !== negated;
  let re;
  for (const spec of [name, `Script=${name}`]) {
    try {
      re = new RegExp(`^\\p{${spec}}$`, 'u');
      break;
    } catch {
      re = undefined;
    }
  }
  if (re === undefined) throw parseError('invalid character class', pat);
  return (cp) => re.test(String.fromCodePoint(cp)) !== negated;
}

function parseUnicodeEscape(pat, i, negated) {
  if (i >= pat.length) throw parseError('invalid escape sequence', pat);
  if (pat[i] === '{') {
    const close = pat.indexOf('}', i + 1);
    if (close === -1) throw parseError('invalid character class', pat);
    const name = pat.slice(i + 1, close);
    return { pred: buildUnicodePred(name, negated, pat), next: close + 1 };
  }
  const name = pat[i];
  return { pred: buildUnicodePred(name, negated, pat), next: i + 1 };
}

function parseHexEscape(pat, i) {
  if (pat[i] === '{') {
    const close = pat.indexOf('}', i + 1);
    if (close === -1) throw parseError('invalid escape sequence', pat);
    const hex = pat.slice(i + 1, close);
    if (!/^[0-9a-fA-F]{1,6}$/.test(hex)) throw parseError('invalid escape sequence', pat);
    const cp = parseInt(hex, 16);
    if (cp > 0x10ffff) throw parseError('invalid escape sequence', pat);
    return { cp, next: close + 1 };
  }
  const hex = pat.slice(i, i + 2);
  if (!/^[0-9a-fA-F]{2}$/.test(hex)) throw parseError('invalid escape sequence', pat);
  return { cp: parseInt(hex, 16), next: i + 2 };
}

function parseOctalEscape(pat, i) {
  const m = /^[0-7]{1,3}/.exec(pat.slice(i));
  const val = parseInt(m[0], 8);
  if (val > 0xff) throw parseError('invalid escape sequence', pat);
  return { cp: val, next: i + m[0].length };
}

const CHAR_CLASS_PREDS = {
  d: isDigitCp,
  D: (cp) => !isDigitCp(cp),
  s: isAsciiSpaceCp,
  S: (cp) => !isAsciiSpaceCp(cp),
  w: isWordCp,
  W: (cp) => !isWordCp(cp),
};

/** Parses an escape starting after `\` at `pat[i]`. Returns `{cp?, pred?, next}`. */
export function parseEscape(pat, i, allowBackrefError = true) {
  if (i >= pat.length) throw parseError('trailing backslash', pat);
  const ch = pat[i];
  if (SIMPLE_ESCAPES[ch] !== undefined) return { cp: SIMPLE_ESCAPES[ch], next: i + 1 };
  if (CHAR_CLASS_PREDS[ch] !== undefined) return { pred: CHAR_CLASS_PREDS[ch], next: i + 1 };
  if (ch === 'p' || ch === 'P') return parseUnicodeEscape(pat, i + 1, ch === 'P');
  if (ch === 'x') return parseHexEscape(pat, i + 1);
  if (ch >= '0' && ch <= '7') {
    if (allowBackrefError && ch >= '1' && ch <= '9' && !/^0/.test(pat.slice(i))) {
      throw parseError('invalid escape sequence', pat);
    }
    return parseOctalEscape(pat, i);
  }
  if (/^[a-zA-Z0-9]$/.test(ch)) throw parseError('invalid escape sequence', pat);
  const cp = pat.codePointAt(i);
  return { cp, next: i + (cp > 0xffff ? 2 : 1) };
}

function parsePosixClass(pat, i) {
  const end = pat.indexOf(':]', i + 2);
  if (end === -1) return null;
  let name = pat.slice(i + 2, end);
  let neg = false;
  if (name.startsWith('^')) {
    neg = true;
    name = name.slice(1);
  }
  const base = POSIX_TESTS[name];
  if (base === undefined) throw parseError('invalid character class', pat);
  return { pred: neg ? (cp) => !base(cp) : base, next: end + 2 };
}

function readClassItem(pat, i) {
  if (pat[i] === '\\') return parseEscape(pat, i + 1, false);
  const cp = pat.codePointAt(i);
  return { cp, next: i + (cp > 0xffff ? 2 : 1) };
}

/** Parses `[...]` starting at `pat[start]` (`[`). Returns `{node, next}`. */
export function parseCharClass(pat, start, fold) {
  let i = start + 1;
  let negated = false;
  if (i < pat.length && pat[i] === '^') {
    negated = true;
    i += 1;
  }
  const ranges = [];
  const preds = [];
  let first = true;
  while (i < pat.length) {
    if (pat[i] === ']' && !first) {
      return { node: { kind: 'class', ranges, preds, negated, fold }, next: i + 1 };
    }
    first = false;
    if (pat.startsWith('[:', i)) {
      const posix = parsePosixClass(pat, i);
      if (posix !== null) {
        preds.push(posix.pred);
        i = posix.next;
        continue;
      }
    }
    const lo = readClassItem(pat, i);
    i = lo.next;
    if (lo.pred !== undefined) {
      preds.push(lo.pred);
      continue;
    }
    if (i < pat.length && pat[i] === '-' && i + 1 < pat.length && pat[i + 1] !== ']') {
      const hi = readClassItem(pat, i + 1);
      if (hi.pred !== undefined || lo.cp > hi.cp) throw parseError('invalid character class range', pat);
      ranges.push([lo.cp, hi.cp]);
      i = hi.next;
    } else {
      ranges.push([lo.cp, lo.cp]);
    }
  }
  throw parseError('missing closing ]', pat);
}
