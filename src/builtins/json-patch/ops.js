// RFC 6902 JSON Patch operations over Rego values (including RegoSet) for L064-json-patch.

import { toBigInt } from '../../core/number.js';
import { builtinError } from '../../core/operands.js';
import { arrayOf, equal, isArray, isNumber, isObject, isSet, objectOf, setOf } from '../../core/value.js';

export const PATCH_NAME = 'json.patch';
const ARRAY_INDEX_RE = /^(?:0|[1-9][0-9]*)$/;

function unescapeSegment(seg) {
  if (!seg.includes('~')) return seg;
  let out = '';
  for (let i = 0; i < seg.length; i++) {
    if (seg[i] !== '~') {
      out += seg[i];
      continue;
    }
    const next = seg[i + 1];
    if (next === '0') out += '~';
    else if (next === '1') out += '/';
    else throw builtinError(PATCH_NAME, 'invalid JSON pointer escape sequence');
    i += 1;
  }
  return out;
}

/** Parses a JSON Patch `path` or `from` value (string JSON Pointer or array of Rego values). */
export function parsePath(raw, field) {
  if (raw === undefined) throw builtinError(PATCH_NAME, `missing '${field}' parameter`);
  if (typeof raw === 'string') {
    if (raw === '') return [];
    const trimmed = raw.startsWith('/') ? raw.slice(1) : raw;
    return trimmed.split('/').map(unescapeSegment);
  }
  if (isArray(raw)) return raw;
  throw builtinError(PATCH_NAME, `invalid '${field}' parameter`);
}

function parseArrayIndex(seg, len, allowDash, allowEnd) {
  if (seg === '-') {
    if (allowDash) return len;
    throw builtinError(PATCH_NAME, "invalid array index '-'");
  }
  let idx;
  if (typeof seg === 'string') {
    if (!ARRAY_INDEX_RE.test(seg)) throw builtinError(PATCH_NAME, `invalid array index ${seg}`);
    idx = Number(seg);
  } else if (isNumber(seg)) {
    const bi = toBigInt(seg);
    if (bi === null || bi < 0n) throw builtinError(PATCH_NAME, `invalid array index ${seg.text}`);
    idx = Number(bi);
  } else {
    throw builtinError(PATCH_NAME, 'invalid array index');
  }
  const limit = allowEnd ? len : len - 1;
  if (idx < 0 || idx > limit || !Number.isSafeInteger(idx)) {
    throw builtinError(PATCH_NAME, `array index out of bounds: ${idx}`);
  }
  return idx;
}

function stepGet(cur, seg) {
  if (isObject(cur)) {
    if (!cur.has(seg)) throw builtinError(PATCH_NAME, 'path does not exist');
    return cur.get(seg);
  }
  if (isArray(cur)) return cur[parseArrayIndex(seg, cur.length, false, false)];
  if (isSet(cur)) {
    const found = cur.values().find((v) => equal(v, seg));
    if (found === undefined) throw builtinError(PATCH_NAME, 'path does not exist');
    return found;
  }
  throw builtinError(PATCH_NAME, 'path does not exist');
}

function getAt(doc, path) {
  let cur = doc;
  for (const seg of path) cur = stepGet(cur, seg);
  return cur;
}

function stepReplace(cur, seg, nextVal) {
  if (isObject(cur)) return objectOf([...cur.entries(), [seg, nextVal]]);
  if (isArray(cur)) {
    const idx = parseArrayIndex(seg, cur.length, false, false);
    const out = [...cur];
    out[idx] = nextVal;
    return arrayOf(out);
  }
  if (isSet(cur)) {
    return setOf([...cur.values().filter((v) => !equal(v, seg)), nextVal]);
  }
  throw builtinError(PATCH_NAME, 'path does not exist');
}

function applyLeaf(cur, seg, op, val) {
  if (op === 'add') return leafAdd(cur, seg, val);
  if (op === 'remove') return leafRemove(cur, seg);
  return leafReplace(cur, seg, val);
}

