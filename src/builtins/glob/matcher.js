// Thompson NFA runner over Unicode code points for L079-glob.

function matchesState(state, cp, seps) {
  if (state.kind === 'lit') return cp === state.cp;
  if (state.kind === 'single' || state.kind === 'nonsep') return !seps.has(cp);
  if (state.kind === 'any') return true;
  if (state.kind === 'class') {
    let hit = false;
    for (const [lo, hi] of state.ranges) {
      if (cp >= lo && cp <= hi) {
        hit = true;
        break;
      }
    }
    return state.negated ? !hit : hit;
  }
  return false;
}

function addClosure(states, id, visited, out) {
  const stack = [id];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (visited.has(cur)) continue;
    visited.add(cur);
    const st = states[cur];
    if (st.kind === 'split') {
      for (const nxt of st.outs) stack.push(nxt);
    } else {
      out.push(cur);
    }
  }
}

/** Matches `text` against compiled glob NFA `nfa` with separator code point Set `seps`. */
export function runGlob(nfa, seps, text) {
  const { states, start, accept } = nfa;
  let active = [];
  addClosure(states, start, new Set(), active);
  for (const ch of text) {
    if (active.length === 0) return false;
    const cp = ch.codePointAt(0);
    const next = [];
    const visited = new Set();
    for (const id of active) {
      const st = states[id];
      if (st.kind !== 'accept' && matchesState(st, cp, seps)) {
        addClosure(states, st.out, visited, next);
      }
    }
    active = next;
  }
  return active.includes(accept);
}
