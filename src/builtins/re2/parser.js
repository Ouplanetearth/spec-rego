// Go RE2 syntax parser for L073-re2.

import { foldCp, parseCharClass, parseError, parseEscape } from './classes.js';

const REPEAT_RE = /^\{([0-9]+)(?:,([0-9]*))?\}/;
const GROUP_NAME_RE = /^[A-Za-z0-9_]+$/;
const MAX_REPEAT = 1000;

function parseGroupHeader(pat, i, flags) {
  if (!pat.startsWith('(?P<', i)) return parseFlagOrNonCap(pat, i, flags);
  const gt = pat.indexOf('>', i + 4);
  if (gt === -1) throw parseError('invalid named capture', pat);
  const name = pat.slice(i + 4, gt);
  if (!GROUP_NAME_RE.test(name)) throw parseError('invalid named capture', pat);
  return { kind: 'named', name, flags, next: gt + 1 };
}

function parseFlagOrNonCap(pat, i, parentFlags) {
  if (pat[i + 2] === ':') return { kind: 'noncap', flags: parentFlags, next: i + 3 };
  let j = i + 2;
  let val = true;
  let sawFlag = false;
  const nextFlags = { ...parentFlags };
  while (j < pat.length) {
    const ch = pat[j];
    if (ch === 'i' || ch === 'm' || ch === 's' || ch === 'U') {
      nextFlags[ch] = val;
      sawFlag = true;
      j += 1;
    } else if (ch === '-' && val) {
      val = false;
      sawFlag = false;
      j += 1;
    } else if (ch === ':') {
      if (!sawFlag) throw parseError('invalid or unsupported Perl syntax', pat);
      return { kind: 'noncap', flags: nextFlags, next: j + 1 };
    } else if (ch === ')') {
      if (!sawFlag) throw parseError('invalid or unsupported Perl syntax', pat);
      return { kind: 'setflags', flags: nextFlags, next: j + 1 };
    } else {
      throw parseError('invalid or unsupported Perl syntax', pat);
    }
  }
  throw parseError('missing closing )', pat);
}

function parseRepeat(pat, i, ungreedy) {
  const ch = pat[i];
  let min;
  let max;
  let next;
  if (ch === '*') {
    min = 0; max = Infinity; next = i + 1;
  } else if (ch === '+') {
    min = 1; max = Infinity; next = i + 1;
  } else if (ch === '?') {
    min = 0; max = 1; next = i + 1;
  } else if (ch === '{') {
    const m = REPEAT_RE.exec(pat.slice(i));
    if (m === null) return null;
    min = Number(m[1]);
    max = m[2] === undefined ? min : m[2] === '' ? Infinity : Number(m[2]);
    if (min > MAX_REPEAT || (max !== Infinity && (max > MAX_REPEAT || min > max))) {
      throw parseError('invalid repeat count', pat);
    }
    next = i + m[0].length;
  } else {
    return null;
  }
  let lazy = ungreedy;
  if (next < pat.length && pat[next] === '?') {
    lazy = !lazy;
    next += 1;
  }
  return { min, max, greedy: !lazy, next };
}

function parseEscapeAtom(pat, i, state) {
  const ch = pat[i + 1];
  if (ch === 'A') return { node: { kind: 'assert', op: 'beginText' }, next: i + 2 };
  if (ch === 'z') return { node: { kind: 'assert', op: 'endText' }, next: i + 2 };
  if (ch === 'b') return { node: { kind: 'assert', op: 'wordBoundary' }, next: i + 2 };
  if (ch === 'B') return { node: { kind: 'assert', op: 'notWordBoundary' }, next: i + 2 };
  if (ch === 'Q') {
    const end = pat.indexOf('\\E', i + 2);
    const body = end === -1 ? pat.slice(i + 2) : pat.slice(i + 2, end);
    const next = end === -1 ? pat.length : end + 2;
    const parts = [];
    for (const c of body) {
      const cp = c.codePointAt(0);
      parts.push({ kind: 'lit', cp: state.flags.i ? foldCp(cp) : cp, fold: state.flags.i });
    }
    return { node: { kind: 'seq', parts }, next };
  }
  const esc = parseEscape(pat, i + 1, true);
  if (esc.pred !== undefined) {
    return { node: { kind: 'class', ranges: [], preds: [esc.pred], negated: false, fold: false }, next: esc.next };
  }
  return { node: { kind: 'lit', cp: state.flags.i ? foldCp(esc.cp) : esc.cp, fold: state.flags.i }, next: esc.next };
}

