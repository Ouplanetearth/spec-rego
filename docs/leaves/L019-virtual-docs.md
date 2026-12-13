# L019-virtual-docs

Implements OPA v1.23.0 virtual document lookup and package extents in `src/eval/virtual-docs.js`:

- Registers the `extent` hook (`defineHook('extent', extent)`) computing package objects over child rules/packages while omitting functions and undefined complete rules.
- Intercepts `Ref` evaluation for `data` roots to support unbound variables iterating across root packages, nested subpackages, and dynamic dispatch (`data[pkg][sub].rule`), preserving partial-object key lookups and conflict checks.
