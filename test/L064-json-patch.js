// L064-json-patch: json.patch (RFC 6902 over Rego values, sets included) and json.pointer_escape.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const evalQuery = (modules, query, input, strict = false) => JSON.parse(rego({ modules, query, input, strict }));

test('json.pointer_escape escapes ~ and / once in code point order', () => {
  const mod = `package test
a := json.pointer_escape("")
b := json.pointer_escape("abc")
c := json.pointer_escape("a/b")
d := json.pointer_escape("a~b")
e := json.pointer_escape("~/")
f := json.pointer_escape("~1")
g := json.pointer_escape("é/日本")
`;
  const [row] = evalQuery([mod], 'data.test = x');
  assert.deepEqual(row.bindings.x, {
    a: '', b: 'abc', c: 'a~1b', d: 'a~0b', e: '~0~1', f: '~01', g: 'é~1日本',
  });
});

test('json.patch RFC 6902 add, remove, replace, move, copy, test', () => {
  const mod = `package test
add_obj := json.patch({"a": 1}, [{"op": "add", "path": "/b", "value": 2}])
add_arr := json.patch([1, 3], [{"op": "add", "path": "/1", "value": 2}, {"op": "add", "path": "/-", "value": 4}])
rm_obj := json.patch({"a": 1, "b": 2}, [{"op": "remove", "path": "/a"}])
rep_root := json.patch({"a": 1}, [{"op": "replace", "path": "", "value": [1, 2]}])
mv_arr := json.patch(["a", "b", "c", "d"], [{"op": "move", "from": "/1", "path": "/3"}])
cp_obj := json.patch({"a": {"x": 1}}, [{"op": "copy", "from": "/a", "path": "/b"}])
tst_ok := json.patch({"a": 1.0, "/": 9, "~1": 10}, [{"op": "test", "path": "/a", "value": 1}, {"op": "test", "path": "/~01", "value": 10}])
`;
  const [row] = evalQuery([mod], 'data.test = x');
  assert.deepEqual(row.bindings.x, {
    add_obj: { a: 1, b: 2 },
    add_arr: [1, 2, 3, 4],
    rm_obj: { b: 2 },
    rep_root: [1, 2],
    mv_arr: ['a', 'c', 'd', 'b'],
    cp_obj: { a: { x: 1 }, b: { x: 1 } },
    tst_ok: { a: 1, '/': 9, '~1': 10 },
  });
});

test('json.patch supports Rego sets and array paths', () => {
  const mod = `package test
s_add := json.patch({"foo": {"a", "b"}}, [{"op": "add", "path": "foo/c", "value": "c"}])
s_rm := json.patch({"foo": {"a", "b", "c"}}, [{"op": "remove", "path": "foo/b"}])
s_mv := json.patch({"foo": {"a", "b"}, "bar": {"c"}}, [{"op": "move", "from": "foo/a", "path": "bar/a"}])
s_nested := json.patch({[1]}, [{"op": "add", "path": [[1], 1], "value": 2}])
s_rep := json.patch({"s": {"a", "b"}}, [{"op": "replace", "path": "s/a", "value": "z"}])
s_bad := json.patch({"foo": {"a"}}, [{"op": "add", "path": "foo/b", "value": "c"}])
`;
  const [row] = evalQuery([mod], 'data.test = x');
  assert.deepEqual(row.bindings.x, {
    s_add: { foo: ['a', 'b', 'c'] },
    s_rm: { foo: ['a', 'c'] },
    s_mv: { foo: ['b'], bar: ['a', 'c'] },
    s_nested: [[1, 2]],
    s_rep: { s: ['b', 'z'] },
  });
});

test('json.patch failure modes and strict errors', () => {
  assert.deepEqual(evalQuery([], 'json.patch([1, 2], [{"op": "add", "path": "/01", "value": 9}])'), []);
  assert.deepEqual(evalQuery([], 'json.patch({"a": {"b": 1}}, [{"op": "move", "from": "/a", "path": "/a/b"}])'), []);
  assert.deepEqual(evalQuery([], 'json.patch({}, [{"op": "remove", "path": ""}])'), []);
  assert.deepEqual(evalQuery([], 'json.patch({"a": 1}, [{"op": "test", "path": "/a", "value": "1"}])'), []);
  assert.throws(
    () => evalQuery([], 'x := input.v; json.patch({}, x)', '{"v":"bad"}', true),
    (err) => err.code === 'eval_type_error' && err.message === 'json.patch: operand 2 must be array but got string',
  );
  assert.throws(
    () => evalQuery([], 'x := input.v; json.pointer_escape(x)', '{"v":123}', true),
    (err) => err.code === 'eval_type_error' && err.message === 'json.pointer_escape: operand 1 must be string but got number',
  );
});
