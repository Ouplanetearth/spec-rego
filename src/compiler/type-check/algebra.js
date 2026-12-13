// Type algebra for L035-type-check, following OPA v1.23.0 v1/types over core/types.js objects.

import { isInteger, toBigInt } from '../../core/number.js';
import { typeName } from '../../core/value.js';

export const ANY = Object.freeze({ kind: 'any', of: Object.freeze([]) });
export const NULL_T = Object.freeze({ kind: 'null' });
export const BOOL_T = Object.freeze({ kind: 'boolean' });
export const NUM_T = Object.freeze({ kind: 'number' });
export const STR_T = Object.freeze({ kind: 'string' });
export const EMPTY_ARR = Object.freeze({ kind: 'array', static: Object.freeze([]), dynamic: null });
export const EMPTY_SET = Object.freeze({ kind: 'set', of: ANY });
export const EMPTY_OBJ = Object.freeze({ kind: 'object', static: Object.freeze([]), dynamic: null });

const SCALAR_TYPES = { null: NULL_T, boolean: BOOL_T, number: NUM_T, string: STR_T };
const NO_EXP = /[eE]/;

export const scalarType = (v) => SCALAR_TYPES[typeName(v)] ?? ANY;
export const isAny = (t) => t.kind === 'any' && t.of.length === 0;
export const membersOf = (t) => (t.kind === 'any' && t.of.length > 0 ? t.of : [t]);

export function unionTypes(types) {
  const flat = [];
  for (const t of types) {
    if (t === null || t === undefined) continue;
    if (isAny(t)) return ANY;
    for (const m of membersOf(t)) flat.push(m);
  }
  if (flat.length === 0) return null;
  const dedup = [];
  for (const m of flat) {
    if (!dedup.some((d) => equalTypes(d, m))) dedup.push(m);
  }
  return dedup.length === 1 ? dedup[0] : { kind: 'any', of: dedup };
}

function equalArrays(a, b) {
  if ((a.static === null) !== (b.static === null)) return false;
  if (a.static !== null && (a.static.length !== b.static.length || !a.static.every((t, i) => equalTypes(t, b.static[i])))) return false;
  if ((a.dynamic === null) !== (b.dynamic === null)) return false;
  return a.dynamic === null || equalTypes(a.dynamic, b.dynamic);
}

function equalObjects(a, b) {
  if ((a.static === null) !== (b.static === null)) return false;
  if (a.static !== null) {
    if (a.static.length !== b.static.length) return false;
    for (let i = 0; i < a.static.length; i += 1) {
      if (a.static[i].key !== b.static[i].key || !equalTypes(a.static[i].value, b.static[i].value)) return false;
    }
  }
  if ((a.dynamic === null) !== (b.dynamic === null)) return false;
  return a.dynamic === null || (equalTypes(a.dynamic.key, b.dynamic.key) && equalTypes(a.dynamic.value, b.dynamic.value));
}

export function equalTypes(a, b) {
  if (a === b) return true;
  if (a.kind !== b.kind) return false;
  if (a.kind === 'any') return a.of.length === b.of.length && a.of.every((m, i) => equalTypes(m, b.of[i]));
  if (a.kind === 'set') return equalTypes(a.of, b.of);
  if (a.kind === 'array') return equalArrays(a, b);
  if (a.kind === 'object') return equalObjects(a, b);
  return true;
}

function intersectArrayElems(aList, bList, strict) {
  const elems = [];
  for (let i = 0; i < aList.length; i += 1) {
    const m = intersectTypes(aList[i], typeof bList === 'function' ? bList(i) : bList[i], strict);
    if (m === null) return null;
    elems.push(m);
  }
  return { kind: 'array', static: elems, dynamic: null };
}

function intersectArrays(a, b, strict) {
  if (a.static !== null && b.static !== null) {
    return a.static.length === b.static.length ? intersectArrayElems(a.static, b.static, strict) : null;
  }
  if (a.static !== null || b.static !== null) {
    const stat = a.static !== null ? a : b;
    const dyn = a.static !== null ? b : a;
    return intersectArrayElems(stat.static, () => dyn.dynamic, strict);
  }
  const d = intersectTypes(a.dynamic, b.dynamic, strict);
  return d === null ? null : { kind: 'array', static: null, dynamic: d };
}

function objStaticMap(obj) {
  const m = new Map();
  for (const f of obj.static ?? []) m.set(f.key, f.value);
  return m;
}

function checkStaticField(key, val, other, otherMap, strict) {
  if (otherMap.has(key)) return intersectTypes(val, otherMap.get(key), strict);
  if (other.dynamic !== null && intersectTypes(STR_T, other.dynamic.key, strict) !== null) {
    return intersectTypes(val, other.dynamic.value, strict);
  }
  return strict ? null : undefined;
}

