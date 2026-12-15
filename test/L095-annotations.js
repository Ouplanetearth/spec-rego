// L095-annotations: METADATA comment blocks, YAML parsing, scopes, placement, and compile errors.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseAnnotations } from '../src/compiler/annotations.js';
import { rego } from '../src/index.js';
import { parseModule } from '../src/parser/parser.js';

function compileOnly(modules) {
  const parsed = modules.map((src, i) => parseModule(src, i));
  const program = { modules: parsed, query: [], tree: null };
  parseAnnotations(program);
  return program;
}

test('parses and attaches package, document, and rule METADATA blocks', () => {
  const src1 = `# METADATA
# description: Package docs
# organizations:
# - Acme Corp
package testing

# METADATA
# scope: document
# title: Doc title
# authors:
# - Alice <alice@example.com>
# - Bob
# related_resources:
# - https://example.com/spec
# - ref: https://example.com/guide
#   description: Guide
# custom:
#   tier: gold
p := 1 if { false }

# METADATA
# title: Rule title
# entrypoint: true
p := 2
`;
  const prog = compileOnly([src1]);
  assert.deepEqual(prog.modules[0].package.annotations[0], {
    description: 'Package docs',
    organizations: ['Acme Corp'],
    scope: 'package',
  });
  assert.deepEqual(prog.modules[0].rules[0].annotations[0], {
    scope: 'document',
    title: 'Doc title',
    authors: [{ name: 'Alice', email: 'alice@example.com' }, { name: 'Bob' }],
    related_resources: [
      { ref: 'https://example.com/spec' },
      { ref: 'https://example.com/guide', description: 'Guide' },
    ],
    custom: { tier: 'gold' },
  });
  assert.deepEqual(prog.modules[0].rules[1].annotations[0], {
    title: 'Rule title',
    entrypoint: true,
    scope: 'rule',
  });
});

test('supports block scalars, flow collections, and single-quoted YAML', () => {
  const src = `# METADATA
# title: 'It''s valid'
# description: |
#   line one
#   line two
# custom: {a: [1, 2], flag: true}
package t

p := 1
`;
  const prog = compileOnly([src]);
  const ann = prog.modules[0].package.annotations[0];
  assert.equal(ann.title, "It's valid");
  assert.equal(ann.description, 'line one\nline two\n');
  assert.deepEqual(ann.custom, { a: [1, 2], flag: true });
});

test('rejects invalid placement, scope mismatches, and duplicate scopes', () => {
  const badCases = [
    '# METADATA\n# title: detached\n\npackage t\np := 1\n',
    'package t\n\n# METADATA\n# title: on import\nimport rego.v1\np := 1\n',
    'package t\np := 1 if {\n# METADATA\n# title: inside body\ntrue\n}\n',
    '# METADATA\n# scope: rule\npackage t\np := 1\n',
    'package t\n# METADATA\n# scope: package\np := 1\n',
    'package t\n# METADATA\n# scope: unknown\np := 1\n',
    'package t\n# METADATA\n# bad_key: 1\np := 1\n',
    'package t\n# METADATA\n# title: a\n# title: b\np := 1\n',
    'package t\n# METADATA\n# scope: document\np := 1 if { false }\n# METADATA\n# scope: document\np := 2\n',
    'package t\n# METADATA\n# title: a\n# METADATA\n# title: b\np := 1\n',
  ];
  for (const c of badCases) {
    const mods = Array.isArray(c) ? c : [c];
    assert.throws(
      () => rego({ modules: mods, query: 'data.t.p' }),
      (err) => err.code === 'rego_compile_error',
    );
  }
  assert.throws(
    () => rego({
      modules: ['# METADATA\n# title: a\npackage t\n', '# METADATA\n# title: b\npackage t\np := 1\n'],
      query: 'data.t.p',
    }),
    (err) => err.code === 'rego_compile_error',
  );
});

test('end-to-end query compiles cleanly with valid METADATA blocks', () => {
  const mod = `# METADATA
# description: Test suite
package t

# METADATA
# title: Answer
p := 42
`;
  assert.equal(rego({ modules: [mod], query: 'data.t.p = x' }), '[{"bindings":{"x":42},"expressions":[{"text":"data.t.p = x","value":true}]}]');
});
