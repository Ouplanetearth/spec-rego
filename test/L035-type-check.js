// L035-type-check: undefined functions, arity mismatches, builtin declarations, rule/function inference, refs, match errors.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

function typeErr(query, contains, modules = []) {
  assert.throws(() => rego({ modules, query }), (err) => {
    assert.equal(err.name, 'RegoError');
    assert.equal(err.code, 'rego_type_error');
    assert.ok(err.message.includes(contains), `expected "${contains}" in "${err.message}"`);
    return true;
  });
}

test('undefined functions and arity errors', () => {
  typeErr('foo(1)', 'undefined function foo');
  typeErr('data.missing.f(1)', 'undefined function data.missing.f');
  typeErr('data.t.p(1)', 'undefined function data.t.p', ['package t\np := 1']);
  typeErr('1', 'undefined function x', ['package t\np := x(1) if { x := 1 }']);
  typeErr('plus(1)', 'plus: arity mismatch');
  typeErr('x := plus(1, 2, 3)', 'plus: arity mismatch');
  typeErr('x := data.t.f(1, 2)', 'data.t.f: arity mismatch', ['package t\nf(a) := a']);
  typeErr('data.t.f(1, 2, 3)', 'data.t.f: arity mismatch', ['package t\nf(a) := a']);
  typeErr('1', 'function data.t.f has arity 1, got 2 arguments', ['package t\nf(a) := a\np := f(1, 2)']);
});

test('builtin argument and output type checking', () => {
  typeErr('plus(1, "a")', 'plus: invalid argument(s)');
  typeErr('count(123)', 'count: invalid argument(s)');
  typeErr('count([1, 2], "bad")', 'count: invalid argument(s)');
  typeErr('startswith("abc", 1)', 'startswith: invalid argument(s)');
  typeErr('sum(["a"])', 'sum: invalid argument(s)');
  typeErr('json.marshal_with_options({}, {"indent": 1})', 'json.marshal_with_options: invalid argument(s)');
});

test('inferred locals, rule values, and function return types', () => {
  typeErr('x := "hi"; x + 1', 'plus: invalid argument(s)');
  typeErr('x := count([1, 2]); startswith(x, "1")', 'startswith: invalid argument(s)');
  typeErr('data.t.f(1) + 2', 'plus: invalid argument(s)', ['package t\nf(x) := "str"']);
  typeErr('data.t.f("bad")', 'data.t.f: invalid argument(s)', ['package t\nf(1) := "one"']);
  typeErr('data.t.f("bad")', 'data.t.f: invalid argument(s)', ['package t\nf([a, b]) := a + b']);
  typeErr('data.t.f(1, "bad")', 'data.t.f: invalid argument(s)', ['package t\nf(x) := x + 1']);
  typeErr('data.t.s + 1', 'plus: invalid argument(s)', ['package t\ns contains "a"']);
  typeErr('data.t.p + 1', 'plus: invalid argument(s)', ['package t\np := "a"']);
  typeErr('data.t.obj.a + 1', 'plus: invalid argument(s)', ['package t\nobj["a"] := "x"']);
  assert.equal(
    rego({ modules: ['package t\ndefault p := 1\np := "a" if { input.flag }'], query: 'x := data.t.p + 1', input: '{"flag":false}' }),
    '[{"bindings":{"x":2},"expressions":[{"text":"x := data.t.p + 1","value":true}]}]',
  );
  assert.equal(
    rego({ modules: ['package t\ndefault f(x) := 0\nf(1) := 1'], query: 'x := data.t.f("any")' }),
    '[{"bindings":{"x":0},"expressions":[{"text":"x := data.t.f(\\"any\\")","value":true}]}]',
  );
});

test('unification match errors and undefined refs', () => {
  typeErr('x := 1; x = "a"', 'match error');
  typeErr('[1] = {"a": 1}', 'match error');
  typeErr('x := {"a": 1}; x.b', 'undefined ref: x.b');
  typeErr('x := [1, 2]; x["bad"]', 'undefined ref: x.bad');
  typeErr('x := [1, 2]; x[5]', 'undefined ref: x[5]');
  typeErr('x := "str"; x[0]', 'undefined ref: x[0]');
  typeErr('data.t.p.missing', 'undefined ref: data.t.p.missing', ['package t\np := {"a": 1}']);
  typeErr('data.t.arr.foo', 'undefined ref: data.t.arr.foo', ['package t\narr := [1, 2]']);
  typeErr('x := data.t.f', 'function data.t.f used as reference, not called', ['package t\nf(x) := x']);
});

test('positive type checking cases', () => {
  assert.equal(
    rego({ query: 'x := [1, "a"]; count(x, n)' }),
    '[{"bindings":{"n":2,"x":[1,"a"]},"expressions":[{"text":"x := [1, \\"a\\"]","value":true},{"text":"count(x, n)","value":true}]}]',
  );
  assert.equal(
    rego({ modules: ['package t\nf(x) := x + 1 if { x > 0 } else := 0'], query: 'y := data.t.f(2) + 3' }),
    '[{"bindings":{"y":6},"expressions":[{"text":"y := data.t.f(2) + 3","value":true}]}]',
  );
});
