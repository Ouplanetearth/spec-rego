// L064-json-patch: json.patch (RFC 6902 over Rego values, sets included), json.pointer_escape.

import { operandElementError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { isObject } from '../core/value.js';
import { PATCH_NAME, applyPatchOp } from './json-patch/ops.js';

function jsonPatch(args) {
  let doc = args[0];
  const patches = operandOf(PATCH_NAME, 2, args[1], 'array');
  for (const patch of patches) {
    if (!isObject(patch)) throw operandElementError(PATCH_NAME, 2, patches, patch, 'object');
    doc = applyPatchOp(doc, patch);
  }
  return doc;
}

function jsonPointerEscape(args) {
  const s = operandOf('json.pointer_escape', 1, args[0], 'string');
  return s.replaceAll('~', '~0').replaceAll('/', '~1');
}

defineBuiltin('json.patch', { fn: jsonPatch });
defineBuiltin('json.pointer_escape', { fn: jsonPointerEscape });
