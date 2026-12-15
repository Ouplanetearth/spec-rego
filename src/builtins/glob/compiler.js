// Glob AST parser and Thompson NFA compiler (gobwas/glob semantics) for L079-glob.

const CP_STAR = 0x2a;
const CP_QMARK = 0x3f;
const CP_BSLASH = 0x5c;
const CP_LBRACK = 0x5b;
const CP_RBRACK = 0x5d;
const CP_LBRACE = 0x7b;
const CP_RBRACE = 0x7d;
const CP_COMMA = 0x2c;
const CP_BANG = 0x21;
const CP_DASH = 0x2d;

const toCodePoints = (str) => {
  const out = [];
  for (const ch of str) out.push(ch.codePointAt(0));
  return out;
};

function readRangeAtom(cps, idx) {
  if (idx >= cps.length) throw new Error('unexpected end of character class');
  if (cps[idx] === CP_BSLASH) {
    if (idx + 1 >= cps.length) throw new Error('trailing escape in character class');
    return { cp: cps[idx + 1], next: idx + 2 };
  }
  return { cp: cps[idx], next: idx + 1 };
}

function parseClass(cps, start) {
  let i = start + 1;
  let negated = false;
  if (i < cps.length && cps[i] === CP_BANG) {
    negated = true;
    i += 1;
  }
  const ranges = [];
  while (i < cps.length && cps[i] !== CP_RBRACK) {
    const lo = readRangeAtom(cps, i);
    i = lo.next;
    if (i + 1 < cps.length && cps[i] === CP_DASH && cps[i + 1] !== CP_RBRACK) {
      const hi = readRangeAtom(cps, i + 1);
      if (lo.cp > hi.cp) throw new Error('invalid character range');
      ranges.push([lo.cp, hi.cp]);
      i = hi.next;
    } else {
      ranges.push([lo.cp, lo.cp]);
    }
  }
  if (i >= cps.length) throw new Error('unclosed character class');
  if (ranges.length === 0) throw new Error('empty character class');
  return { node: { kind: 'class', ranges, negated }, next: i + 1 };
}

function parseBrace(cps, start) {
  const branches = [];
  let i = start + 1;
  for (;;) {
    const seq = parseSeq(cps, i, true);
    branches.push(seq.node);
    i = seq.next;
    if (i >= cps.length) throw new Error('unclosed pattern group');
    if (cps[i] === CP_RBRACE) return { node: { kind: 'anyof', branches }, next: i + 1 };
    i += 1; // skip ','
  }
}

function parseAtom(cps, i) {
  const cp = cps[i];
  if (cp === CP_STAR) {
    let end = i + 1;
    while (end < cps.length && cps[end] === CP_STAR) end += 1;
    return { node: { kind: end - i >= 2 ? 'super' : 'any' }, next: end };
  }
  if (cp === CP_QMARK) return { node: { kind: 'single' }, next: i + 1 };
  if (cp === CP_BSLASH) {
    if (i + 1 >= cps.length) throw new Error('trailing escape');
    return { node: { kind: 'lit', cp: cps[i + 1] }, next: i + 2 };
  }
  if (cp === CP_LBRACK) return parseClass(cps, i);
  if (cp === CP_LBRACE) return parseBrace(cps, i);
  return { node: { kind: 'lit', cp }, next: i + 1 };
}

function parseSeq(cps, start, inBrace) {
  const parts = [];
  let i = start;
  while (i < cps.length) {
    const cp = cps[i];
    if (inBrace && (cp === CP_COMMA || cp === CP_RBRACE)) break;
    if (!inBrace && cp === CP_RBRACE) throw new Error('unexpected }');
    const atom = parseAtom(cps, i);
    parts.push(atom.node);
    i = atom.next;
  }
  return { node: { kind: 'seq', parts }, next: i };
}

class NfaBuilder {
  constructor() {
    this.states = [];
  }

  add(state) {
    const id = this.states.length;
    this.states.push(state);
    return id;
  }

  compile(node, nextId) {
    if (node.kind === 'lit') return this.add({ kind: 'lit', cp: node.cp, out: nextId });
    if (node.kind === 'single') return this.add({ kind: 'single', out: nextId });
    if (node.kind === 'class') return this.add({ kind: 'class', ranges: node.ranges, negated: node.negated, out: nextId });
    if (node.kind === 'any' || node.kind === 'super') {
      const splitId = this.add({ kind: 'split', outs: [nextId] });
      const stepId = this.add({ kind: node.kind === 'super' ? 'any' : 'nonsep', out: splitId });
      this.states[splitId].outs.push(stepId);
      return splitId;
    }
    if (node.kind === 'anyof') {
      const outs = node.branches.map((b) => this.compile(b, nextId));
      return this.add({ kind: 'split', outs });
    }
    let cur = nextId;
    for (let i = node.parts.length - 1; i >= 0; i--) {
      cur = this.compile(node.parts[i], cur);
    }
    return cur;
  }
}

/** Compiles a glob pattern string into an NFA `{states, start, accept}`. */
export function compileGlob(pattern) {
  const cps = toCodePoints(pattern);
  const parsed = parseSeq(cps, 0, false);
  const builder = new NfaBuilder();
  const accept = builder.add({ kind: 'accept' });
  const start = builder.compile(parsed.node, accept);
  return { states: builder.states, start, accept };
}
