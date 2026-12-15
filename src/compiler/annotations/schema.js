// Annotation schema validation and normalization (OPA v1.23.0 v1/ast/annotations.go) for L095-annotations.

const VALID_SCOPES = new Set(['rule', 'document', 'package', 'subpackages']);
const ALLOWED_KEYS = new Set([
  'scope', 'title', 'description', 'organizations', 'related_resources', 'authors', 'schemas', 'entrypoint', 'custom',
]);
const AUTHOR_KEYS = new Set(['name', 'email']);
const RESOURCE_KEYS = new Set(['ref', 'description']);
const SCHEMA_KEYS = new Set(['path', 'schema', 'definition']);

const isPlainObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function failSchema(msg) {
  throw new Error(msg);
}

function parseAuthor(item) {
  if (typeof item === 'string') {
    const trimmed = item.trim();
    const m = /^(.*?)\s*<([^<>\s]+@[^<>\s]+)>$/.exec(trimmed);
    if (m !== null) {
      const out = {};
      if (m[1].trim() !== '') out.name = m[1].trim();
      out.email = m[2].trim();
      return out;
    }
    return { name: trimmed };
  }
  if (!isPlainObj(item)) failSchema('invalid author annotation');
  const out = {};
  for (const [k, v] of Object.entries(item)) {
    if (!AUTHOR_KEYS.has(k)) failSchema(`unknown author field "${k}"`);
    if (typeof v !== 'string') failSchema(`author field "${k}" must be string`);
    out[k] = v;
  }
  if (out.name === undefined && out.email === undefined) failSchema('author requires name or email');
  return out;
}

function parseResource(item) {
  if (typeof item === 'string') return { ref: item };
  if (!isPlainObj(item)) failSchema('invalid related_resource annotation');
  const out = {};
  for (const [k, v] of Object.entries(item)) {
    if (!RESOURCE_KEYS.has(k)) failSchema(`unknown related_resource field "${k}"`);
    if (typeof v !== 'string') failSchema(`related_resource field "${k}" must be string`);
    out[k] = v;
  }
  if (typeof out.ref !== 'string' || out.ref === '') failSchema('related_resource requires ref');
  return out;
}

function parseSchemaEntry(item) {
  if (!isPlainObj(item)) failSchema('invalid schema annotation');
  const out = {};
  for (const [k, v] of Object.entries(item)) {
    if (!SCHEMA_KEYS.has(k)) failSchema(`unknown schema field "${k}"`);
    out[k] = v;
  }
  if (typeof out.path !== 'string' && !Array.isArray(out.path)) failSchema('schema annotation requires path');
  if (out.schema !== undefined && out.definition !== undefined) {
    failSchema('schema annotation cannot specify both schema and definition');
  }
  return out;
}

function requireStringArray(val, field) {
  if (!Array.isArray(val) || !val.every((x) => typeof x === 'string')) {
    failSchema(`annotation "${field}" must be array of strings`);
  }
  return [...val];
}

function checkString(val, key) {
  if (typeof val !== 'string') failSchema(`annotation "${key}" must be string`);
  return val;
}

function checkArray(val, key, mapper) {
  if (!Array.isArray(val)) failSchema(`annotation "${key}" must be array`);
  return val.map(mapper);
}

const FIELD_HANDLERS = {
  scope(val) {
    if (typeof val !== 'string' || !VALID_SCOPES.has(val)) failSchema(`invalid annotation scope "${String(val)}"`);
    return val;
  },
  title: (val) => checkString(val, 'title'),
  description: (val) => checkString(val, 'description'),
  entrypoint(val) {
    if (typeof val !== 'boolean') failSchema('annotation "entrypoint" must be boolean');
    return val;
  },
  organizations: (val) => requireStringArray(val, 'organizations'),
  authors: (val) => checkArray(val, 'authors', parseAuthor),
  related_resources: (val) => checkArray(val, 'related_resources', parseResource),
  schemas: (val) => checkArray(val, 'schemas', parseSchemaEntry),
  custom(val) {
    if (!isPlainObj(val)) failSchema('annotation "custom" must be object');
    return { ...val };
  },
};

function normalizeField(key, val, out) {
  if (val !== null) out[key] = FIELD_HANDLERS[key](val);
}

/** Validates and normalizes raw YAML object into an OPA annotation object with `defaultScope` fallback. */
export function buildAnnotation(raw, defaultScope) {
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!ALLOWED_KEYS.has(k)) failSchema(`unknown annotation field "${k}"`);
    normalizeField(k, v, out);
  }
  if (out.scope === undefined) out.scope = defaultScope;
  return out;
}
