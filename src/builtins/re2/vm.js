// Bytecode compiler and PikeVM (leftmost-first linear-time matcher) for Go RE2 (L073-re2).

import { isWordCp, matchCharClass } from './classes.js';

const MAX_CODE = 100_000;

class Compiler {
  constructor() {
    this.code = [];
  }

  emit(inst) {
    if (this.code.length >= MAX_CODE) throw new Error('regexp program too large');
    this.code.push(inst);
    return this.code.length - 1;
  }

  compile(node) {
    if (node.kind === 'empty' || (node.kind === 'seq' && node.parts.length === 0)) return;
    if (node.kind === 'seq') {
      for (const p of node.parts) this.compile(p);
      return;
    }
    if (node.kind === 'alt') {
      this.compileAlt(node.branches);
      return;
    }
    if (node.kind === 'cap') {
      this.emit({ op: 'save', slot: node.id * 2 });
      this.compile(node.node);
      this.emit({ op: 'save', slot: node.id * 2 + 1 });
      return;
    }
    if (node.kind === 'repeat') {
      this.compileRepeat(node);
      return;
    }
    this.emitLeaf(node);
  }

  emitLeaf(node) {
    if (node.kind === 'lit') this.emit({ op: 'lit', cp: node.cp, fold: node.fold });
    else if (node.kind === 'any') this.emit({ op: 'any' });
    else if (node.kind === 'anyNonNl') this.emit({ op: 'anyNonNl' });
    else if (node.kind === 'class') this.emit({ op: 'class', cls: node });
    else if (node.kind === 'assert') this.emit({ op: 'assert', kind: node.op });
  }

  compileAlt(branches) {
    const jumps = [];
    for (let i = 0; i < branches.length - 1; i++) {
      const splitIdx = this.emit({ op: 'split', x: 0, y: 0 });
      this.code[splitIdx].x = this.code.length;
      this.compile(branches[i]);
      jumps.push(this.emit({ op: 'jmp', target: 0 }));
      this.code[splitIdx].y = this.code.length;
    }
    this.compile(branches[branches.length - 1]);
    const end = this.code.length;
    for (const j of jumps) this.code[j].target = end;
  }

  compileOptional(node, greedy) {
    const splitIdx = this.emit({ op: 'split', x: 0, y: 0 });
    const bodyStart = this.code.length;
    this.compile(node);
    const end = this.code.length;
    this.code[splitIdx].x = greedy ? bodyStart : end;
    this.code[splitIdx].y = greedy ? end : bodyStart;
  }

  compileStar(node, greedy) {
    const splitIdx = this.emit({ op: 'split', x: 0, y: 0 });
    const bodyStart = this.code.length;
    this.compile(node);
    this.emit({ op: 'jmp', target: splitIdx });
    const end = this.code.length;
    this.code[splitIdx].x = greedy ? bodyStart : end;
    this.code[splitIdx].y = greedy ? end : bodyStart;
  }

  compileRepeat(rep) {
    for (let i = 0; i < rep.min; i++) this.compile(rep.node);
    if (rep.max === Infinity) {
      this.compileStar(rep.node, rep.greedy);
    } else {
      for (let i = rep.min; i < rep.max; i++) this.compileOptional(rep.node, rep.greedy);
    }
  }
}

function prevCodePoint(text, pos) {
  if (pos <= 0) return -1;
  const cu = text.charCodeAt(pos - 1);
  if (cu >= 0xdc00 && cu <= 0xdfff && pos >= 2) {
    const hi = text.charCodeAt(pos - 2);
    if (hi >= 0xd800 && hi <= 0xdbff) return ((hi - 0xd800) << 10) + (cu - 0xdc00) + 0x10000;
  }
  return cu;
}

function checkAssert(kind, text, pos) {
  if (kind === 'beginText') return pos === 0;
  if (kind === 'endText') return pos === text.length;
  if (kind === 'beginLine') return pos === 0 || text.charCodeAt(pos - 1) === 10;
  if (kind === 'endLine') return pos === text.length || text.charCodeAt(pos) === 10;
  const prev = prevCodePoint(text, pos);
  const curr = pos < text.length ? text.codePointAt(pos) : -1;
  const isBoundary = (prev !== -1 && isWordCp(prev)) !== (curr !== -1 && isWordCp(curr));
  return kind === 'wordBoundary' ? isBoundary : !isBoundary;
}

