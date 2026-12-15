// L073-re2: The RE2 engine, Go's regexp syntax and leftmost-first matching, regex.match, regex.is_valid.

import { CODES, regoError } from '../core/errors.js';
import { builtinError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { isString } from '../core/value.js';
import { parseRegex } from './re2/parser.js';
import { buildProgram } from './re2/vm.js';

/** Compiles `pattern` into `{exec(text, from)}` or throws a RegoError with Go's parse message. */
export function compileRegex(pattern) {
  if (typeof pattern !== 'string') throw regoError(CODES.evalBuiltin, 'pattern must be string');
  try {
    return buildProgram(parseRegex(pattern));
  } catch (err) {
    throw regoError(CODES.evalBuiltin, err instanceof Error ? err.message : String(err));
  }
}

function regexMatch(args) {
  const pattern = operandOf('regex.match', 1, args[0], 'string');
  const value = operandOf('regex.match', 2, args[1], 'string');
  let prog;
  try {
    prog = compileRegex(pattern);
  } catch (err) {
    throw builtinError('regex.match', err.message);
  }
  return prog.exec(value, 0) !== null;
}

function regexIsValid(args) {
  if (!isString(args[0])) return false;
  try {
    compileRegex(args[0]);
    return true;
  } catch {
    return false;
  }
}

defineBuiltin('regex.match', { fn: regexMatch });
defineBuiltin('regex.is_valid', { fn: regexIsValid });
