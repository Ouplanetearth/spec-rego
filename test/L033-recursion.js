// L033-recursion: direct, 2-step, 3+-step, function, and dynamic may-be recursion cycles.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

function recursionErr(modules, contains) {
  assert.throws(() => rego({ modules, query: '1' }), (err) => {
    assert.equal(err.name, 'RegoError');
    assert.equal(err.code, 'rego_recursion_error');
    assert.ok(err.message.includes(contains), `expected "${contains}" in "${err.message}"`);
    return true;
  });
}

test('direct and mutual recursion of any cycle length', () => {
  recursionErr(['package t\np := p'], 'rule data.t.p is recursive: data.t.p -> data.t.p');
  recursionErr(['package t\na := b\nb := a'], 'rule data.t.a is recursive: data.t.a -> data.t.b -> data.t.a');
  recursionErr(
    ['package t\na := b\nb := c\nc := a'],
    'rule data.t.a is recursive: data.t.a -> data.t.b -> data.t.c -> data.t.a',
  );
  recursionErr(
    ['package t\na := b\nb := c\nc := d\nd := a'],
    'rule data.t.a is recursive: data.t.a -> data.t.b -> data.t.c -> data.t.d -> data.t.a',
  );
});

test('recursive functions and partial rules across modules', () => {
  recursionErr(
    ['package t\nf(x) := g(x)\ng(x) := h(x)\nh(x) := f(x)'],
    'rule data.t.f is recursive: data.t.f -> data.t.g -> data.t.h -> data.t.f',
  );
  recursionErr(
    ['package a\np := data.b.q', 'package b\nq := data.c.r', 'package c\nr := data.a.p'],
    'rule data.a.p is recursive: data.a.p -> data.b.q -> data.c.r -> data.a.p',
  );
  recursionErr(
    ['package t\ns contains x if { x := p[_] }\np := q\nq := s'],
    'rule data.t.s is recursive: data.t.s -> data.t.p -> data.t.q -> data.t.s',
  );
});

test('may-be recursive via dynamic ref segment', () => {
  recursionErr(
    ['package t\np := data[x].q\nq := r\nr := p'],
    'rule data.t.p may be recursive: data.t.p -> data.t.q -> data.t.r -> data.t.p',
  );
});

test('acyclic multi-rule chains compile and evaluate', () => {
  assert.equal(
    rego({ modules: ['package t\na := b + 1\nb := c + 1\nc := d + 1\nd := 10'], query: 'x := data.t.a' }),
    '[{"bindings":{"x":13},"expressions":[{"text":"x := data.t.a","value":true}]}]',
  );
});
