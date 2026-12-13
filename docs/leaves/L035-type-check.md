# L035-type-check

Implements OPA v1.23.0 compile-time function and type checking (`functions` and `types` stages) in `src/compiler/type-check.js` and `src/compiler/type-check/*`.

- `checkFunctions(program)`: reports `undefined function` and arity mismatches in module order and query order.
- `checkTypes(program)`: infers rule and function signatures via fixpoint iteration over `program.tree`, tracks local variable types across scopes, checks builtin/user function call arguments and output arguments against declarations, checks `=` / `:=` unification compatibility (`match error`), and validates refs (`undefined ref`, `function ... used as reference, not called`).