function intersectObjects(a, b, strict) {
  const ma = objStaticMap(a);
  const mb = objStaticMap(b);
  const merged = [];
  for (const [k, v] of ma) {
    const res = checkStaticField(k, v, b, mb, strict);
    if (res === null) return null;
    if (res !== undefined) merged.push({ key: k, value: res });
  }
  for (const [k, v] of mb) {
    if (ma.has(k)) continue;
    const res = checkStaticField(k, v, a, ma, strict);
    if (res === null) return null;
    if (res !== undefined) merged.push({ key: k, value: res });
  }
  let dyn = null;
  if (a.dynamic !== null && b.dynamic !== null) {
    const dk = intersectTypes(a.dynamic.key, b.dynamic.key, strict);
    const dv = intersectTypes(a.dynamic.value, b.dynamic.value, strict);
    if (dk === null || dv === null) return merged.length > 0 ? { kind: 'object', static: merged, dynamic: null } : null;
    dyn = { key: dk, value: dv };
  }
  if (strict && ((a.dynamic === null && b.dynamic !== null && ma.size === 0 && mb.size > 0)
    || (b.dynamic === null && a.dynamic !== null && mb.size === 0 && ma.size > 0))) {
    return null;
  }
  return { kind: 'object', static: merged.length > 0 ? merged : (dyn === null ? [] : null), dynamic: dyn };
}

/** Greatest lower bound of `a` and `b`; `strict=true` checks exact unification (e.g. closed objects). */
export function intersectTypes(a, b, strict = false) {
  if (a === null || b === null) return null;
  if (isAny(a)) return b;
  if (isAny(b)) return a;
  if (a.kind === 'any' || b.kind === 'any') {
    const hits = [];
    for (const ma of membersOf(a)) {
      for (const mb of membersOf(b)) {
        const hit = intersectTypes(ma, mb, strict);
        if (hit !== null) hits.push(hit);
      }
    }
    return unionTypes(hits);
  }
  if (a.kind !== b.kind) return null;
  if (a.kind === 'set') {
    const inner = intersectTypes(a.of, b.of, strict);
    return inner === null ? null : { kind: 'set', of: inner };
  }
  if (a.kind === 'array') return intersectArrays(a, b, strict);
  if (a.kind === 'object') return intersectObjects(a, b, strict);
  return a;
}

function kindsOf(t) {
  if (isAny(t)) return null;
  const set = new Set();
  for (const m of membersOf(t)) {
    if (isAny(m)) return null;
    set.add(m.kind);
  }
  return set;
}

export const canAccept = (paramT, argT) => intersectTypes(paramT, argT, false) !== null;
export function canUnify(leftT, rightT) {
  const kl = kindsOf(leftT);
  const kr = kindsOf(rightT);
  if (kl === null || kr === null) return true;
  for (const k of kl) if (kr.has(k)) return true;
  return false;
}

function selectArray(arr, keyT, keyConst) {
  if (!canAccept(NUM_T, keyT)) return null;
  if (arr.static !== null) {
    if (keyConst !== undefined && keyConst?.text !== undefined && !NO_EXP.test(keyConst.text) && isInteger(keyConst)) {
      const idx = toBigInt(keyConst);
      if (idx === null || idx < 0n || idx >= BigInt(arr.static.length)) return null;
      return arr.static[Number(idx)];
    }
    const base = unionTypes(arr.static);
    return arr.dynamic ? unionTypes([base, arr.dynamic]) : (base ?? (arr.dynamic ?? null));
  }
  return arr.dynamic ?? ANY;
}

function selectObject(obj, keyT, keyConst) {
  if (typeof keyConst === 'string') {
    const hit = obj.static?.find((f) => f.key === keyConst);
    if (hit !== undefined) return hit.value;
    if (obj.dynamic !== null && canAccept(obj.dynamic.key, STR_T)) return obj.dynamic.value;
    return null;
  }
  if (keyConst !== undefined) {
    if (obj.dynamic !== null && canAccept(obj.dynamic.key, keyT)) return obj.dynamic.value;
    return null;
  }
  const out = [];
  if (obj.static && canAccept(STR_T, keyT)) for (const f of obj.static) out.push(f.value);
  if (obj.dynamic !== null && canAccept(obj.dynamic.key, keyT)) out.push(obj.dynamic.value);
  return unionTypes(out);
}

/** Type produced by indexing `containerT` with `keyT` (and optional constant value `keyConst`), or null. */
export function selectType(containerT, keyT, keyConst = undefined) {
  if (containerT === null) return null;
  if (isAny(containerT)) return ANY;
  if (containerT.kind === 'any') {
    return unionTypes(containerT.of.map((m) => selectType(m, keyT, keyConst)));
  }
  if (containerT.kind === 'array') return selectArray(containerT, keyT, keyConst);
  if (containerT.kind === 'set') return intersectTypes(containerT.of, keyT, false);
  if (containerT.kind === 'object') return selectObject(containerT, keyT, keyConst);
  return null;
}

/** Key and value types yielded when iterating `containerT` with an unbound variable or `some k, v in`. */
export function iterTypes(containerT) {
  if (containerT === null || isAny(containerT)) return { key: ANY, value: ANY };
  const keys = [];
  const vals = [];
  for (const m of membersOf(containerT)) {
    if (m.kind === 'array') {
      keys.push(NUM_T);
      vals.push(m.static ? (unionTypes(m.static) ?? ANY) : (m.dynamic ?? ANY));
    } else if (m.kind === 'set') {
      keys.push(m.of);
      vals.push(m.of);
    } else if (m.kind === 'object') {
      if (m.static?.length) {
        keys.push(STR_T);
        for (const f of m.static) vals.push(f.value);
      }
      if (m.dynamic) {
        keys.push(m.dynamic.key);
        vals.push(m.dynamic.value);
      }
    }
  }
  return { key: unionTypes(keys) ?? ANY, value: unionTypes(vals) ?? ANY };
}
