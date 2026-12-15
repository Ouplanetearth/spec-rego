// L079-glob: glob.match with delimiters (gobwas/glob semantics), glob.quote_meta.

import { builtinError, operandElementError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { isString } from '../core/value.js';
import { compileGlob } from './glob/compiler.js';
import { runGlob } from './glob/matcher.js';

const META_RE = /[\\*?[\]{}]/g;

function readDelimiters(raw) {
  if (raw === null) return new Set();
  const arr = operandOf('glob.match', 2, raw, 'null', 'array');
  for (const el of arr) {
    if (!isString(el)) throw operandElementError('glob.match', 2, arr, el, 'string');
  }
  if (arr.length === 0) return new Set(['.'.codePointAt(0)]);
  const seps = new Set();
  for (const s of arr) {
    for (const ch of s) seps.add(ch.codePointAt(0));
  }
  return seps;
}

function globMatch(args) {
  const pattern = operandOf('glob.match', 1, args[0], 'string');
  const seps = readDelimiters(args[1]);
  const match = operandOf('glob.match', 3, args[2], 'string');
  let nfa;
  try {
    nfa = compileGlob(pattern);
  } catch (err) {
    throw builtinError('glob.match', err instanceof Error ? err.message : String(err));
  }
  return runGlob(nfa, seps, match);
}

function globQuoteMeta(args) {
  const pattern = operandOf('glob.quote_meta', 1, args[0], 'string');
  return pattern.replace(META_RE, '\\$&');
}

defineBuiltin('glob.match', { fn: globMatch });
defineBuiltin('glob.quote_meta', { fn: globQuoteMeta });
