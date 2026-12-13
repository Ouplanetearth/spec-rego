// L019-virtual-docs: Virtual documents: a ref that stops above rules (a package as an object),
// variables in refs over the rule tree, dynamic dispatch (DESIGN.md "Rules and documents").

import { writtenKey } from '../compiler/modules.js';
import { CODES, regoError } from '../core/errors.js';
import { evaluate, intercept } from '../core/eval.js';
import { defineHook, hookOf, ruleOf } from '../core/registry.js';
import { compare, equal, isObject, keyOf, objectOf } from '../core/value.js';
import { baseStep, valueStep, walkWithStep } from './eval/lookup.js';
import { mergeDocs, ruleSetValue } from './eval/rules.js';

const CONFLICT_MSG = 'object keys must be unique';

function evalRuleSetVal(rs, ctx) {
  if (rs.kind === 'function') return undefined;
  if (rs.kind === 'object') {
    if (ctx.cache.has(rs)) return ctx.cache.get(rs);
    const val = ruleOf('object').value(rs, ctx);
    ctx.cache.set(rs, val);
    return val;
  }
  return ruleSetValue(rs, ctx);
}

function nodeDoc(node, ctx) {
  if (node.rules !== null) return evalRuleSetVal(node.rules, ctx);
  return extent(node, ctx);
}

/** The extent of a rule-tree node: an object of every child's document (functions omitted). */
export function extent(node, ctx) {
  const pairs = [];
  for (const child of node.children.values()) {
    if (child.rules?.kind === 'function') continue;
    const v = nodeDoc(child, ctx);
    if (v !== undefined) pairs.push([child.key, v]);
  }
  return objectOf(pairs);
}

defineHook('extent', extent);

function mergeNodeDoc(base, node, ctx) {
  const merge = hookOf('merge');
  if (typeof merge === 'function') {
    try {
      const res = merge(base, node, ctx);
      if (res !== undefined) return res;
    } catch (err) {
      if (err?.code !== CODES.notImplemented) throw err;
    }
  }
  return mergeDocs(base, node, ctx);
}

function* stepObjectKey(node, base, path, idx, key, env) {
  const val = ruleOf('object').lookup(node.rules, key, env.ctx);
  const child = node.children.get(writtenKey(key));
  if (val === undefined) {
    yield* walkDataVirtual(path, idx + 1, child, base !== undefined ? baseStep(base, key) : undefined, env);
    return;
  }
  const cv = child !== undefined ? nodeDoc(child, env.ctx) : undefined;
  if (cv !== undefined && !equal(val, cv)) throw regoError(CODES.evalConflict, CONFLICT_MSG);
  yield* walkWithStep(val, path, idx + 1, env, valueStep);
}

function* walkObjectRule(node, base, path, idx, env) {
  const seg = path[idx];
  if (seg.kind === 'Var' && !env.isBound(seg.name)) {
    const rv = evalRuleSetVal(node.rules, env.ctx);
    if (rv !== undefined) yield* walkWithStep(rv, path, idx, env, valueStep);
    return;
  }
  for (const [k, e] of evaluate(seg, env)) yield* stepObjectKey(node, base, path, idx, k, e);
}

function* walkUnboundPackage(node, base, path, idx, env) {
  const seg = path[idx];
  const seen = new Set();
  const children = [...node.children.values()].sort((a, b) => compare(a.key, b.key));
  for (const child of children) {
    if (child.rules?.kind === 'function') continue;
    seen.add(keyOf(child.key));
    const baseChild = base !== undefined ? baseStep(base, child.key) : undefined;
    yield* walkDataVirtual(path, idx + 1, child, baseChild, env.bind(seg.name, child.key));
  }
  if (isObject(base) && base.size > 0) {
    for (const [bk, bv] of base.entries()) {
      if (seen.has(keyOf(bk))) continue;
      yield* walkWithStep(bv, path, idx + 1, env.bind(seg.name, bk), baseStep);
    }
  }
}

function* walkDataVirtual(path, idx, node, base, env) {
  if (node === undefined) {
    yield* walkWithStep(base, path, idx, env, baseStep);
    return;
  }
  if (idx === path.length) {
    if (node.rules !== null) {
      const rv = evalRuleSetVal(node.rules, env.ctx);
      if (rv !== undefined) yield [rv, env];
      return;
    }
    const hasBase = base !== undefined && (!isObject(base) || base.size > 0);
    yield [hasBase ? mergeNodeDoc(base, node, env.ctx) : extent(node, env.ctx), env];
    return;
  }
  if (node.rules !== null) {
    if (node.rules.kind === 'object') {
      yield* walkObjectRule(node, base, path, idx, env);
      return;
    }
    const rv = evalRuleSetVal(node.rules, env.ctx);
    if (rv !== undefined) yield* walkWithStep(rv, path, idx, env, valueStep);
    return;
  }
  const seg = path[idx];
  if (seg.kind === 'Var' && !env.isBound(seg.name)) {
    yield* walkUnboundPackage(node, base, path, idx, env);
    return;
  }
  for (const [k, e] of evaluate(seg, env)) {
    const child = node.children.get(writtenKey(k));
    const baseChild = base !== undefined ? baseStep(base, k) : undefined;
    yield* walkDataVirtual(path, idx + 1, child, baseChild, e);
  }
}

intercept('node', 'Ref', (node, env, next) => {
  if (node.head.kind === 'Var' && node.head.name === 'data' && !env.isBound('data')) {
    return walkDataVirtual(node.path, 0, env.ctx.program.tree, env.ctx.data, env);
  }
  return next();
});
