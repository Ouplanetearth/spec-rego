// YAML subset parser for OPA METADATA comment blocks (L095-annotations).

function failYaml(msg) {
  throw new Error(`yaml: ${msg}`);
}

function stripComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote === '"') {
      if (ch === '\\') i += 1;
      else if (ch === '"') quote = null;
    } else if (quote === "'") {
      if (ch === "'" && line[i + 1] === "'") i += 1;
      else if (ch === "'") quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '#' && (i === 0 || line[i - 1] === ' ' || line[i - 1] === '\t')) {
      return line.slice(0, i).trimEnd();
    }
  }
  if (quote !== null) failYaml('unterminated quoted string');
  return line;
}

function preprocessLines(raw) {
  const out = [];
  for (const rawLine of raw.split('\n')) {
    let indent = 0;
    while (indent < rawLine.length && rawLine[indent] === ' ') indent += 1;
    if (rawLine[indent] === '\t') failYaml('found character that cannot start any token');
    const text = stripComment(rawLine).trimEnd();
    if (text.trim() === '') continue;
    out.push({ indent, text: text.slice(indent), raw: text });
  }
  return out;
}

function unquoteDouble(s) {
  try {
    return JSON.parse(s);
  } catch {
    failYaml('invalid double-quoted string');
  }
}

function unquoteSingle(s) {
  return s.slice(1, -1).replaceAll("''", "'");
}

const SCALAR_LITERALS = new Map([['', null], ['null', null], ['~', null], ['true', true], ['false', false]]);
const YAML_NUMBER_RE = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/;

function parseScalar(text) {
  const s = text.trim();
  if (SCALAR_LITERALS.has(s)) return SCALAR_LITERALS.get(s);
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) return unquoteDouble(s);
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) return unquoteSingle(s);
  return YAML_NUMBER_RE.test(s) ? Number(s) : s;
}

function splitKeyValue(text) {
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote === '"') {
      if (ch === '\\') i += 1;
      else if (ch === '"') quote = null;
    } else if (quote === "'") {
      if (ch === "'" && text[i + 1] === "'") i += 1;
      else if (ch === "'") quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ':' && (i + 1 === text.length || text[i + 1] === ' ')) {
      const keyRaw = text.slice(0, i).trim();
      const key = String(parseScalar(keyRaw));
      return { key, rest: text.slice(i + 1).trim() };
    }
  }
  return null;
}

function findClosing(s, open, close) {
  let depth = 0;
  let quote = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (quote === '"' && ch === '\\') i += 1;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === open) {
      depth += 1;
    } else if (ch === close) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  failYaml(`unterminated ${open}`);
}

function splitFlowItems(body) {
  const items = [];
  let depth = 0;
  let quote = null;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quote) {
      if (quote === '"' && ch === '\\') i += 1;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '[' || ch === '{') {
      depth += 1;
    } else if (ch === ']' || ch === '}') {
      depth -= 1;
    } else if (ch === ',' && depth === 0) {
      items.push(body.slice(start, i));
      start = i + 1;
    }
  }
  const tail = body.slice(start).trim();
  if (tail !== '') items.push(tail);
  return items;
}

function parseFlow(text) {
  const s = text.trim();
  if (s.startsWith('[')) {
    const end = findClosing(s, '[', ']');
    if (end !== s.length - 1) failYaml('unexpected trailing text');
    const inner = s.slice(1, -1).trim();
    return inner === '' ? [] : splitFlowItems(inner).map(parseInline);
  }
  if (s.startsWith('{')) {
    const end = findClosing(s, '{', '}');
    if (end !== s.length - 1) failYaml('unexpected trailing text');
    const inner = s.slice(1, -1).trim();
    const obj = Object.create(null);
    if (inner === '') return obj;
    for (const part of splitFlowItems(inner)) {
      const kv = splitKeyValue(part.trim());
      if (kv === null) failYaml('invalid flow mapping entry');
      if (Object.hasOwn(obj, kv.key)) failYaml(`duplicate key "${kv.key}"`);
      obj[kv.key] = parseInline(kv.rest);
    }
    return obj;
  }
  return parseScalar(s);
}

function parseInline(text) {
  const s = text.trim();
  if (s.startsWith('[') || s.startsWith('{')) return parseFlow(s);
  return parseScalar(s);
}

