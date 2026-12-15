# L079-glob

Implements `glob.match` (gobwas/glob semantics over Unicode code points with delimiters) and `glob.quote_meta`.

- `src/builtins/glob.js`: builtin registration (`glob.match`, `glob.quote_meta`), delimiter reading, and operand checks.
- `src/builtins/glob/compiler.js`: glob syntax parser and Thompson NFA compiler (`*`, `**`, `?`, `[...]`, `[!...]`, `{...,...}`, `\` escapes).
- `src/builtins/glob/matcher.js`: linear-time NFA simulator over Unicode code points.
- `test/L079-glob.js`: unit tests covering wildcards, super-wildcards, character classes, nested alternatives, Unicode, and error handling.
