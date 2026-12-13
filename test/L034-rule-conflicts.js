// L034-rule-conflicts: mixed rule kinds, multiple defaults, differing function arities, nested conflicts.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

function conflictErr(modules, expected, query = '1') {
  assert.throws(() => rego({ modules, query }), (err) => {
    assert.equal(err.name, 'RegoError');
    assert.equal(err.code, 'rego_type_error');
    assert.equal(err.message, expected);
    return true;
  });
}

test('multiple default rules on one path', () => {
  conflictErr(['package t\ndefault p := 1\ndefault p := 2'], 'multiple default rules data.t.p found');
  conflictErr(['package t\ndefault f(x) := 1\ndefault f(x) := 2'], 'multiple default rules data.t.f found');
  conflictErr(['package a\ndefault p := 1', 'package a\ndefault p := 2'], 'multiple default rules data.a.p found');
});

test('mixed rule kinds and default with partial rules', () => {
  conflictErr(['package t\np := 1\np contains 2'], 'conflicting rules data.t.p found');
  conflictErr(['package t\np[k] := 1 if { k := "a" }\np := 2'], 'conflicting rules data.t.p[k] found');
  conflictErr(['package t\ndefault p := 1\np contains 2'], 'conflicting rules data.t.p found');
  conflictErr(['package t\nf(x) := x\nf := 1'], 'conflicting rules data.t.f found');
});

test('differing function arities', () => {
  conflictErr(['package t\nf(x) := x\nf(x, y) := x + y'], 'conflicting rules data.t.f found');
  conflictErr(['package t\nf(x, y) := x + y\nf(x) := x'], 'conflicting rules data.t.f found', 'data.t.f(1)');
  conflictErr(['package t\ndefault f(x) := 0\nf(x, y) := x + y'], 'conflicting rules data.t.f found');
});

test('nested rule path conflicts under complete, set, and function rules', () => {
  conflictErr(['package t\np := {"a": 1}\np.a := 2'], 'conflicting rules data.t.p.a found');
  conflictErr(['package t\np contains "a"\np.a := 1'], 'conflicting rules data.t.p.a found');
  conflictErr(['package t\nf(x) := x\nf.a := 1'], 'conflicting rules data.t.f.a found');
  conflictErr(['package t\np[k] := k if { k := "a" }\np.f(x) := x'], 'conflicting rules data.t.p.f found');
});

test('valid multi-definition complete rules and partial object children still pass', () => {
  assert.equal(
    rego({ modules: ['package t\np := 1 if { true }\np := 1 if { true }'], query: 'x := data.t.p' }),
    '[{"bindings":{"x":1},"expressions":[{"text":"x := data.t.p","value":true}]}]',
  );
  assert.equal(
    rego({ modules: ['package t\np[k] := 1 if { k := "a" }\np.b := 2'], query: 'x := data.t.p' }),
    '[{"bindings":{"x":{"a":1,"b":2}},"expressions":[{"text":"x := data.t.p","value":true}]}]',
  );
});
