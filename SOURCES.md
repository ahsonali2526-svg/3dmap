# Sources

Every outside dataset, asset or font that ships with this project or is loaded
into it, with its licence. This file is how the project proves where its data
came from.

## Rules

1. **The pipeline writes this file.** Each data build in `pipeline/` appends its
   own row through `pipeline/lib` when it downloads a source: source, URL,
   licence, retrieval date and the SHA-256 of what was downloaded. Rows for
   data are not written by hand, so the table cannot claim a source that was
   not actually fetched.
2. **Only what is really used is listed.** A source that is planned, evaluated
   or behind a key that has not been added does not appear here.
3. **One row per source per retrieval.** Fetching a source again adds a row;
   older rows stay as the history of what earlier builds were made from.
4. Assets that arrive as npm packages (fonts, so far) are recorded by package
   name and version; their integrity hash is the one in `pnpm-lock.yaml`.

No pipeline exists yet (Phase 0), so the table holds only the fonts bundled
with the web app. No map data, imagery, terrain or third-party API is in use.

## Table

| Source                                                                                                                | Used for                        | URL                                             | Licence                   | Retrieved  | Checksum         |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------- | ----------------------------------------------- | ------------------------- | ---------- | ---------------- |
| Noto Nastaliq Urdu (variable), © 2022 The Noto Project Authors, via `@fontsource-variable/noto-nastaliq-urdu@5.3.1`   | Urdu headings                   | https://github.com/notofonts/nastaliq           | SIL Open Font License 1.1 | 2026-12-15 | `pnpm-lock.yaml` |
| Noto Naskh Arabic (variable), © 2022 The Noto Project Authors, via `@fontsource-variable/noto-naskh-arabic@5.3.1`     | Urdu interface text             | https://github.com/notofonts/arabic             | SIL Open Font License 1.1 | 2026-12-15 | `pnpm-lock.yaml` |
| Hanken Grotesk (variable), © 2021 The Hanken Grotesk Project Authors, via `@fontsource-variable/hanken-grotesk@5.3.1` | Latin interface text            | https://github.com/marcologous/hanken-grotesk   | SIL Open Font License 1.1 | 2026-12-15 | `pnpm-lock.yaml` |
| Space Grotesk (variable), © 2020 The Space Grotesk Project Authors, via `@fontsource-variable/space-grotesk@5.3.1`    | Latin headings                  | https://github.com/floriankarsten/space-grotesk | SIL Open Font License 1.1 | 2026-12-15 | `pnpm-lock.yaml` |
| JetBrains Mono (variable), © 2020 The JetBrains Mono Project Authors, via `@fontsource-variable/jetbrains-mono@5.3.1` | Codes, identifiers, coordinates | https://github.com/JetBrains/JetBrainsMono      | SIL Open Font License 1.1 | 2026-12-15 | `pnpm-lock.yaml` |

## Font licence

All five fonts are under the SIL Open Font License, version 1.1
(https://openfontlicense.org). The fonts are served from our own origin as part
of the web app; nothing is requested from a font CDN. The licence allows
bundling and redistribution with software, provided the copyright notice and
the licence travel with the font files: each package's `LICENSE` file is in
`node_modules/@fontsource-variable/<font>/LICENSE`, and the notices are
reproduced in the table above. The fonts are not sold on their own and none has
been modified.
