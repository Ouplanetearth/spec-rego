// L033-recursion: Recursion: rules and functions that depend on themselves, rego_recursion_error
// (DESIGN.md "Compile stages" and "Leaves").

import { children } from '../core/ast-walk.js';
import { CODES, compileErrors } from '../core/errors.js';
import { defineStage } from '../core/registry.js';
import { nodeAt } from '../core/rule-tree.js';
import { refPathText } from '../core/text.js';
import { compareStrings, isNumber, keyOf } from '../core/value.js';

const segKey = (v) => (isNumber(v) ? `n:${v.text}` : keyOf(v));
const segText = (v) => (isNumber(v) ? v.text : JSON.stringify(v));

function groundPrefix(ref) {
  const idx = ref.path.findIndex((seg) => seg.kind !== 'Scalar');
  return (idx === -1 ? ref.path : ref.path.slice(0, idx)).map((seg) => seg.value);
}

function orderedModules(modules) {
  return modules
    .map((mod, idx) => ({ mod, name: `module-${idx}.rego` }))
    .sort((a, b) => compareStrings(a.name, b.name))
    .map((e) => e.mod);
}

function collectSets(ordered, tree) {
  const sets = [];
  const seen = new Set();
  for (const mod of ordered) {
    const pkg = mod.package.path.map((s) => s.value);
    for (const rule of mod.rules) {
      const node = nodeAt(tree, [...pkg, rule.ref.head.name, ...groundPrefix(rule.ref)]);
      if (node?.rules && !seen.has(node)) {
        seen.add(node);
        sets.push({ node, path: node.path });
      }
    }
  }
  return sets;
}

function addRefEdges(ref, sets, out) {
  for (const s of sets) {
    const n = Math.min(ref.path.length, s.path.length);
    let may = false;
    const bindings = [];
    let ok = true;
    for (let i = 0; i < n; i += 1) {
      const seg = ref.path[i];
      if (seg.kind === 'Scalar') {
        if (segKey(seg.value) !== segKey(s.path[i])) {
          ok = false;
          break;
        }
      } else {
        may = true;
        if (seg.kind === 'Var') bindings.push(`${seg.name} is ${segText(s.path[i])}`);
      }
    }
    if (!ok) continue;
    const explain = may && bindings.length > 0 ? ` (${ref.text} refers to ${refPathText(s.path)} if ${bindings.join(' and ')})` : '';
    const prev = out.find((e) => e.to === s.node);
    if (prev === undefined) out.push({ to: s.node, may, explain });
    else if (prev.may && !may) {
      prev.may = false;
      prev.explain = '';
    }
  }
}

function visitRefs(node, onRef) {
  if (!node || typeof node !== 'object') return;
  if (node.kind === 'Ref' && node.head?.kind === 'Var' && node.head.name === 'data') onRef(node);
  const target = Array.isArray(node.with) && node.with.length > 0 ? { ...node, with: [] } : node;
  for (const child of children(target)) visitRefs(child, onRef);
  for (const mod of node.with ?? []) visitRefs(mod.value, onRef);
}

function walkRuleRefs(rule, onRef) {
  for (const s of rule.ref.path) visitRefs(s, onRef);
  if (rule.key) visitRefs(rule.key, onRef);
  if (rule.value) visitRefs(rule.value, onRef);
  for (const lit of rule.body) visitRefs(lit, onRef);
  if (rule.else) walkRuleRefs(rule.else, onRef);
}

function findCycleFrom(start, edgesOf) {
  const path = [start];
  const via = [];
  const onPath = new Set([start]);
  const visited = new Set();
  const stack = [{ node: start, idx: 0 }];
  while (stack.length > 0) {
    const top = stack[stack.length - 1];
    const edges = edgesOf.get(top.node) ?? [];
    if (top.idx >= edges.length) {
      stack.pop();
      visited.add(top.node);
      if (top.node !== start) {
        path.pop();
        via.pop();
        onPath.delete(top.node);
      }
      continue;
    }
    const edge = edges[top.idx];
    top.idx += 1;
    if (edge.to === start) return { cycle: [...path, start], edges: [...via, edge] };
    if (onPath.has(edge.to) || visited.has(edge.to)) continue;
    path.push(edge.to);
    via.push(edge);
    onPath.add(edge.to);
    stack.push({ node: edge.to, idx: 0 });
  }
  return null;
}

/** checkRecursion(program): the `recursion` stage: every cycle of the rule/function graph reported. */
export function checkRecursion(program) {
  const ordered = orderedModules(program.modules);
  const sets = collectSets(ordered, program.tree);
  const byNode = new Map(sets.map((s) => [s.node, s]));
  const edgesOf = new Map(sets.map((s) => [s.node, []]));
  for (const mod of ordered) {
    const pkg = mod.package.path.map((s) => s.value);
    for (const rule of mod.rules) {
      const node = nodeAt(program.tree, [...pkg, rule.ref.head.name, ...groundPrefix(rule.ref)]);
      const edges = node !== undefined ? edgesOf.get(node) : undefined;
      if (edges !== undefined) walkRuleRefs(rule, (ref) => addRefEdges(ref, sets, edges));
    }
  }
  for (const s of sets) {
    const found = findCycleFrom(s.node, edgesOf);
    if (found === null) continue;
    const mayEdge = found.edges.find((e) => e.may);
    const kind = mayEdge !== undefined ? 'may be recursive' : 'is recursive';
    const chain = found.cycle.map((n) => refPathText(byNode.get(n).path)).join(' -> ');
    throw compileErrors([{
      code: CODES.recursion,
      message: `rule ${refPathText(s.path)} ${kind}: ${chain}${mayEdge ? mayEdge.explain : ''}`,
    }]);
  }
}

defineStage('recursion', checkRecursion);
