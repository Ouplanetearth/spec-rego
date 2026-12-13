// Local type environment and term/expression type inference for L035-type-check.

import { catalogueEntry } from '../../core/catalogue.js';
import { nodeAt } from '../../core/rule-tree.js';
import {
  ANY, EMPTY_ARR, EMPTY_OBJ, EMPTY_SET, NUM_T, STR_T,
  canAccept, intersectTypes, iterTypes, scalarType, selectType, unionTypes,
} from './algebra.js';

export class TypeEnv {
  constructor(vars = new Map(), rules = new Map(), fns = new Map()) {
    this.vars = vars;
    this.rules = rules;
    this.fns = fns;
  }

  child() {
    return new TypeEnv(new Map(this.vars), this.rules, this.fns);
  }

  get(name) {
    return this.vars.get(name);
  }

  bind(name, type) {
    if (!name || name.startsWith('_$')) return;
    const prev = this.vars.get(name);
    this.vars.set(name, prev === undefined ? type : (intersectTypes(prev, type) ?? type));
  }
}

export function bindPattern(term, type, env) {
  if (!term || type === null) return;
  if (term.kind === 'Var') {
    env.bind(term.name, type);
    return;
  }
  if (term.kind === 'ArrayTerm') {
    for (let i = 0; i < term.items.length; i += 1) {
      const elem = type.kind === 'array' ? (type.static ? (type.static[i] ?? ANY) : (type.dynamic ?? ANY)) : ANY;
      bindPattern(term.items[i], elem, env);
    }
    return;
  }
  if (term.kind === 'ObjectTerm') {
    for (const [kTerm, vTerm] of term.entries) {
      const kConst = kTerm.kind === 'Scalar' ? kTerm.value : undefined;
      const kType = kTerm.kind === 'Scalar' ? scalarType(kTerm.value) : ANY;
      bindPattern(vTerm, selectType(type, kType, kConst) ?? ANY, env);
    }
  }
}

function stepRefPath(startType, path, from, tree, env) {
  let val = startType;
  for (let j = from; j < path.length; j += 1) {
    const s = path[j];
    const kt = inferTerm(s, tree, env);
    if (s.kind === 'Var' && env.get(s.name) === undefined) env.bind(s.name, iterTypes(val).key);
    val = selectType(val, kt, s.kind === 'Scalar' ? s.value : undefined) ?? ANY;
  }
  return val;
}

export function objectExtentType(node, env) {
  const fields = [];
  for (const child of node.children.values()) {
    if (child.rules?.kind === 'function') continue;
    const childT = child.rules !== null ? (env.rules.get(child.rules) ?? ANY) : objectExtentType(child, env);
    if (typeof child.key === 'string') fields.push({ key: child.key, value: childT });
  }
  return { kind: 'object', static: fields, dynamic: null };
}

function inferDataRef(node, tree, env) {
  let cur = tree;
  for (let i = 0; i < node.path.length; i += 1) {
    const seg = node.path[i];
    if (seg.kind !== 'Scalar') {
      return cur.rules !== null ? stepRefPath(env.rules.get(cur.rules) ?? ANY, node.path, i, tree, env) : ANY;
    }
    const child = [...cur.children.values()].find((c) => c.key === seg.value || (seg.value?.text !== undefined && c.key?.text === seg.value.text));
    if (child === undefined) return ANY;
    if (child.rules !== null) return stepRefPath(env.rules.get(child.rules) ?? ANY, node.path, i + 1, tree, env);
    cur = child;
  }
  return cur.rules !== null ? (env.rules.get(cur.rules) ?? ANY) : objectExtentType(cur, env);
}

function inferCall(node, tree, env) {
  if (node.target?.kind === 'builtin') {
    const { name } = node.target;
    if (name === 'minus' && node.args.length === 2) {
      const t0 = inferTerm(node.args[0], tree, env);
      const t1 = inferTerm(node.args[1], tree, env);
      if (!canAccept({ kind: 'set', of: ANY }, t0) && !canAccept({ kind: 'set', of: ANY }, t1)) return NUM_T;
      if (!canAccept(NUM_T, t0)) return t0;
    }
    return catalogueEntry(name)?.decl.result ?? ANY;
  }
  if (node.target?.kind === 'function') {
    const rs = nodeAt(tree, node.target.path)?.rules;
    const sig = rs ? env.fns.get(rs) : undefined;
    return sig?.result ?? ANY;
  }
  return ANY;
}

