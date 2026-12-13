# L033-recursion

Implements OPA v1.23.0 compile-time recursion detection (`recursion` stage) in `src/compiler/recursion.js`:

- Builds the rule and function dependency graph in `module-<i>.rego` / rule order over `program.tree`, handling definite and `may be recursive` variable-segment edges.
- Searches for cycles of arbitrary length (including 3+ node cycles across rules and functions) without DFS visited pruning bugs, raising `rego_recursion_error` matching OPA's cycle formatting.
