# L064-json-patch

Implements `json.patch` (RFC 6902 over Rego values including `RegoSet` and array-form paths) and `json.pointer_escape`.

- `src/builtins/json-patch.js`: builtin registration (`json.patch`, `json.pointer_escape`) and operand validation.
- `src/builtins/json-patch/ops.js`: path parsing (JSON Pointer and array segments), container traversal, and `add`/`remove`/`replace`/`move`/`copy`/`test` operations.
- `test/L064-json-patch.js`: unit tests for RFC 6902 operations, set/array-path handling, and strict error reporting.
