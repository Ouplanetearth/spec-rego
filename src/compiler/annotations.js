// L095-annotations: METADATA comment blocks: their YAML, scopes and placement, the annotation errors.

import { CODES, compileErrors } from '../core/errors.js';
import { defineStage } from '../core/registry.js';
import { keyOf } from '../core/value.js';
import { scanModuleMetadata } from './annotations/blocks.js';
import { buildAnnotation } from './annotations/schema.js';
import { parseYamlObject } from './annotations/yaml.js';

const PACKAGE_SCOPES = new Set(['package', 'subpackages']);
const RULE_SCOPES = new Set(['rule', 'document']);

function pathKey(segs) {
  return segs.map((s) => (typeof s === 'string' ? `s:${s}` : keyOf(s))).join('/');
}

function ruleGroundPath(pkgPath, rule) {
  const out = [...pkgPath, rule.ref.head.name];
  for (const seg of rule.ref.path) {
    if (seg.kind !== 'Scalar') break;
    out.push(seg.value);
  }
  return out;
}

function attachNonEnumerable(node, list) {
  if (node === null || typeof node !== 'object') return;
  const existing = Object.hasOwn(node, 'annotations') ? node.annotations : [];
  const merged = Object.freeze([...existing, ...list]);
  Object.defineProperty(node, 'annotations', { value: merged, enumerable: false, configurable: true });
}

function validateScope(ann, targetKind) {
  if (targetKind === 'package' && !PACKAGE_SCOPES.has(ann.scope)) {
    throw new Error(`annotation scope '${ann.scope}' cannot be applied to package`);
  }
  if (targetKind === 'rule' && !RULE_SCOPES.has(ann.scope)) {
    throw new Error(`annotation scope '${ann.scope}' cannot be applied to rule`);
  }
}

function recordAnnotation(index, pkgPath, block, ann) {
  if (block.target.kind === 'package') {
    const pk = pathKey(pkgPath);
    const map = ann.scope === 'package' ? index.byPackage : index.bySubpackages;
    if (map.has(pk)) throw new Error(`multiple ${ann.scope}-scoped annotations on package`);
    map.set(pk, { path: ['data', ...pkgPath], annotations: ann });
    return;
  }
  const rule = block.target.rule;
  const rPath = ruleGroundPath(pkgPath, rule);
  if (ann.scope === 'document') {
    const rk = pathKey(rPath);
    if (index.byDocument.has(rk)) throw new Error('multiple document-scoped annotations on same rule');
    index.byDocument.set(rk, { path: ['data', ...rPath], annotations: ann });
  } else {
    index.byRule.set(rule, ann);
  }
}

function processModule(mod, index, errors) {
  const pkgPath = mod.package.path.map((s) => s.value);
  let blocks;
  try {
    blocks = scanModuleMetadata(mod);
  } catch (err) {
    errors.push({ code: CODES.compile, message: err instanceof Error ? err.message : String(err) });
    return;
  }
  for (const block of blocks) {
    try {
      const raw = parseYamlObject(block.yaml);
      const defaultScope = block.target.kind === 'package' ? 'package' : 'rule';
      const ann = buildAnnotation(raw, defaultScope);
      validateScope(ann, block.target.kind);
      recordAnnotation(index, pkgPath, block, ann);
      attachNonEnumerable(block.target.kind === 'package' ? mod.package : block.target.rule, [ann]);
      index.all.push({ path: block.target.kind === 'package' ? pkgPath : ruleGroundPath(pkgPath, block.target.rule), annotations: ann });
    } catch (err) {
      errors.push({ code: CODES.compile, message: err instanceof Error ? err.message : String(err) });
    }
  }
}

/** The `annotations` stage: parses METADATA comment blocks and attaches them to `program`. */
export function parseAnnotations(program) {
  const index = {
    byRule: new Map(),
    byDocument: new Map(),
    byPackage: new Map(),
    bySubpackages: new Map(),
    all: [],
  };
  const errors = [];
  const ordered = program.modules
    .map((mod, idx) => ({ mod, name: `module-${idx}.rego` }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((entry) => entry.mod);
  for (const mod of ordered) processModule(mod, index, errors);
  if (errors.length > 0) throw compileErrors(errors);
  program.annotations = index;
}

defineStage('annotations', parseAnnotations);