function parseBlockScalar(lines, idx, minIndent, header) {
  const folded = header[0] === '>';
  const chomp = header.includes('-') ? 'strip' : header.includes('+') ? 'keep' : 'clip';
  const collected = [];
  let blockIndent = null;
  let i = idx;
  while (i < lines.length) {
    if (blockIndent === null) {
      if (lines[i].indent < minIndent) break;
      blockIndent = lines[i].indent;
    } else if (lines[i].indent < blockIndent) {
      break;
    }
    collected.push(lines[i].raw.slice(blockIndent));
    i += 1;
  }
  const joined = folded ? collected.join(' ') : collected.join('\n');
  const val = chomp === 'strip' ? joined : `${joined}\n`;
  return { value: collected.length === 0 ? '' : val, next: i };
}

function parseSequence(lines, start, baseIndent) {
  const arr = [];
  let i = start;
  while (i < lines.length && lines[i].indent === baseIndent && (lines[i].text === '-' || lines[i].text.startsWith('- '))) {
    const afterDash = lines[i].text.slice(1).trim();
    if (afterDash === '') {
      const child = i + 1 < lines.length && lines[i + 1].indent > baseIndent
        ? parseNode(lines, i + 1, lines[i + 1].indent)
        : { value: null, next: i + 1 };
      arr.push(child.value);
      i = child.next;
      continue;
    }
    const kv = splitKeyValue(afterDash);
    if (kv !== null) {
      const virtual = [{ indent: baseIndent + 2, text: afterDash, raw: ' '.repeat(baseIndent + 2) + afterDash }];
      let j = i + 1;
      while (j < lines.length && lines[j].indent >= baseIndent + 2) {
        virtual.push(lines[j]);
        j += 1;
      }
      const mapped = parseMapping(virtual, 0, baseIndent + 2);
      arr.push(mapped.value);
      i = j;
      continue;
    }
    arr.push(parseInline(afterDash));
    i += 1;
  }
  return { value: arr, next: i };
}

const isSeqLine = (line) => line.text === '-' || line.text.startsWith('- ');
const BLOCK_HEADERS = new Set(['|', '|-', '|+', '>', '>-', '>+']);

function readMappingValue(lines, i, baseIndent, rest) {
  if (BLOCK_HEADERS.has(rest)) return parseBlockScalar(lines, i, baseIndent + 1, rest);
  if (rest !== '') return { value: parseInline(rest), next: i };
  if (i < lines.length && (lines[i].indent > baseIndent || (lines[i].indent === baseIndent && isSeqLine(lines[i])))) {
    return parseNode(lines, i, lines[i].indent);
  }
  return { value: null, next: i };
}

function parseMapping(lines, start, baseIndent) {
  const obj = Object.create(null);
  let i = start;
  while (i < lines.length && lines[i].indent === baseIndent) {
    const cur = lines[i];
    if (isSeqLine(cur)) break;
    const kv = splitKeyValue(cur.text);
    if (kv === null) failYaml(`mapping values are not allowed in this context: ${cur.text}`);
    if (Object.hasOwn(obj, kv.key)) failYaml(`mapping key "${kv.key}" already defined`);
    const val = readMappingValue(lines, i + 1, baseIndent, kv.rest);
    obj[kv.key] = val.value;
    i = val.next;
  }
  return { value: obj, next: i };
}

function parseNode(lines, start, baseIndent) {
  const first = lines[start];
  if (first.text === '-' || first.text.startsWith('- ')) return parseSequence(lines, start, baseIndent);
  if (splitKeyValue(first.text) !== null) return parseMapping(lines, start, baseIndent);
  return { value: parseInline(first.text), next: start + 1 };
}

/** Parses a YAML metadata block text into a plain object (or empty object if blank). */
export function parseYamlObject(raw) {
  const lines = preprocessLines(raw);
  if (lines.length === 0) return Object.create(null);
  const res = parseNode(lines, 0, lines[0].indent);
  if (res.next < lines.length) failYaml('did not find expected key');
  if (res.value === null || typeof res.value !== 'object' || Array.isArray(res.value)) {
    failYaml('cannot unmarshal into annotations');
  }
  return res.value;
}
