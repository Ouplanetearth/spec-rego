// L034-rule-conflicts: Rule conflicts at compile time: rule kinds mixed on one path, several defaults,
// arities that differ, and nested paths under complete/set/function rules (DESIGN.md "Compile stages").

import { onStageError } from '../core/compile.js';
import { CODES, compileErrors } from '../core/errors.js';
import { defineStage } from '../core/registry.js';
import { nodeAt } from '../core/rule-tree.js';
import { refPathText } from '../core/text.js';
import { compareStrings } from '../core/value.js';

function orderedModules(modules) {
  return modules
    .map((mod, idx) => ({ mod, name: `module-${idx}.rego` }))
    .sort((a, b) => compareStrings(a.name, b.name))
    .map((e) => e.mod);
}

function groundPrefix(ref) {
  const idx = ref.path.findIndex((seg) => seg.kind !== 'Scalar');
  return (idx === -1 ? ref.path : ref.path.slice(0, idx)).map((seg) => seg.value);
}

function conflictPath(rs) {
  const base = refPathText(rs.path);
  if (rs.kinds.has('object')) {
    for (const rule of rs.rules) {
      const seg = rule.ref.path.find((s) => s.kind === 'Var');
      if (seg !== undefined) return `${base}[${seg.name}]`;
    }
  }
  return base;
}

function firstDescendantRule(node, onlyKind = null) {
  for (const child of node.children.values()) {
    if (child.rules !== null && (onlyKind === null || child.rules.kind === onlyKind)) return child.rules;
    const deeper = firstDescendantRule(child, onlyKind);
    if (deeper !== null) return deeper;
  }
  return null;
}

function checkNodeConflict(node, errors) {
  const rs = node.rules;
  if (rs.defaults.length > 1) {
    errors.push({ code: CODES.type, message: `multiple default rules ${refPathText(rs.path)} found` });
    return;
  }
  if (rs.defaults.length === 1 && ![...rs.kinds].every((k) => k === 'complete' || k === 'function')) {
    errors.push({ code: CODES.type, message: `conflicting rules ${conflictPath(rs)} found` });
    return;
  }
  if (rs.kinds.size > 1) {
    errors.push({ code: CODES.type, message: `conflicting rules ${conflictPath(rs)} found` });
    return;
  }
  if (rs.kinds.has('function')) {
    const all = [...rs.rules, ...rs.defaults];
    const arity = all[0]?.args?.length ?? 0;
    if (all.some((r) => (r.args?.length ?? 0) !== arity)) {
      errors.push({ code: CODES.type, message: `conflicting rules ${refPathText(rs.path)} found` });
      return;
    }
  }
  const allowsNested = rs.kind === 'object' || rs.kind === 'ref';
  const badChild = allowsNested ? firstDescendantRule(node, 'function') : firstDescendantRule(node);
  if (badChild !== null) {
    errors.push({ code: CODES.type, message: `conflicting rules ${refPathText(badChild.path)} found` });
  }
}

/** checkRuleConflicts(program): the `conflicts` stage: conflicting rule definitions reported. */
export function checkRuleConflicts(program) {
  if (!program.tree) return;
  const seen = new Set();
  const errors = [];
  for (const mod of orderedModules(program.modules)) {
    const pkg = mod.package.path.map((s) => s.value);
    for (const rule of mod.rules) {
      const node = nodeAt(program.tree, [...pkg, rule.ref.head.name, ...groundPrefix(rule.ref)]);
      if (node?.rules && !seen.has(node)) {
        seen.add(node);
        checkNodeConflict(node, errors);
        if (errors.length > 0) throw compileErrors(errors);
      }
    }
  }
}

defineStage('conflicts', checkRuleConflicts);

const LATER_CODES = new Set([CODES.type, CODES.unsafeVar, CODES.recursion]);

onStageError((stage, error, program) => {
  if (stage === 'modules' && LATER_CODES.has(error?.code) && program.tree !== null) {
    checkRuleConflicts(program);
  }
  return false;
});
