# Dependency License Report — govcloud-migration-tool 0.1.0

Generated 2026-11-23 from `package-lock.json` (lockfile v3); license values are the SPDX expressions npm recorded for each resolved package.

- Total packages: **264** (119 shipped in the app, 145 build/test only)
- "Shipped" = transitive closure of runtime `dependencies` plus `electron`, `react`, `react-dom`, `react-markdown` and `remark-gfm` (bundled into the packaged app even though they are devDependencies).
- "Platform optional" packages are OS/CPU-specific binaries (e.g. esbuild, rollup) — only the one matching the build machine is installed.

## Summary — shipped
| License | Packages |
|---|---|
| MIT | 114 |
| ISC | 3 |
| BSD-2-Clause | 1 |
| Apache-2.0 | 1 |

## Summary — build/test only
| License | Packages |
|---|---|
| MIT | 134 |
| ISC | 6 |
| Apache-2.0 | 3 |
| CC-BY-4.0 ⚠️ | 1 |
| BSD-3-Clause | 1 |

## Licenses needing review (non-permissive or non-standard)
| Package | Version | License | Scope |
|---|---|---|---|
| caniuse-lite | 1.0.30001810 | CC-BY-4.0 | build/test only |

## Not covered by this report
Electron's prebuilt binary bundles Chromium, Node.js, V8, FFmpeg and other components whose licenses are not npm metadata. Electron ships them in `node_modules/electron/dist/LICENSE` and `LICENSES.chromium.html`; that file must accompany any distributed build.