function leafAdd(cur, seg, val) {
  if (isObject(cur)) return objectOf([...cur.entries(), [seg, val]]);
  if (isArray(cur)) {
    const idx = parseArrayIndex(seg, cur.length, true, true);
    const out = [...cur];
    out.splice(idx, 0, val);
    return arrayOf(out);
  }
  if (isSet(cur)) {
    if (!equal(seg, val)) throw builtinError(PATCH_NAME, 'set key and value must match');
    return setOf([...cur.values(), val]);
  }
  throw builtinError(PATCH_NAME, 'cannot add to non-container');
}

function leafRemove(cur, seg) {
  if (isObject(cur)) {
    if (!cur.has(seg)) throw builtinError(PATCH_NAME, 'cannot remove nonexistent key');
    return objectOf(cur.entries().filter(([k]) => !equal(k, seg)));
  }
  if (isArray(cur)) {
    const idx = parseArrayIndex(seg, cur.length, false, false);
    const out = [...cur];
    out.splice(idx, 1);
    return arrayOf(out);
  }
  if (isSet(cur)) {
    if (!cur.has(seg)) throw builtinError(PATCH_NAME, 'cannot remove nonexistent element');
    return setOf(cur.values().filter((v) => !equal(v, seg)));
  }
  throw builtinError(PATCH_NAME, 'cannot remove from non-container');
}

function leafReplace(cur, seg, val) {
  if (isObject(cur)) {
    if (!cur.has(seg)) throw builtinError(PATCH_NAME, 'cannot replace nonexistent key');
    return objectOf([...cur.entries(), [seg, val]]);
  }
  if (isArray(cur)) {
    const idx = parseArrayIndex(seg, cur.length, false, false);
    const out = [...cur];
    out[idx] = val;
    return arrayOf(out);
  }
  if (isSet(cur)) {
    if (!cur.has(seg)) throw builtinError(PATCH_NAME, 'cannot replace nonexistent element');
    return setOf([...cur.values().filter((v) => !equal(v, seg)), val]);
  }
  throw builtinError(PATCH_NAME, 'cannot replace in non-container');
}

function mutateAt(doc, path, op, val) {
  if (path.length === 0) {
    if (op === 'remove') throw builtinError(PATCH_NAME, 'cannot remove root document');
    return val;
  }
  const trail = [];
  let cur = doc;
  for (let i = 0; i < path.length - 1; i++) {
    trail.push([cur, path[i]]);
    cur = stepGet(cur, path[i]);
  }
  let updated = applyLeaf(cur, path[path.length - 1], op, val);
  for (let i = trail.length - 1; i >= 0; i--) {
    updated = stepReplace(trail[i][0], trail[i][1], updated);
  }
  return updated;
}

function requireValue(patch) {
  if (!patch.has('value')) throw builtinError(PATCH_NAME, "missing 'value' parameter");
  return patch.get('value');
}

function isProperPrefix(prefix, path) {
  return prefix.length < path.length && prefix.every((seg, i) => equal(seg, path[i]));
}

/** Applies a single RFC 6902 operation object `patch` to Rego value `doc`. */
export function applyPatchOp(doc, patch) {
  const op = patch.get('op');
  if (op === undefined) throw builtinError(PATCH_NAME, "missing 'op' parameter");
  if (typeof op !== 'string') throw builtinError(PATCH_NAME, "'op' parameter must be string");
  const path = parsePath(patch.get('path'), 'path');

  if (op === 'add' || op === 'replace') return mutateAt(doc, path, op, requireValue(patch));
  if (op === 'remove') return mutateAt(doc, path, 'remove', undefined);
  if (op === 'test') {
    const expected = requireValue(patch);
    if (!equal(getAt(doc, path), expected)) throw builtinError(PATCH_NAME, 'test failed');
    return doc;
  }
  if (op === 'copy' || op === 'move') {
    const from = parsePath(patch.get('from'), 'from');
    const val = getAt(doc, from);
    if (op === 'copy') return mutateAt(doc, path, 'add', val);
    if (isProperPrefix(from, path)) throw builtinError(PATCH_NAME, 'cannot move into a child of itself');
    return mutateAt(mutateAt(doc, from, 'remove', undefined), path, 'add', val);
  }
  throw builtinError(PATCH_NAME, `invalid op '${op}'`);
}
