// Undefined-function and type checking passes for L035-type-check.

import { walk } from '../../core/ast-walk.js';
import { catalogueEntry } from '../../core/catalogue.js';
import { CODES, compileErrors } from '../../core/errors.js';
import { specialOf } from '../../core/registry.js';
import { nodeAt } from '../../core/rule-tree.js';
import { refPathText } from '../../core/text.js';
import { ANY, canAccept, canUnify, iterTypes, selectType } from './algebra.js';
import { bindPattern, inferTerm } from './infer.js';
import { buildTypeEnv, orderedModules } from './rules.js';

function fnText(fn) {
  if (fn.kind !== 'Ref' || fn.head.kind !== 'Var') return fn.text ?? '';
  const segs = [];
  for (const s of fn.path) {
    if (s.kind !== 'Scalar' || typeof s.value !== 'string') return fn.text ?? '';
    segs.push(s.value);
  }
  return [fn.head.name, ...segs].join('.');
}

function refDisplay(node) {
  const head = node.head.kind === 'Var' ? (node.head.text || node.head.name) : (node.head.text || '');
  const rest = node.path.map((s) => {
    if (s.kind === 'Scalar' && typeof s.value === 'string' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(s.value)) {
      return `.${s.value}`;
    }
    return `[${s.text || ''}]`;
  }).join('');
  return `${head}${rest}`;
}

function checkCallTarget(call, tree, errors, inQuery, isTop) {
  if (call.target === null) {
    errors.push({ code: CODES.type, message: `undefined function ${fnText(call.fn)}` });
    return;
  }
  if (call.target.kind === 'builtin') {
    const entry = catalogueEntry(call.target.name);
    if (entry === undefined || specialOf(call.target.name) !== undefined) return;
    if (call.args.length < entry.arity || call.args.length > entry.arity + (isTop ? 1 : 0)) {
      errors.push({ code: CODES.type, message: `${call.target.name}: arity mismatch` });
    }
    return;
  }
  const rs = nodeAt(tree, call.target.path)?.rules;
  if (!rs) return;
  const arity = (rs.rules[0] ?? rs.default)?.args?.length ?? 0;
  if (call.args.length < arity || call.args.length > arity + (isTop ? 1 : 0)) {
    const p = refPathText(call.target.path);
    errors.push({
      code: CODES.type,
      message: inQuery ? `${p}: arity mismatch` : `function ${p} has arity ${arity}, got ${call.args.length} arguments`,
    });
  }
}

export function runFunctionChecks(program) {
  const errors = [];
  const scanTerms = (roots, inQuery, topTerm = null) => {
    walk(roots.filter(Boolean), (n) => {
      if (n.kind === 'Call') checkCallTarget(n, program.tree, errors, inQuery, n === topTerm);
    });
  };
  const scanBody = (body, inQuery) => {
    for (const lit of body) {
      if (lit.kind === 'Expr') scanTerms([lit.term], inQuery, lit.term);
      else scanTerms([lit], inQuery);
    }
  };
  const scanRule = (rule) => {
    scanTerms([...rule.ref.path, rule.key, rule.value], false);
    scanBody(rule.body, false);
    if (rule.else) scanRule(rule.else);
  };
  for (const mod of orderedModules(program.modules)) for (const r of mod.rules) scanRule(r);
  scanBody(program.query, true);
  if (errors.length > 0) throw compileErrors(errors);
}

function checkRefTail(node, startVal, from, tree, env, errors) {
  let val = startVal;
  for (let j = from; j < node.path.length; j += 1) {
    const s = node.path[j];
    const next = selectType(val, inferTerm(s, tree, env), s.kind === 'Scalar' ? s.value : undefined);
    if (next === null) {
      errors.push({ code: CODES.type, message: `undefined ref: ${refDisplay(node)}` });
      return;
    }
    if (s.kind === 'Var' && env.get(s.name) === undefined) env.bind(s.name, iterTypes(val).key);
    val = next;
  }
}

function checkDataRef(node, tree, env, errors) {
  let cur = tree;
  for (let i = 0; i < node.path.length; i += 1) {
    const seg = node.path[i];
    if (seg.kind !== 'Scalar') {
      if (cur.rules !== null) checkRefTail(node, env.rules.get(cur.rules) ?? ANY, i, tree, env, errors);
      return;
    }
    const child = [...cur.children.values()].find((c) => c.key === seg.value || (seg.value?.text !== undefined && c.key?.text === seg.value.text));
    if (child === undefined) return;
    if (child.rules !== null) {
      if (child.rules.kind === 'function') {
        errors.push({ code: CODES.type, message: `function ${refPathText(child.path)} used as reference, not called` });
        return;
      }
      if (child.rules.kind === 'object' && i + 1 < node.path.length && node.path[i + 1].kind === 'Scalar') {
        const nextSeg = node.path[i + 1];
        const grand = [...child.children.values()].find((c) => c.key === nextSeg.value || (nextSeg.value?.text !== undefined && c.key?.text === nextSeg.value.text));
        if (grand !== undefined) {
          cur = child;
          continue;
        }
      }
      checkRefTail(node, env.rules.get(child.rules) ?? ANY, i + 1, tree, env, errors);
      return;
    }
    cur = child;
  }
}

function checkRefTerm(node, tree, env, errors) {
  for (const s of node.path) checkTerm(s, tree, env, errors);
  if (node.head.kind === 'Var' && node.head.name === 'data' && env.get('data') === undefined) {
    checkDataRef(node, tree, env, errors);
    return;
  }
  checkTerm(node.head, tree, env, errors);
  checkRefTail(node, inferTerm(node.head, tree, env), 0, tree, env, errors);
}

