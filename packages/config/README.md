# @pk3d/config

TypeScript presets shared by every workspace package. The repo-root
`tsconfig.base.json` simply extends `tsconfig/base.json` from here.

| Preset                  | For                                             |
| ----------------------- | ----------------------------------------------- |
| `tsconfig/base.json`    | Strict settings common to everything            |
| `tsconfig/library.json` | Code that must run in both browser and Node     |
| `tsconfig/node.json`    | Node programs (`apps/api`, `apps/worker`, `db`) |
| `tsconfig/react.json`   | The Vite + React app                            |

Rules that hold everywhere:

- `strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `erasableSyntaxOnly`.
- `moduleResolution: "bundler"`, no `baseUrl` (removed in TypeScript 7). Use
  `"paths": { "@/*": ["./src/*"] }` on its own if an alias is wanted.
- `types` is always explicit (TypeScript 6 defaults it to `[]`).
- `noEmit`: TypeScript only type-checks. Vite, tsdown and tsx produce or run code.

ESLint and Prettier are configured once at the repo root (`eslint.config.mjs`,
`.prettierrc.json`).