function parseGroup(pat, i, state) {
  if (pat[i + 1] === '?') {
    const hdr = parseGroupHeader(pat, i, state.flags);
    if (hdr.kind === 'setflags') {
      state.flags = hdr.flags;
      return { node: { kind: 'empty' }, next: hdr.next, noRepeat: true };
    }
    const sub = parseAlt(pat, hdr.next, { flags: hdr.flags, caps: state.caps }, true);
    return { node: sub.node, next: sub.next };
  }
  const id = ++state.caps.count;
  const sub = parseAlt(pat, i + 1, { flags: state.flags, caps: state.caps }, true);
  return { node: { kind: 'cap', id, node: sub.node }, next: sub.next };
}

function parseNamedGroup(pat, i, state) {
  if (pat.startsWith('(?P<', i)) {
    const hdr = parseGroupHeader(pat, i, state.flags);
    const id = ++state.caps.count;
    state.caps.names.set(id, hdr.name);
    const sub = parseAlt(pat, hdr.next, { flags: hdr.flags, caps: state.caps }, true);
    return { node: { kind: 'cap', id, node: sub.node }, next: sub.next };
  }
  return parseGroup(pat, i, state);
}

function parseAtom(pat, i, state) {
  const ch = pat[i];
  if (ch === '^') return { node: { kind: 'assert', op: state.flags.m ? 'beginLine' : 'beginText' }, next: i + 1, noRepeat: true };
  if (ch === '$') return { node: { kind: 'assert', op: state.flags.m ? 'endLine' : 'endText' }, next: i + 1, noRepeat: true };
  if (ch === '.') return { node: { kind: state.flags.s ? 'any' : 'anyNonNl' }, next: i + 1 };
  if (ch === '[') return parseCharClass(pat, i, state.flags.i);
  if (ch === '(') return parseNamedGroup(pat, i, state);
  if (ch === '\\') {
    const res = parseEscapeAtom(pat, i, state);
    if (res.node.kind === 'assert') res.noRepeat = true;
    return res;
  }
  if (ch === '*' || ch === '+' || ch === '?') throw parseError('missing argument to repetition operator', pat);
  const cp = pat.codePointAt(i);
  return { node: { kind: 'lit', cp: state.flags.i ? foldCp(cp) : cp, fold: state.flags.i }, next: i + (cp > 0xffff ? 2 : 1) };
}

function parseConcat(pat, start, state) {
  const parts = [];
  let i = start;
  while (i < pat.length && pat[i] !== '|' && pat[i] !== ')') {
    const atom = parseAtom(pat, i, state);
    i = atom.next;
    const rep = i < pat.length ? parseRepeat(pat, i, state.flags.U) : null;
    if (rep !== null) {
      if (atom.noRepeat) throw parseError('invalid repeat operator', pat);
      i = rep.next;
      if (i < pat.length && parseRepeat(pat, i, state.flags.U) !== null) {
        throw parseError('invalid nested repetition operator', pat);
      }
      parts.push({ kind: 'repeat', node: atom.node, min: rep.min, max: rep.max, greedy: rep.greedy });
    } else if (atom.node.kind !== 'empty') {
      parts.push(atom.node);
    }
  }
  return { node: parts.length === 1 ? parts[0] : { kind: 'seq', parts }, next: i };
}

function parseAlt(pat, start, state, inGroup) {
  const branches = [];
  let i = start;
  for (;;) {
    const seq = parseConcat(pat, i, state);
    branches.push(seq.node);
    i = seq.next;
    if (i < pat.length && pat[i] === '|') {
      i += 1;
      continue;
    }
    if (inGroup) {
      if (i >= pat.length || pat[i] !== ')') throw parseError('missing closing )', pat);
      i += 1;
    } else if (i < pat.length && pat[i] === ')') {
      throw parseError('unexpected )', pat);
    }
    break;
  }
  return { node: branches.length === 1 ? branches[0] : { kind: 'alt', branches }, next: i };
}

/** Parses Go RE2 `pattern` into `{ast, numCaps, capNames}`. */
export function parseRegex(pattern) {
  const state = {
    flags: { i: false, m: false, s: false, U: false },
    caps: { count: 0, names: new Map() },
  };
  const { node } = parseAlt(pattern, 0, state, false);
  return { ast: node, numCaps: state.caps.count, capNames: state.caps.names };
}