## Full package list
| Package | Version | License | Scope | Direct | Platform optional |
|---|---|---|---|---|---|
| @electron-internal/extract-zip | 1.0.5 | BSD-2-Clause | shipped |  |  |
| @electron-toolkit/preload | 3.0.2 | MIT | shipped | yes |  |
| @electron-toolkit/utils | 4.0.0 | MIT | shipped | yes |  |
| @electron/get | 5.1.0 | MIT | shipped |  |  |
| @types/debug | 4.1.13 | MIT | shipped |  |  |
| @types/estree | 1.0.9 | MIT | shipped |  |  |
| @types/estree-jsx | 1.0.5 | MIT | shipped |  |  |
| @types/hast | 3.0.5 | MIT | shipped |  |  |
| @types/mdast | 4.0.4 | MIT | shipped |  |  |
| @types/ms | 2.1.0 | MIT | shipped |  |  |
| @types/node | 24.13.5 | MIT | shipped |  |  |
| @types/unist | 3.0.3 | MIT | shipped |  |  |
| @types/unist | 2.0.11 | MIT | shipped |  |  |
| @ungap/structured-clone | 1.4.0 | ISC | shipped |  |  |
| adm-zip | 0.6.1 | MIT | shipped | yes |  |
| bail | 2.0.2 | MIT | shipped |  |  |
| ccount | 2.0.1 | MIT | shipped |  |  |
| character-entities | 2.0.2 | MIT | shipped |  |  |
| character-entities-html4 | 2.1.0 | MIT | shipped |  |  |
| character-entities-legacy | 3.0.0 | MIT | shipped |  |  |
| character-reference-invalid | 2.0.1 | MIT | shipped |  |  |
| comma-separated-tokens | 2.0.3 | MIT | shipped |  |  |
| debug | 4.4.3 | MIT | shipped |  |  |
| decode-named-character-reference | 1.3.0 | MIT | shipped |  |  |
| dequal | 2.0.3 | MIT | shipped |  |  |
| devlop | 1.1.0 | MIT | shipped |  |  |
| electron | 44.10.0 | MIT | shipped | yes |  |
| env-paths | 3.0.0 | MIT | shipped |  |  |
| escape-string-regexp | 5.0.0 | MIT | shipped |  |  |
| estree-util-is-identifier-name | 3.0.0 | MIT | shipped |  |  |
| extend | 3.0.2 | MIT | shipped |  |  |
| graceful-fs | 4.2.11 | ISC | shipped |  |  |
| hast-util-to-jsx-runtime | 2.3.7 | MIT | shipped |  |  |
| hast-util-whitespace | 3.0.0 | MIT | shipped |  |  |
| html-url-attributes | 3.0.1 | MIT | shipped |  |  |
| inline-style-parser | 0.2.9 | MIT | shipped |  |  |
| is-alphabetical | 2.0.1 | MIT | shipped |  |  |
| is-alphanumerical | 2.0.1 | MIT | shipped |  |  |
| is-decimal | 2.0.1 | MIT | shipped |  |  |
| is-hexadecimal | 2.0.1 | MIT | shipped |  |  |
| is-plain-obj | 4.1.0 | MIT | shipped |  |  |
| js-tokens | 4.0.0 | MIT | shipped |  |  |
| longest-streak | 3.1.0 | MIT | shipped |  |  |
| loose-envify | 1.4.0 | MIT | shipped |  |  |
| markdown-table | 3.1.0 | MIT | shipped |  |  |
| mdast-util-find-and-replace | 3.0.4 | MIT | shipped |  |  |
| mdast-util-from-markdown | 2.1.0 | MIT | shipped |  |  |
| mdast-util-gfm | 3.1.0 | MIT | shipped |  |  |
| mdast-util-gfm-autolink-literal | 2.1.0 | MIT | shipped |  |  |
| mdast-util-gfm-footnote | 2.1.0 | MIT | shipped |  |  |
| mdast-util-gfm-strikethrough | 2.0.1 | MIT | shipped |  |  |
| mdast-util-gfm-table | 2.0.1 | MIT | shipped |  |  |
| mdast-util-gfm-task-list-item | 2.0.1 | MIT | shipped |  |  |
| mdast-util-mdx-expression | 2.0.1 | MIT | shipped |  |  |
| mdast-util-mdx-jsx | 3.2.1 | MIT | shipped |  |  |
| mdast-util-mdxjs-esm | 2.0.1 | MIT | shipped |  |  |
| mdast-util-phrasing | 4.1.0 | MIT | shipped |  |  |
| mdast-util-to-hast | 13.2.2 | MIT | shipped |  |  |
| mdast-util-to-markdown | 2.2.3 | MIT | shipped |  |  |
| mdast-util-to-string | 4.0.0 | MIT | shipped |  |  |
| micromark | 4.0.3 | MIT | shipped |  |  |
| micromark-core-commonmark | 2.0.4 | MIT | shipped |  |  |
| micromark-extension-gfm | 3.0.0 | MIT | shipped |  |  |
| micromark-extension-gfm-autolink-literal | 2.1.0 | MIT | shipped |  |  |
| micromark-extension-gfm-footnote | 2.1.0 | MIT | shipped |  |  |
| micromark-extension-gfm-strikethrough | 2.1.0 | MIT | shipped |  |  |
| micromark-extension-gfm-table | 2.1.2 | MIT | shipped |  |  |
| micromark-extension-gfm-tagfilter | 2.0.0 | MIT | shipped |  |  |
| micromark-extension-gfm-task-list-item | 2.1.0 | MIT | shipped |  |  |
| micromark-factory-destination | 2.0.1 | MIT | shipped |  |  |
| micromark-factory-label | 2.0.1 | MIT | shipped |  |  |
| micromark-factory-space | 2.1.0 | MIT | shipped |  |  |
| micromark-factory-title | 2.0.1 | MIT | shipped |  |  |
| micromark-factory-whitespace | 2.0.1 | MIT | shipped |  |  |
| micromark-util-character | 2.1.1 | MIT | shipped |  |  |
| micromark-util-chunked | 2.0.1 | MIT | shipped |  |  |
| micromark-util-classify-character | 2.0.1 | MIT | shipped |  |  |
| micromark-util-combine-extensions | 2.0.1 | MIT | shipped |  |  |
| micromark-util-decode-numeric-character-reference | 2.0.2 | MIT | shipped |  |  |
| micromark-util-decode-string | 2.0.1 | MIT | shipped |  |  |
| micromark-util-edit-map | 1.0.0 | MIT | shipped |  |  |
| micromark-util-encode | 2.0.1 | MIT | shipped |  |  |
| micromark-util-html-tag-name | 2.0.1 | MIT | shipped |  |  |
| micromark-util-normalize-identifier | 2.0.1 | MIT | shipped |  |  |
| micromark-util-resolve-all | 2.0.1 | MIT | shipped |  |  |
| micromark-util-sanitize-uri | 2.0.1 | MIT | shipped |  |  |
| micromark-util-subtokenize | 2.1.0 | MIT | shipped |  |  |
| micromark-util-symbol | 2.0.1 | MIT | shipped |  |  |
| micromark-util-types | 2.0.3 | MIT | shipped |  |  |
| ms | 2.1.3 | MIT | shipped |  |  |
| parse-entities | 4.0.2 | MIT | shipped |  |  |
| progress | 2.0.3 | MIT | shipped |  |  |
| property-information | 7.2.0 | MIT | shipped |  |  |
| react | 18.3.1 | MIT | shipped | yes |  |
| react-dom | 18.3.1 | MIT | shipped | yes |  |
| react-markdown | 10.1.0 | MIT | shipped | yes |  |
| remark-gfm | 4.0.1 | MIT | shipped | yes |  |
| remark-parse | 11.0.0 | MIT | shipped |  |  |
| remark-rehype | 11.1.2 | MIT | shipped |  |  |
| remark-stringify | 11.0.0 | MIT | shipped |  |  |
| scheduler | 0.23.2 | MIT | shipped |  |  |
| semver | 7.8.5 | ISC | shipped |  |  |
| space-separated-tokens | 2.0.2 | MIT | shipped |  |  |
| stringify-entities | 4.0.4 | MIT | shipped |  |  |
| style-to-object | 2.0.2 | MIT | shipped |  |  |
| sumchecker | 3.0.1 | Apache-2.0 | shipped |  |  |
| trim-lines | 3.0.1 | MIT | shipped |  |  |
| trough | 2.2.0 | MIT | shipped |  |  |
| undici | 7.30.1 | MIT | shipped |  | yes |
| undici-types | 7.18.2 | MIT | shipped |  |  |
| unified | 11.0.5 | MIT | shipped |  |  |
| unist-util-is | 6.0.1 | MIT | shipped |  |  |
| unist-util-position | 5.0.0 | MIT | shipped |  |  |
| unist-util-stringify-position | 4.0.0 | MIT | shipped |  |  |
| unist-util-visit | 5.2.0 | MIT | shipped |  |  |
| unist-util-visit-parents | 6.1.0 | MIT | shipped |  |  |
| vfile | 6.0.3 | MIT | shipped |  |  |
| vfile-message | 4.0.4 | MIT | shipped |  |  |
| zwitch | 2.0.4 | MIT | shipped |  |  |
| @babel/code-frame | 7.29.7 | MIT | build/test only |  |  |
| @babel/compat-data | 7.29.7 | MIT | build/test only |  |  |
| @babel/core | 7.29.7 | MIT | build/test only |  |  |
| @babel/generator | 7.29.8 | MIT | build/test only |  |  |
| @babel/helper-compilation-targets | 7.29.7 | MIT | build/test only |  |  |
| @babel/helper-globals | 7.29.7 | MIT | build/test only |  |  |
| @babel/helper-module-imports | 7.29.7 | MIT | build/test only |  |  |
| @babel/helper-module-transforms | 7.29.7 | MIT | build/test only |  |  |
| @babel/helper-plugin-utils | 7.29.7 | MIT | build/test only |  |  |
| @babel/helper-string-parser | 7.29.7 | MIT | build/test only |  |  |
| @babel/helper-validator-identifier | 7.29.7 | MIT | build/test only |  |  |
| @babel/helper-validator-option | 7.29.7 | MIT | build/test only |  |  |
| @babel/helpers | 7.29.7 | MIT | build/test only |  |  |
| @babel/parser | 7.29.8 | MIT | build/test only |  |  |
| @babel/plugin-transform-arrow-functions | 7.29.7 | MIT | build/test only |  |  |
| @babel/plugin-transform-react-jsx-self | 7.29.7 | MIT | build/test only |  |  |
| @babel/plugin-transform-react-jsx-source | 7.29.7 | MIT | build/test only |  |  |
| @babel/template | 7.29.7 | MIT | build/test only |  |  |
| @babel/traverse | 7.29.8 | MIT | build/test only |  |  |
| @babel/types | 7.29.8 | MIT | build/test only |  |  |
| @esbuild/aix-ppc64 | 0.25.12 | MIT | build/test only |  | yes |
| @esbuild/android-arm | 0.25.12 | MIT | build/test only |  | yes |
| @esbuild/android-arm64 | 0.25.12 | MIT | build/test only |  | yes |
| @esbuild/android-x64 | 0.25.12 | MIT | build/test only |  | yes |
| @esbuild/darwin-arm64 | 0.25.12 | MIT | build/test only |  | yes |
| @esbuild/darwin-x64 | 0.25.12 | MIT | build/test only |  | yes |
| @esbuild/freebsd-arm64 | 0.25.12 | MIT | build/test only |  | yes |
| @esbuild/freebsd-x64 | 0.25.12 | MIT | build/test only |  | yes |
| @esbuild/linux-arm | 0.25.12 | MIT | build/test only |  | yes |
| @esbuild/linux-arm64 | 0.25.12 | MIT | build/test only |  | yes |
| @esbuild/linux-ia32 | 0.25.12 | MIT | build/test only |  | yes |
| @esbuild/linux-loong64 | 0.25.12 | MIT | build/test only |  | yes |
| @esbuild/linux-mips64el | 0.25.12 | MIT | build/test only |  | yes |
| @esbuild/linux-ppc64 | 0.25.12 | MIT | build/test only |  | yes |
| @esbuild/linux-riscv64 | 0.25.12 | MIT | build/test only |  | yes |
| @esbuild/linux-s390x | 0.25.12 | MIT | build/test only |  | yes |
| @esbuild/linux-x64 | 0.25.12 | MIT | build/test only |  | yes |
| @esbuild/netbsd-arm64 | 0.25.12 | MIT | build/test only |  | yes |
| @esbuild/netbsd-x64 | 0.25.12 | MIT | build/test only |  | yes |
| @esbuild/openbsd-arm64 | 0.25.12 | MIT | build/test only |  | yes |
| @esbuild/openbsd-x64 | 0.25.12 | MIT | build/test only |  | yes |
| @esbuild/openharmony-arm64 | 0.25.12 | MIT | build/test only |  | yes |
| @esbuild/sunos-x64 | 0.25.12 | MIT | build/test only |  | yes |
| @esbuild/win32-arm64 | 0.25.12 | MIT | build/test only |  | yes |
| @esbuild/win32-ia32 | 0.25.12 | MIT | build/test only |  | yes |
| @esbuild/win32-x64 | 0.25.12 | MIT | build/test only |  | yes |
| @jridgewell/gen-mapping | 0.3.13 | MIT | build/test only |  |  |
| @jridgewell/remapping | 2.3.5 | MIT | build/test only |  |  |
| @jridgewell/resolve-uri | 3.1.2 | MIT | build/test only |  |  |
| @jridgewell/sourcemap-codec | 1.6.0 | MIT | build/test only |  |  |
| @jridgewell/trace-mapping | 0.3.31 | MIT | build/test only |  |  |
| @napi-rs/lzma-linux-x64-gnu | 1.5.1 | MIT | build/test only |  | yes |
| @rolldown/pluginutils | 1.0.0-beta.27 | MIT | build/test only |  |  |
| @rollup/rollup-android-arm-eabi | 4.63.3 | MIT | build/test only |  | yes |
| @rollup/rollup-android-arm64 | 4.63.3 | MIT | build/test only |  | yes |
| @rollup/rollup-darwin-arm64 | 4.63.3 | MIT | build/test only |  | yes |
| @rollup/rollup-darwin-x64 | 4.63.3 | MIT | build/test only |  | yes |
| @rollup/rollup-freebsd-arm64 | 4.63.3 | MIT | build/test only |  | yes |
| @rollup/rollup-freebsd-x64 | 4.63.3 | MIT | build/test only |  | yes |
| @rollup/rollup-linux-arm-gnueabihf | 4.63.3 | MIT | build/test only |  | yes |
| @rollup/rollup-linux-arm-musleabihf | 4.63.3 | MIT | build/test only |  | yes |
| @rollup/rollup-linux-arm64-gnu | 4.63.3 | MIT | build/test only |  | yes |
| @rollup/rollup-linux-arm64-musl | 4.63.3 | MIT | build/test only |  | yes |
| @rollup/rollup-linux-loong64-gnu | 4.63.3 | MIT | build/test only |  | yes |
| @rollup/rollup-linux-loong64-musl | 4.63.3 | MIT | build/test only |  | yes |
| @rollup/rollup-linux-ppc64-gnu | 4.63.3 | MIT | build/test only |  | yes |
| @rollup/rollup-linux-ppc64-musl | 4.63.3 | MIT | build/test only |  | yes |
| @rollup/rollup-linux-riscv64-gnu | 4.63.3 | MIT | build/test only |  | yes |
| @rollup/rollup-linux-riscv64-musl | 4.63.3 | MIT | build/test only |  | yes |
| @rollup/rollup-linux-s390x-gnu | 4.63.3 | MIT | build/test only |  | yes |
| @rollup/rollup-linux-x64-gnu | 4.63.3 | MIT | build/test only |  | yes |
| @rollup/rollup-linux-x64-musl | 4.63.3 | MIT | build/test only |  | yes |
| @rollup/rollup-openbsd-x64 | 4.63.3 | MIT | build/test only |  | yes |
| @rollup/rollup-openharmony-arm64 | 4.63.3 | MIT | build/test only |  | yes |
| @rollup/rollup-win32-arm64-msvc | 4.63.3 | MIT | build/test only |  | yes |
| @rollup/rollup-win32-ia32-msvc | 4.63.3 | MIT | build/test only |  | yes |
| @rollup/rollup-win32-x64-gnu | 4.63.3 | MIT | build/test only |  | yes |
| @rollup/rollup-win32-x64-msvc | 4.63.3 | MIT | build/test only |  | yes |
| @standard-schema/spec | 1.1.0 | MIT | build/test only |  |  |
| @types/adm-zip | 0.5.8 | MIT | build/test only | yes |  |
| @types/babel__core | 7.20.5 | MIT | build/test only |  |  |
| @types/babel__generator | 7.27.0 | MIT | build/test only |  |  |
| @types/babel__template | 7.4.4 | MIT | build/test only |  |  |
| @types/babel__traverse | 7.28.0 | MIT | build/test only |  |  |
| @types/chai | 5.2.3 | MIT | build/test only |  |  |
| @types/deep-eql | 4.0.2 | MIT | build/test only |  |  |
| @types/node | 22.20.3 | MIT | build/test only | yes |  |
| @types/prop-types | 15.7.15 | MIT | build/test only |  |  |
| @types/react | 18.3.31 | MIT | build/test only | yes |  |
| @types/react-dom | 18.3.7 | MIT | build/test only | yes |  |
| @vitejs/plugin-react | 4.7.0 | MIT | build/test only | yes |  |
| @vitest/expect | 4.1.12 | MIT | build/test only |  |  |
| @vitest/mocker | 4.1.12 | MIT | build/test only |  |  |
| @vitest/pretty-format | 4.1.12 | MIT | build/test only |  |  |
| @vitest/runner | 4.1.12 | MIT | build/test only |  |  |
| @vitest/snapshot | 4.1.12 | MIT | build/test only |  |  |
| @vitest/spy | 4.1.12 | MIT | build/test only |  |  |
| @vitest/utils | 4.1.12 | MIT | build/test only |  |  |
| assertion-error | 2.0.1 | MIT | build/test only |  |  |
| baseline-browser-mapping | 2.11.25 | Apache-2.0 | build/test only |  |  |
| browserslist | 4.29.0 | MIT | build/test only |  |  |
| cac | 6.7.14 | MIT | build/test only |  |  |
| caniuse-lite | 1.0.30001810 | CC-BY-4.0 | build/test only |  |  |
| chai | 6.3.0 | MIT | build/test only |  |  |
| convert-source-map | 2.0.0 | MIT | build/test only |  |  |
| csstype | 3.2.3 | MIT | build/test only |  |  |
| electron-to-chromium | 1.5.431 | ISC | build/test only |  |  |
| electron-vite | 3.1.0 | MIT | build/test only | yes |  |
| es-module-lexer | 2.3.2 | MIT | build/test only |  |  |
| esbuild | 0.25.12 | MIT | build/test only |  |  |
| escalade | 3.2.0 | MIT | build/test only |  |  |
| estree-walker | 3.0.3 | MIT | build/test only |  |  |
| expect-type | 1.4.0 | Apache-2.0 | build/test only |  |  |
| fdir | 6.5.0 | MIT | build/test only |  |  |
| fsevents | 2.3.3 | MIT | build/test only |  | yes |
| gensync | 1.0.0-beta.2 | MIT | build/test only |  |  |
| jsesc | 3.1.0 | MIT | build/test only |  |  |
| json5 | 2.2.3 | MIT | build/test only |  |  |
| lru-cache | 5.1.1 | ISC | build/test only |  |  |
| magic-string | 0.30.21 | MIT | build/test only |  |  |
| nanoid | 3.3.19 | MIT | build/test only |  |  |
| node-releases | 2.0.56 | MIT | build/test only |  |  |
| obug | 2.2.1 | MIT | build/test only |  |  |
| pathe | 2.0.3 | MIT | build/test only |  |  |
| picocolors | 1.1.1 | ISC | build/test only |  |  |
| picomatch | 4.0.7 | MIT | build/test only |  |  |
| postcss | 8.5.28 | MIT | build/test only |  |  |
| react-refresh | 0.17.0 | MIT | build/test only |  |  |
| rollup | 4.63.3 | MIT | build/test only |  |  |
| semver | 6.3.1 | ISC | build/test only |  |  |
| siginfo | 2.0.0 | ISC | build/test only |  |  |
| source-map-js | 1.2.2 | BSD-3-Clause | build/test only |  |  |
| stackback | 0.0.2 | MIT | build/test only |  |  |
| std-env | 4.3.0 | MIT | build/test only |  |  |
| tinybench | 2.9.0 | MIT | build/test only |  |  |
| tinyexec | 1.3.1 | MIT | build/test only |  |  |
| tinyglobby | 0.2.17 | MIT | build/test only |  |  |
| tinyrainbow | 3.2.0 | MIT | build/test only |  |  |
| typescript | 5.9.3 | Apache-2.0 | build/test only | yes |  |
| undici-types | 6.21.0 | MIT | build/test only |  |  |
| update-browserslist-db | 1.3.3 | MIT | build/test only |  |  |
| vite | 6.4.5 | MIT | build/test only | yes |  |
| vitest | 4.1.12 | MIT | build/test only | yes |  |
| why-is-node-running | 2.3.0 | MIT | build/test only |  |  |
| yallist | 3.1.1 | ISC | build/test only |  |  |
