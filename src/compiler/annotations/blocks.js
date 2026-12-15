// Module line-span and METADATA comment-block scanner for L095-annotations.

const countNewlines = (s) => {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\n') n += 1;
  }
  return n;
};

function skipWsAndComments(text, pos) {
  let i = pos;
  while (i < text.length) {
    const ch = text[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i += 1;
    } else if (ch === '#') {
      while (i < text.length && text[i] !== '\n' && text[i] !== '\r') i += 1;
    } else {
      break;
    }
  }
  return i;
}

function advancePast(text, pos, snippet) {
  const start = skipWsAndComments(text, pos);
  const idx = text.startsWith(snippet, start) ? start : text.indexOf(snippet, start);
  const hit = idx === -1 ? start : idx;
  return { start: hit, end: hit + snippet.length };
}

function advanceRuleEnd(text, pos, pkgLine, rule) {
  let span = advancePast(text, pos, rule.text);
  let end = pkgLine + countNewlines(text.slice(0, span.end));
  let curPos = span.end;
  for (let e = rule.else; e !== null && e !== undefined; e = e.else) {
    span = advancePast(text, curPos, e.text);
    end = pkgLine + countNewlines(text.slice(0, span.end));
    curPos = span.end;
  }
  return { end, nextPos: curPos };
}

function computeSpans(mod) {
  const text = mod.text ?? '';
  let pos = mod.package.text.length;
  const pkgEndOffset = countNewlines(mod.package.text);
  const impOffsets = [];
  for (const imp of mod.imports ?? []) {
    const span = advancePast(text, pos, imp.text);
    impOffsets.push([countNewlines(text.slice(0, span.start)), countNewlines(text.slice(0, span.end))]);
    pos = span.end;
  }
  let pkgLine = 1;
  if (mod.rules.length > 0) {
    const firstPos = skipWsAndComments(text, pos);
    pkgLine = mod.rules[0].line - countNewlines(text.slice(0, firstPos));
  } else if ((mod.comments ?? []).length > 0 && mod.comments[0].line === 1) {
    let end = 1;
    for (const c of mod.comments) {
      if (c.line <= end + 1) end = c.line;
    }
    pkgLine = end + 1;
  }
  const imports = impOffsets.map(([s, e]) => ({ start: pkgLine + s, end: pkgLine + e }));
  const rules = [];
  let rPos = pos;
  for (const r of mod.rules) {
    const res = advanceRuleEnd(text, rPos, pkgLine, r);
    rules.push({ rule: r, start: r.line, end: res.end });
    rPos = res.nextPos;
  }
  return { pkg: { start: pkgLine, end: pkgLine + pkgEndOffset }, imports, rules };
}

const isMetadataHeader = (c) => c.text.slice(1).trim() === 'METADATA';

function extractYamlBody(comments) {
  const lines = [];
  for (let i = 1; i < comments.length; i++) {
    const raw = comments[i].text.slice(1);
    lines.push(raw.startsWith(' ') ? raw.slice(1) : raw);
  }
  return lines.join('\n');
}

function lineOwner(line, spans) {
  if (line >= spans.pkg.start && line <= spans.pkg.end) return { kind: 'pkg', line: spans.pkg.start };
  for (const imp of spans.imports) {
    if (line >= imp.start && line <= imp.end) return { kind: 'import', line: imp.start };
  }
  for (const r of spans.rules) {
    if (line >= r.start && line <= r.end) return { kind: 'rule', line: r.start };
  }
  return null;
}

function findTarget(nextLine, spans) {
  if (nextLine === spans.pkg.start) return { kind: 'package' };
  for (const imp of spans.imports) {
    if (nextLine === imp.start) return { kind: 'import' };
  }
  for (const r of spans.rules) {
    if (nextLine === r.start) return { kind: 'rule', rule: r.rule };
  }
  return null;
}

/** Extracts `METADATA` comment blocks and their attachment targets for `mod`. */
export function scanModuleMetadata(mod) {
  const spans = computeSpans(mod);
  const comments = [...(mod.comments ?? [])].sort((a, b) => a.line - b.line || a.col - b.col);
  const blocks = [];
  let i = 0;
  while (i < comments.length) {
    const c = comments[i];
    if (!isMetadataHeader(c)) {
      i += 1;
      continue;
    }
    const owner = lineOwner(c.line, spans);
    if (owner !== null) {
      if (owner.kind === 'rule' && c.line > owner.line) {
        throw new Error('annotations cannot be placed inside rule body');
      }
      i += 1;
      continue;
    }
    const group = [c];
    let j = i + 1;
    while (j < comments.length && comments[j].line === group[group.length - 1].line + 1) {
      if (lineOwner(comments[j].line, spans) !== null) break;
      if (isMetadataHeader(comments[j])) {
        throw new Error('metadata annotation must be attached to a rule or package');
      }
      group.push(comments[j]);
      j += 1;
    }
    const target = findTarget(group[group.length - 1].line + 1, spans);
    if (target === null) throw new Error('metadata annotation must be attached to a rule or package');
    if (target.kind === 'import') throw new Error('annotations are not allowed on imports');
    blocks.push({ yaml: extractYamlBody(group), target, line: c.line });
    i = j;
  }
  return blocks;
}