export function buildObjectType(statics, dynKey, dynVal) {
  const fields = [...statics.entries()].map(([key, value]) => ({ key, value }));
  return { kind: 'object', static: fields.length > 0 ? fields : null, dynamic: dynKey ? { key: dynKey, value: dynVal } : null };
}

function inferObjectTerm(node, tree, env) {
  if (node.entries.length === 0) return EMPTY_OBJ;
  const statics = new Map();
  let dynKey = null;
  let dynVal = null;
  for (const [kTerm, vTerm] of node.entries) {
    const vt = inferTerm(vTerm, tree, env);
    if (kTerm.kind === 'Scalar' && typeof kTerm.value === 'string') {
      const prev = statics.get(kTerm.value);
      statics.set(kTerm.value, prev ? unionTypes([prev, vt]) : vt);
    } else {
      const kt = inferTerm(kTerm, tree, env);
      dynKey = dynKey ? unionTypes([dynKey, kt]) : kt;
      dynVal = dynVal ? unionTypes([dynVal, vt]) : vt;
    }
  }
  return buildObjectType(statics, dynKey, dynVal);
}

function inferCompr(node, tree, env) {
  const sub = env.child();
  inferBody(node.body, tree, sub);
  if (node.kind === 'ArrayCompr') return { kind: 'array', static: null, dynamic: inferTerm(node.term, tree, sub) };
  if (node.kind === 'SetCompr') return { kind: 'set', of: inferTerm(node.term, tree, sub) };
  return { kind: 'object', static: null, dynamic: { key: inferTerm(node.key, tree, sub), value: inferTerm(node.value, tree, sub) } };
}

export function inferTerm(node, tree, env) {
  if (!node || typeof node !== 'object') return ANY;
  if (node.kind === 'Scalar') return scalarType(node.value);
  if (node.kind === 'Var') return env.get(node.name) ?? ANY;
  if (node.kind === 'Template') return STR_T;
  if (node.kind === 'ArrayTerm') {
    return node.items.length === 0 ? EMPTY_ARR : { kind: 'array', static: node.items.map((it) => inferTerm(it, tree, env)), dynamic: null };
  }
  if (node.kind === 'SetTerm') {
    return node.items.length === 0 ? EMPTY_SET : { kind: 'set', of: unionTypes(node.items.map((it) => inferTerm(it, tree, env))) ?? ANY };
  }
  if (node.kind === 'ObjectTerm') return inferObjectTerm(node, tree, env);
  if (node.kind === 'ArrayCompr' || node.kind === 'SetCompr' || node.kind === 'ObjectCompr') return inferCompr(node, tree, env);
  if (node.kind === 'Call') return inferCall(node, tree, env);
  if (node.kind === 'Ref') {
    if (node.head.kind === 'Var' && node.head.name === 'data' && env.get('data') === undefined) {
      return inferDataRef(node, tree, env);
    }
    return stepRefPath(inferTerm(node.head, tree, env), node.path, 0, tree, env);
  }
  return ANY;
}

export function inferLiteral(lit, tree, env) {
  if (lit.negated) {
    inferLiteral({ ...lit, negated: false }, tree, env.child());
    return;
  }
  if (lit.kind === 'Expr') {
    const t = lit.term;
    if (t.kind === 'Call' && t.target?.kind === 'builtin') {
      const { name } = t.target;
      if (name === 'assign' && t.args.length === 2) bindPattern(t.args[0], inferTerm(t.args[1], tree, env), env);
      else if (name === 'eq' && t.args.length === 2) {
        const ta = inferTerm(t.args[0], tree, env);
        const tb = inferTerm(t.args[1], tree, env);
        bindPattern(t.args[0], tb, env);
        bindPattern(t.args[1], ta, env);
      } else {
        const entry = catalogueEntry(name);
        if (entry && t.args.length === entry.arity + 1) bindPattern(t.args[entry.arity], entry.decl.result, env);
      }
    } else if (t.kind === 'Call' && t.target?.kind === 'function') {
      const rs = nodeAt(tree, t.target.path)?.rules;
      const sig = rs ? env.fns.get(rs) : undefined;
      if (sig && t.args.length === sig.args.length + 1) bindPattern(t.args[sig.args.length], sig.result, env);
    } else {
      inferTerm(t, tree, env);
    }
  } else if (lit.kind === 'SomeIn') {
    const { key, value } = iterTypes(inferTerm(lit.domain, tree, env));
    if (lit.key) bindPattern(lit.key, key, env);
    bindPattern(lit.value, value, env);
  }
}

export function inferBody(body, tree, env) {
  for (const lit of body) inferLiteral(lit, tree, env);
}