function checkArgsAndOut(label, argDecls, resDecl, callArgs, tree, env, errors) {
  for (let i = 0; i < argDecls.length && i < callArgs.length; i += 1) {
    if (!canAccept(argDecls[i], inferTerm(callArgs[i], tree, env))) {
      errors.push({ code: CODES.type, message: `${label}: invalid argument(s)` });
      return;
    }
  }
  if (callArgs.length === argDecls.length + 1) {
    const outArg = callArgs[argDecls.length];
    if (!canUnify(inferTerm(outArg, tree, env), resDecl)) {
      errors.push({ code: CODES.type, message: `${label}: invalid argument(s)` });
      return;
    }
    bindPattern(outArg, resDecl, env);
  }
}

function checkCallTypes(call, tree, env, errors, isTop) {
  for (const a of call.args) checkTerm(a, tree, env, errors);
  if (call.target === null) return;
  if (call.target.kind === 'builtin') {
    const { name } = call.target;
    if (name === 'eq' || name === 'assign') {
      checkEqOrAssign(call, name, tree, env, errors);
      return;
    }
    const entry = catalogueEntry(name);
    if (entry === undefined || specialOf(name) !== undefined) return;
    if (call.args.length < entry.arity || call.args.length > entry.arity + (isTop ? 1 : 0)) return;
    checkArgsAndOut(name, entry.decl.args, entry.decl.result, call.args, tree, env, errors);
    return;
  }
  const rs = nodeAt(tree, call.target.path)?.rules;
  const sig = rs ? env.fns.get(rs) : undefined;
  if (sig) checkArgsAndOut(refPathText(call.target.path), sig.args, sig.result, call.args, tree, env, errors);
}

function checkEqOrAssign(call, name, tree, env, errors) {
  if (call.args.length !== 2) return;
  const [a, b] = call.args;
  const ta = inferTerm(a, tree, env);
  const tb = inferTerm(b, tree, env);
  if (!canUnify(ta, tb)) {
    errors.push({ code: CODES.type, message: 'match error' });
    return;
  }
  bindPattern(a, tb, env);
  if (name === 'eq') bindPattern(b, ta, env);
}

function checkTerm(node, tree, env, errors, isTop = false) {
  if (!node || typeof node !== 'object') return;
  if (node.kind === 'Ref') checkRefTerm(node, tree, env, errors);
  else if (node.kind === 'Call') checkCallTypes(node, tree, env, errors, isTop);
  else if (node.kind === 'ArrayTerm' || node.kind === 'SetTerm') {
    for (const it of node.items) checkTerm(it, tree, env, errors);
  } else if (node.kind === 'ObjectTerm') {
    for (const [k, v] of node.entries) {
      checkTerm(k, tree, env, errors);
      checkTerm(v, tree, env, errors);
    }
  } else if (node.kind === 'ArrayCompr' || node.kind === 'SetCompr' || node.kind === 'ObjectCompr') {
    const sub = env.child();
    checkBody(node.body, tree, sub, errors);
    if (node.kind === 'ObjectCompr') {
      checkTerm(node.key, tree, sub, errors);
      checkTerm(node.value, tree, sub, errors);
    } else checkTerm(node.term, tree, sub, errors);
  } else if (node.kind === 'Template') {
    for (const p of node.parts) if (typeof p !== 'string') checkTerm(p, tree, env, errors);
  }
}

function checkLiteral(lit, tree, env, errors) {
  for (const m of lit.with ?? []) checkTerm(m.value, tree, env, errors);
  if (lit.negated) {
    checkLiteral({ ...lit, negated: false, with: [] }, tree, env.child(), errors);
    return;
  }
  if (lit.kind === 'Expr') checkTerm(lit.term, tree, env, errors, true);
  else if (lit.kind === 'SomeIn' || lit.kind === 'Every') {
    checkTerm(lit.domain, tree, env, errors);
    const sub = lit.kind === 'Every' ? env.child() : env;
    const { key, value } = iterTypes(inferTerm(lit.domain, tree, env));
    if (lit.key) bindPattern(lit.key, key, sub);
    bindPattern(lit.value, value, sub);
    if (lit.kind === 'Every') checkBody(lit.body, tree, sub, errors);
  } else if (lit.kind === 'And' || lit.kind === 'Or') {
    checkBody(lit.left, tree, env.child(), errors);
    checkBody(lit.right, tree, env.child(), errors);
  }
}

function checkBody(body, tree, env, errors) {
  for (const lit of body) checkLiteral(lit, tree, env, errors);
}

export function runTypeChecks(program) {
  const baseEnv = buildTypeEnv(program);
  const errors = [];
  const checkRule = (rule) => {
    const sub = baseEnv.child();
    if (rule.args) for (const a of rule.args) bindPattern(a, inferTerm(a, program.tree, sub), sub);
    checkBody(rule.body, program.tree, sub, errors);
    for (const s of rule.ref.path) checkTerm(s, program.tree, sub, errors);
    if (rule.key) checkTerm(rule.key, program.tree, sub, errors);
    if (rule.value) checkTerm(rule.value, program.tree, sub, errors);
    if (rule.else) checkRule(rule.else);
  };
  for (const mod of orderedModules(program.modules)) for (const r of mod.rules) checkRule(r);
  checkBody(program.query, program.tree, baseEnv.child(), errors);
  if (errors.length > 0) throw compileErrors(errors);
}
