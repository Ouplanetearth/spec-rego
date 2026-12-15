// L079-glob: glob.match with delimiters (gobwas/glob semantics) and glob.quote_meta.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const evalQuery = (modules, query, input, strict = false) => JSON.parse(rego({ modules, query, input, strict }));

test('glob.match handles wildcards, super-wildcards, and delimiters', () => {
  const mod = `package test
a := glob.match("*.github.com", ["."], "api.github.com")
b := glob.match("*.github.com", [], "api.github.com")
c := glob.match("*", [], "a.b")
d := glob.match("*", null, "a.b")
e := glob.match("a/**/b", null, "a/b")
f := glob.match("a/**/b", null, "a//b")
g := glob.match("***", ["."], "")
h := glob.match("*?*", [".", "/"], "a.b")
i := glob.match("?at", ["f"], "fat")
`;
  const [row] = evalQuery([mod], 'data.test = x');
  assert.deepEqual(row.bindings.x, {
    a: true, b: true, c: false, d: true, e: false, f: true, g: true, h: false, i: false,
  });
});

test('glob.match handles character classes, alternatives, escapes, and code points', () => {
  const mod = `package test
c1 := glob.match("[a-c]at", [], "bat")
c2 := glob.match("[!a-c]at", [], "fat")
c3 := glob.match("[!0-9]", null, "")
a1 := glob.match("{cat,[fr]at,{**/,}dog}", null, "dog")
a2 := glob.match("{[a,b],c}", null, ",")
e1 := glob.match("\\\\*", null, "*")
u1 := glob.match("?", null, "😀")
u2 := glob.match("[-a]", null, "-")
`;
  const [row] = evalQuery([mod], 'data.test = x');
  assert.deepEqual(row.bindings.x, {
    c1: true, c2: true, c3: false, a1: true, a2: true, e1: true, u1: true, u2: true,
  });
});

test('glob.quote_meta escapes glob metacharacters and round-trips', () => {
  const mod = `package test
q := glob.quote_meta("*.github.com/{a,b}[0-9]?\\\\")
rt := glob.match(glob.quote_meta("a*?[]{}\\b"), null, "a*?[]{}\\b")
`;
  const [row] = evalQuery([mod], 'data.test = x');
  assert.equal(row.bindings.x.q, '\\*.github.com/\\{a,b\\}\\[0-9\\]\\?\\\\');
  assert.equal(row.bindings.x.rt, true);
});

test('glob.match and glob.quote_meta errors', () => {
  assert.deepEqual(evalQuery([], 'glob.match("[abc", null, "a")'), []);
  assert.throws(
    () => evalQuery([], 'glob.match("[abc", null, "a")', undefined, true),
    (err) => err.code === 'eval_builtin_error',
  );
  assert.throws(
    () => evalQuery([], 'x := input.v; glob.match(x, null, "a")', '{"v":1}', true),
    (err) => err.code === 'eval_type_error' && err.message === 'glob.match: operand 1 must be string but got number',
  );
  assert.throws(
    () => evalQuery([], 'x := input.v; glob.match("*", x, "a")', '{"v":[1]}', true),
    (err) => err.code === 'eval_type_error',
  );
});
