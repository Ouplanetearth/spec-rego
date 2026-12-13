// L019-virtual-docs: package extents, variables in refs over the rule tree, dynamic dispatch.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (modules, query, extra = {}) => rego({ modules, query, ...extra });

test('package as virtual document object', () => {
  const mods = [
    'package a.b\np := 1\nq if { false }\nr contains "x"\nobj["k"] := 2\ndefault d := 0\nf(x) := x + 1',
    'package a.c\nz := 3',
  ];
  assert.equal(
    run(mods, 'x := data.a'),
    '[{"bindings":{"x":{"b":{"d":0,"obj":{"k":2},"p":1,"r":["x"]},"c":{"z":3}}},"expressions":[{"text":"x := data.a","value":true}]}]',
  );
  assert.equal(
    run(['package empty'], 'x := data.empty'),
    '[{"bindings":{"x":{}},"expressions":[{"text":"x := data.empty","value":true}]}]',
  );
  assert.equal(
    run(['package fonly\ndefault f(_) := 1'], 'x := data.fonly'),
    '[{"bindings":{"x":{}},"expressions":[{"text":"x := data.fonly","value":true}]}]',
  );
});

test('unbound variables over root data and nested packages', () => {
  const mods = [
    'package routes.users\nallow if { input.role == "admin" }',
    'package routes.posts\nallow if { input.role == "editor" }',
  ];
  assert.equal(
    run(mods, 'data.routes[r].allow', { input: '{"role":"editor"}' }),
    '[{"bindings":{"r":"posts"},"expressions":[{"text":"data.routes[r].allow","value":true}]}]',
  );
  assert.equal(
    run(mods, 'data[top][sub].allow', { input: '{"role":"admin"}' }),
    '[{"bindings":{"sub":"users","top":"routes"},"expressions":[{"text":"data[top][sub].allow","value":true}]}]',
  );
  assert.equal(
    run(['package a\np := 1', 'package b\np := 2'], 'data[pkg].p'),
    '[{"bindings":{"pkg":"a"},"expressions":[{"text":"data[pkg].p","value":1}]},{"bindings":{"pkg":"b"},"expressions":[{"text":"data[pkg].p","value":2}]}]',
  );
});

test('dynamic dispatch via bound variable or input ref', () => {
  const mods = [
    'package p1\nallow := true',
    'package p2\nallow := false',
    'package main\ncheck := data[input.target].allow',
  ];
  assert.equal(
    run(mods, 'x := data.main.check', { input: '{"target":"p1"}' }),
    '[{"bindings":{"x":true},"expressions":[{"text":"x := data.main.check","value":true}]}]',
  );
  assert.equal(
    run(mods, 'x := data.main.check', { input: '{"target":"p2"}' }),
    '[{"bindings":{"x":false},"expressions":[{"text":"x := data.main.check","value":true}]}]',
  );
  assert.equal(
    run(mods, 'x := data.main.check', { input: '{"target":"missing"}' }),
    '[]',
  );
});

test('ground non-string keys and partial object children in extent', () => {
  const mods = ['package t\np[0] := true\np[true] := "yes"\nq[k] := k if { k := ["a"][_] }\nq.extra := 9'];
  assert.equal(
    run(mods, 'x := data.t'),
    '[{"bindings":{"x":{"p":{"0":true,"true":"yes"},"q":{"a":"a","extra":9}}},"expressions":[{"text":"x := data.t","value":true}]}]',
  );
});
