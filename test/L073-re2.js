// L073-re2: Go RE2 engine, syntax, leftmost-first matching, regex.match, regex.is_valid, compileRegex.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileRegex } from '../src/builtins/re2.js';
import { rego } from '../src/index.js';

const evalQuery = (modules, query, input, strict = false, data = undefined) =>
  JSON.parse(rego({ modules, query, input, strict, data }));

test('regex.is_valid validates Go RE2 syntax and rejects Perl-only syntax', () => {
  const mod = `package test
v_ok := [
  regex.is_valid(".+"),
  regex.is_valid("(?i)abc|def"),
  regex.is_valid("(?P<name>[[:alpha:]]+)"),
  regex.is_valid("{foo}"),
  regex.is_valid("\\\\Qa.b*\\\\E"),
  regex.is_valid("\\\\p{Latin}+"),
  regex.is_valid("(a|)"),
]
v_bad := [
  regex.is_valid("++"),
  regex.is_valid("a**"),
  regex.is_valid("(?=a)"),
  regex.is_valid("(a)\\\\1"),
  regex.is_valid("a{2,1}"),
  regex.is_valid("a{1001}"),
  regex.is_valid("[z-a]"),
  regex.is_valid("(?<name>a)"),
  regex.is_valid(data.num),
]
`;
  const [row] = evalQuery([mod], 'data.test = x', undefined, false, '{"num": 10}');
  assert.deepEqual(row.bindings.x.v_ok, [true, true, true, true, true, true, true]);
  assert.equal(row.bindings.x.v_bad.every((v) => v === false), true);
});

test('regex.match handles Go anchors, flags, POSIX classes, and Unicode', () => {
  const mod = `package test
m_exact := regex.match("^[a-z]+\\\\[[0-9]+\\\\]$", "foo[1]")
m_nl_nom := regex.match("^foo$", "foo\\n")
m_nl_m := regex.match("(?m)^foo$", "foo\\nbar")
m_dot_nos := regex.match("a.b", "a\\nb")
m_dot_s := regex.match("(?s)a.b", "a\\nb")
m_ci := regex.match("(?i)[a-z]+", "AbC")
m_ci_range := regex.match("(?i)[Z-a]", "z")
m_posix := regex.match("^[[:xdigit:]]+$", "deadBEEF")
m_uni := regex.match("^\\\\p{Greek}+$", "αβγ")
m_word := regex.match("\\\\bfoo\\\\b", "a foo b")
m_quote := regex.match("\\\\Q[a+b]\\\\E", "[a+b]")
`;
  const [row] = evalQuery([mod], 'data.test = x');
  assert.deepEqual(row.bindings.x, {
    m_exact: true,
    m_nl_nom: false,
    m_nl_m: true,
    m_dot_nos: false,
    m_dot_s: true,
    m_ci: true,
    m_ci_range: true,
    m_posix: true,
    m_uni: true,
    m_word: true,
    m_quote: true,
  });
});

test('compileRegex leftmost-first captures, ungreedy flag, and named groups', () => {
  const p1 = compileRegex('(a|ab)');
  const m1 = p1.exec('ab', 0);
  assert.equal(m1[0], 'a');
  assert.equal(m1.index, 0);
  assert.equal(m1.end, 1);

  const p2 = compileRegex('(ab|a)');
  assert.equal(p2.exec('ab', 0)[0], 'ab');

  const p3 = compileRegex('(?U)(a+)(b*)');
  const m3 = p3.exec('aaabbb', 0);
  assert.equal(m3[1], 'a');
  assert.equal(m3[2], '');

  const p4 = compileRegex('(?P<word>\\w+)-(\\d+)');
  const m4 = p4.exec('xx abc-42 yy', 0);
  assert.equal(m4[0], 'abc-42');
  assert.equal(m4[1], 'abc');
  assert.equal(m4[2], '42');
  assert.deepEqual({ ...m4.groups }, { word: 'abc' });

  const p5 = compileRegex('^a');
  assert.equal(p5.exec('aa', 1), null);
});

test('regex.match error handling in non-strict and strict modes', () => {
  assert.deepEqual(evalQuery([], 'regex.match("$^[[[", "something")'), []);
  assert.throws(
    () => evalQuery([], 'regex.match("$^[[[", "something")', undefined, true),
    (err) => err.code === 'eval_builtin_error' && err.message.startsWith('regex.match: error parsing regexp:'),
  );
  assert.throws(
    () => evalQuery([], 'x := input.v; regex.match(x, "a")', '{"v":123}', true),
    (err) => err.code === 'eval_type_error' && err.message === 'regex.match: operand 1 must be string but got number',
  );
});