function matchesInst(inst, cp) {
  if (inst.op === 'lit') {
    if (cp === inst.cp) return true;
    if (!inst.fold) return false;
    if (cp >= 65 && cp <= 90) return cp + 32 === inst.cp;
    return cp >= 128 && String.fromCodePoint(cp).toLowerCase().codePointAt(0) === inst.cp;
  }
  if (inst.op === 'any') return true;
  if (inst.op === 'anyNonNl') return cp !== 10;
  return matchCharClass(inst.cls, cp);
}

function addThread(code, list, pc, caps, text, pos, visited, gen) {
  const stack = [{ pc, caps }];
  while (stack.length > 0) {
    const item = stack.pop();
    if (visited[item.pc] === gen) continue;
    visited[item.pc] = gen;
    const inst = code[item.pc];
    if (inst.op === 'jmp') {
      stack.push({ pc: inst.target, caps: item.caps });
    } else if (inst.op === 'split') {
      stack.push({ pc: inst.y, caps: item.caps }, { pc: inst.x, caps: item.caps });
    } else if (inst.op === 'save') {
      const nextCaps = item.caps.slice();
      nextCaps[inst.slot] = pos;
      stack.push({ pc: item.pc + 1, caps: nextCaps });
    } else if (inst.op === 'assert') {
      if (checkAssert(inst.kind, text, pos)) stack.push({ pc: item.pc + 1, caps: item.caps });
    } else {
      list.push(item);
    }
  }
}

function formatMatch(caps, text, numCaps, capNames) {
  const arr = [];
  const indices = [];
  for (let i = 0; i <= numCaps; i++) {
    const s = caps[i * 2];
    const e = caps[i * 2 + 1];
    if (s >= 0 && e >= s) {
      arr.push(text.slice(s, e));
      indices.push([s, e]);
    } else {
      arr.push(undefined);
      indices.push(undefined);
    }
  }
  arr.index = caps[0];
  arr.end = caps[1];
  arr.indices = indices;
  if (capNames.size > 0) {
    const groups = Object.create(null);
    for (const [id, name] of capNames) {
      if (arr[id] !== undefined) groups[name] = arr[id];
      else if (!Object.hasOwn(groups, name)) groups[name] = undefined;
    }
    arr.groups = groups;
  } else {
    arr.groups = null;
  }
  return arr;
}

/** Compiles parsed AST into `{exec(text, from)}`. */
export function buildProgram({ ast, numCaps, capNames }) {
  const compiler = new Compiler();
  compiler.emit({ op: 'save', slot: 0 });
  compiler.compile(ast);
  compiler.emit({ op: 'save', slot: 1 });
  compiler.emit({ op: 'match' });
  const code = compiler.code;
  const slots = (numCaps + 1) * 2;

  return {
    exec(text, from = 0) {
      if (from < 0 || from > text.length) return null;
      const visited = new Int32Array(code.length);
      let gen = 1;
      let cur = [];
      let best = null;
      let pos = from;

      for (;;) {
        if (best === null) {
          addThread(code, cur, 0, new Array(slots).fill(-1), text, pos, visited, gen);
        }
        let limit = cur.length;
        for (let i = 0; i < cur.length; i++) {
          if (code[cur[i].pc].op === 'match') {
            best = cur[i].caps;
            limit = i;
            break;
          }
        }
        if (pos >= text.length || (best !== null && limit === 0)) break;
        const cp = text.codePointAt(pos);
        const nextPos = pos + (cp > 0xffff ? 2 : 1);
        gen += 1;
        const next = [];
        for (let i = 0; i < limit; i++) {
          const t = cur[i];
          if (matchesInst(code[t.pc], cp)) {
            addThread(code, next, t.pc + 1, t.caps, text, nextPos, visited, gen);
          }
        }
        cur = next;
        pos = nextPos;
        if (best !== null && cur.length === 0) break;
      }
      return best === null ? null : formatMatch(best, text, numCaps, capNames);
    },
  };
}
