# L095-annotations

Implements the `annotations` compile stage (`parseAnnotations(program)`): scans `# METADATA` comment blocks, parses their YAML bodies, validates schema and placement rules, and attaches normalized annotations to packages, documents, and rules.

- `src/compiler/annotations.js`: registers `annotations` stage, validates target scopes and cross-module uniqueness, attaches non-enumerable `.annotations` and `program.annotations`.
- `src/compiler/annotations/blocks.js`: computes source line spans and extracts `# METADATA` comment blocks with placement checks.
- `src/compiler/annotations/yaml.js`: zero-dependency YAML subset parser for annotation blocks.
- `src/compiler/annotations/schema.js`: schema validation and normalization for `scope`, `title`, `description`, `organizations`, `authors`, `related_resources`, `schemas`, `entrypoint`, and `custom`.
- `test/L095-annotations.js`: unit tests for valid attachment, YAML forms, scope/placement errors, and end-to-end compilation.
