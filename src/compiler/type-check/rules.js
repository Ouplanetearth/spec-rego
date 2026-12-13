// Rule and function signature fixpoint inference for L035-type-check.

import { nodeAt } from '../../core/rule-tree.js';
import { compareStrings } from '../../core/value.js';
import { ANY, BOOL_T, equalTypes, unionTypes } from './algebra.js';
import { TypeEnv, bindPattern, buildObjectType, inferBody, inferTerm, objectExtentType } from './infer.js';

function collectRuleSets(node, out) {
  if (node.rules !== null) out.push(node.rules);
  for (const child of node.children.values()) collectRuleSets(child, out);
}

function inferRuleValue(rule, tree, env) {
  const sub = env.child();
  if (rule.args) for (const a of rule.args) bindPattern(a, inferTerm(a, tree, sub), sub);
  inferBody(rule.body, tree, sub);
  const own = rule.value === null ? BOOL_T : inferTerm(rule.value, tree, sub);
  return rule.else ? unionTypes([own, inferRuleValue(rule.else, tree, env)]) : own;
}

function inferPartialObjectType(rs, tree, env) {
  const statics = new Map();
  let dynKey = null;
  let dynVal = null;
  const addStatic = (k, vt) => {
    const prev = statics.get(k);
    statics.set(k, prev ? unionTypes([prev, vt]) : vt);
  };
  for (const rule of rs.rules) {
    const sub = env.child();
    inferBody(rule.body, tree, sub);
    const vt = rule.value === null ? BOOL_T : inferTerm(rule.value, tree, sub);
    if (rule.key?.kind === 'Scalar' && typeof rule.key.value === 'string') addStatic(rule.key.value, vt);
    else {
      const kt = inferTerm(rule.key, tree, sub);
      dynKey = dynKey ? unionTypes([dynKey, kt]) : kt;
      dynVal = dynVal ? unionTypes([dynVal, vt]) : vt;
    }
  }
  const treeNode = nodeAt(tree, rs.path);
  if (treeNode !== undefined) {
    for (const child of treeNode.children.values()) {
      if (child.rules?.kind === 'function') continue;
      const cv = child.rules !== null ? (env.rules.get(child.rules) ?? ANY) : objectExtentType(child, env);
      if (typeof child.key === 'string') addStatic(child.key, cv);
    }
  }
  return buildObjectType(statics, dynKey, dynVal);
}

function inferOneRuleSet(rs, tree, env) {
  if (rs.kind === 'function') {
    const all = [...rs.rules, ...(rs.default ? [rs.default] : [])];
    const arity = all[0]?.args?.length ?? 0;
    const args = Array.from({ length: arity }, (_, i) => unionTypes(all.map((r) => inferTerm(r.args[i], tree, env))) ?? ANY);
    return { kind: 'fn', sig: { args, result: unionTypes(all.map((r) => inferRuleValue(r, tree, env))) ?? ANY } };
  }
  if (rs.kind === 'set') {
    const elems = rs.rules.map((r) => {
      const sub = env.child();
      inferBody(r.body, tree, sub);
      return inferTerm(r.key, tree, sub);
    });
    return { kind: 'rule', type: { kind: 'set', of: unionTypes(elems) ?? ANY } };
  }
  if (rs.kind === 'object') return { kind: 'rule', type: inferPartialObjectType(rs, tree, env) };
  if (rs.kind === 'complete') {
    const all = [...rs.rules, ...(rs.default ? [rs.default] : [])];
    return { kind: 'rule', type: unionTypes(all.map((r) => inferRuleValue(r, tree, env))) ?? ANY };
  }
  return { kind: 'rule', type: ANY };
}

export function buildTypeEnv(program) {
  const sets = [];
  collectRuleSets(program.tree, sets);
  const env = new TypeEnv();
  for (const rs of sets) {
    if (rs.kind === 'function') {
      const arity = (rs.rules[0] ?? rs.default)?.args?.length ?? 0;
      env.fns.set(rs, { args: Array(arity).fill(ANY), result: ANY });
    } else env.rules.set(rs, ANY);
  }
  for (let pass = 0; pass < 6; pass += 1) {
    let changed = false;
    for (const rs of sets) {
      const res = inferOneRuleSet(rs, program.tree, env);
      if (res.kind === 'fn') {
        const prev = env.fns.get(rs);
        if (!equalTypes(prev.result, res.sig.result) || prev.args.some((a, i) => !equalTypes(a, res.sig.args[i]))) {
          env.fns.set(rs, res.sig);
          changed = true;
        }
      } else if (!equalTypes(env.rules.get(rs), res.type)) {
        env.rules.set(rs, res.type);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return env;
}

export function orderedModules(modules) {
  return modules
    .map((mod, idx) => ({ mod, name: `module-${idx}.rego` }))
    .sort((a, b) => compareStrings(a.name, b.name))
    .map((e) => e.mod);
}
