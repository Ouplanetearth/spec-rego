# L034-rule-conflicts

Implements OPA v1.23.0 compile-time rule conflict checks (`conflicts` stage) in `src/compiler/rule-conflicts.js`:

- Detects `multiple default rules <path> found` when more than one `default` rule shares a path.
- Detects `conflicting rules <path> found` for mixed rule kinds on one path, `default` combined with partial set/object rules, differing function arities, and nested rules beneath complete/set/function rules (or functions beneath partial object rules).
- Leaves multiple complete `:=` / `=` definitions to evaluation-time `eval_conflict_error`, matching OPA v1.23.0.
