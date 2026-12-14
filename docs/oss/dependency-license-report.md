# Dependency License Report — govcloud-migration-tool 0.1.0

Generated 2026-11-30 from `package-lock.json` (lockfile v3); license values are the SPDX expressions npm recorded for each resolved package.

- Total packages: **265** (117 shipped in the app, 148 build/test only)
- "Shipped" = transitive closure of runtime `dependencies` plus `electron`, `react`, `react-dom`, `react-markdown` and `remark-gfm` (bundled into the packaged app even though they are devDependencies).
- "Platform optional" packages are OS/CPU-specific binaries (e.g. rolldown, lightningcss) — only the one matching the build machine is installed.

## Summary — shipped
| License | Packages |
|---|---|
| MIT | 112 |
| ISC | 3 |
| BSD-2-Clause | 1 |
| Apache-2.0 | 1 |

## Summary — build/test only
| License | Packages |
|---|---|
| MIT | 104 |
| Apache-2.0 | 24 |
| MPL-2.0 | 12 |
| ISC | 5 |
| CC-BY-4.0 ⚠️ | 1 |
| BSD-3-Clause | 1 |
| 0BSD ⚠️ | 1 |

## Licenses needing review (non-permissive or non-standard)
| Package | Version | License | Scope |
|---|---|---|---|
| caniuse-lite | 1.0.30001828 | CC-BY-4.0 | build/test only |
| tslib | 2.9.1 | 0BSD | build/test only |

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
| @types/node | 24.19.4 | MIT | shipped | yes |  |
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
| electron | 45.5.0 | MIT | shipped | yes |  |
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
| longest-streak | 3.1.0 | MIT | shipped |  |  |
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
| react | 19.3.1 | MIT | shipped | yes |  |
| react-dom | 19.3.1 | MIT | shipped | yes |  |
| react-markdown | 10.1.0 | MIT | shipped | yes |  |
| remark-gfm | 4.0.1 | MIT | shipped | yes |  |
| remark-parse | 11.0.0 | MIT | shipped |  |  |
| remark-rehype | 11.1.2 | MIT | shipped |  |  |
| remark-stringify | 11.0.0 | MIT | shipped |  |  |
| scheduler | 0.28.0 | MIT | shipped |  |  |
| semver | 7.8.5 | ISC | shipped |  |  |
| space-separated-tokens | 2.0.2 | MIT | shipped |  |  |
| stringify-entities | 4.0.4 | MIT | shipped |  |  |
| style-to-object | 2.0.2 | MIT | shipped |  |  |
| sumchecker | 3.0.1 | Apache-2.0 | shipped |  |  |
| trim-lines | 3.0.1 | MIT | shipped |  |  |
| trough | 2.2.0 | MIT | shipped |  |  |
| undici | 7.30.1 | MIT | shipped |  | yes |
| undici-types | 7.24.6 | MIT | shipped |  |  |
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
| @babel/core | 7.29.16 | MIT | build/test only |  |  |
| @babel/generator | 7.29.16 | MIT | build/test only |  |  |
| @babel/helper-compilation-targets | 7.29.13 | MIT | build/test only |  |  |
| @babel/helper-globals | 7.29.7 | MIT | build/test only |  |  |
| @babel/helper-module-imports | 7.29.7 | MIT | build/test only |  |  |
| @babel/helper-module-transforms | 7.29.16 | MIT | build/test only |  |  |
| @babel/helper-plugin-utils | 7.29.7 | MIT | build/test only |  |  |
| @babel/helper-string-parser | 7.29.15 | MIT | build/test only |  |  |
| @babel/helper-validator-identifier | 7.29.7 | MIT | build/test only |  |  |
| @babel/helper-validator-option | 7.29.7 | MIT | build/test only |  |  |
| @babel/helpers | 7.29.16 | MIT | build/test only |  |  |
| @babel/parser | 7.29.15 | MIT | build/test only |  |  |
| @babel/plugin-transform-arrow-functions | 7.29.7 | MIT | build/test only |  |  |
| @babel/template | 7.29.7 | MIT | build/test only |  |  |
| @babel/traverse | 7.29.16 | MIT | build/test only |  |  |
| @babel/types | 7.29.15 | MIT | build/test only |  |  |
| @emnapi/core | 2.0.0-beta.2 | MIT | build/test only |  | yes |
| @emnapi/runtime | 2.0.0-beta.2 | MIT | build/test only |  | yes |
| @emnapi/wasi-threads | 2.2.0 | MIT | build/test only |  | yes |
| @jridgewell/gen-mapping | 0.3.13 | MIT | build/test only |  |  |
| @jridgewell/remapping | 2.3.5 | MIT | build/test only |  |  |
| @jridgewell/resolve-uri | 3.1.3 | MIT | build/test only |  |  |
| @jridgewell/sourcemap-codec | 1.6.0 | MIT | build/test only |  |  |
| @jridgewell/trace-mapping | 0.3.31 | MIT | build/test only |  |  |
| @napi-rs/wasm-runtime | 1.2.6 | MIT | build/test only |  | yes |
| @oxc-project/types | 0.156.0 | MIT | build/test only |  |  |
| @oxc-project/types | 0.160.0 | MIT | build/test only |  |  |
| @rolldown/binding-android-arm-eabi | 1.2.19 | MIT | build/test only |  | yes |
| @rolldown/binding-android-arm-eabi | 1.3.4 | MIT | build/test only |  | yes |
| @rolldown/binding-android-arm64 | 1.2.19 | MIT | build/test only |  | yes |
| @rolldown/binding-android-arm64 | 1.3.4 | MIT | build/test only |  | yes |
| @rolldown/binding-darwin-arm64 | 1.2.19 | MIT | build/test only |  | yes |
| @rolldown/binding-darwin-arm64 | 1.3.4 | MIT | build/test only |  | yes |
| @rolldown/binding-darwin-x64 | 1.2.19 | MIT | build/test only |  | yes |
| @rolldown/binding-darwin-x64 | 1.3.4 | MIT | build/test only |  | yes |
| @rolldown/binding-freebsd-x64 | 1.2.19 | MIT | build/test only |  | yes |
| @rolldown/binding-freebsd-x64 | 1.3.4 | MIT | build/test only |  | yes |
| @rolldown/binding-linux-arm-gnueabihf | 1.2.19 | MIT | build/test only |  | yes |
| @rolldown/binding-linux-arm-gnueabihf | 1.3.4 | MIT | build/test only |  | yes |
| @rolldown/binding-linux-arm64-gnu | 1.2.19 | MIT | build/test only |  | yes |
| @rolldown/binding-linux-arm64-gnu | 1.3.4 | MIT | build/test only |  | yes |
| @rolldown/binding-linux-arm64-musl | 1.2.19 | MIT | build/test only |  | yes |
| @rolldown/binding-linux-arm64-musl | 1.3.4 | MIT | build/test only |  | yes |
| @rolldown/binding-linux-ppc64-gnu | 1.2.19 | MIT | build/test only |  | yes |
| @rolldown/binding-linux-ppc64-gnu | 1.3.4 | MIT | build/test only |  | yes |
| @rolldown/binding-linux-s390x-gnu | 1.2.19 | MIT | build/test only |  | yes |
| @rolldown/binding-linux-s390x-gnu | 1.3.4 | MIT | build/test only |  | yes |
| @rolldown/binding-linux-x64-gnu | 1.2.19 | MIT | build/test only |  | yes |
| @rolldown/binding-linux-x64-gnu | 1.3.4 | MIT | build/test only |  | yes |
| @rolldown/binding-linux-x64-musl | 1.2.19 | MIT | build/test only |  | yes |
| @rolldown/binding-linux-x64-musl | 1.3.4 | MIT | build/test only |  | yes |
| @rolldown/binding-openharmony-arm64 | 1.2.19 | MIT | build/test only |  | yes |
| @rolldown/binding-openharmony-arm64 | 1.3.4 | MIT | build/test only |  | yes |
| @rolldown/binding-wasm32-wasi | 1.2.19 | MIT | build/test only |  | yes |
| @rolldown/binding-wasm32-wasi | 1.3.4 | MIT | build/test only |  | yes |
| @rolldown/binding-win32-arm64-msvc | 1.2.19 | MIT | build/test only |  | yes |
| @rolldown/binding-win32-arm64-msvc | 1.3.4 | MIT | build/test only |  | yes |
| @rolldown/binding-win32-x64-msvc | 1.2.19 | MIT | build/test only |  | yes |
| @rolldown/binding-win32-x64-msvc | 1.3.4 | MIT | build/test only |  | yes |
| @rolldown/pluginutils | 1.1.1 | MIT | build/test only |  |  |
| @tybys/wasm-util | 0.10.5 | MIT | build/test only |  | yes |
| @types/adm-zip | 0.5.8 | MIT | build/test only | yes |  |
| @types/chai | 5.2.3 | MIT | build/test only |  |  |
| @types/deep-eql | 4.0.2 | MIT | build/test only |  |  |
| @types/react | 19.3.3 | MIT | build/test only | yes |  |
| @types/react-dom | 19.3.0 | MIT | build/test only | yes |  |
| @typescript/typescript-aix-ppc64 | 7.0.2 | Apache-2.0 | build/test only |  | yes |
| @typescript/typescript-darwin-arm64 | 7.0.2 | Apache-2.0 | build/test only |  | yes |
| @typescript/typescript-darwin-x64 | 7.0.2 | Apache-2.0 | build/test only |  | yes |
| @typescript/typescript-freebsd-arm64 | 7.0.2 | Apache-2.0 | build/test only |  | yes |
| @typescript/typescript-freebsd-x64 | 7.0.2 | Apache-2.0 | build/test only |  | yes |
| @typescript/typescript-linux-arm | 7.0.2 | Apache-2.0 | build/test only |  | yes |
| @typescript/typescript-linux-arm64 | 7.0.2 | Apache-2.0 | build/test only |  | yes |
| @typescript/typescript-linux-loong64 | 7.0.2 | Apache-2.0 | build/test only |  | yes |
| @typescript/typescript-linux-mips64el | 7.0.2 | Apache-2.0 | build/test only |  | yes |
| @typescript/typescript-linux-ppc64 | 7.0.2 | Apache-2.0 | build/test only |  | yes |
| @typescript/typescript-linux-riscv64 | 7.0.2 | Apache-2.0 | build/test only |  | yes |
| @typescript/typescript-linux-s390x | 7.0.2 | Apache-2.0 | build/test only |  | yes |
| @typescript/typescript-linux-x64 | 7.0.2 | Apache-2.0 | build/test only |  | yes |
| @typescript/typescript-netbsd-arm64 | 7.0.2 | Apache-2.0 | build/test only |  | yes |
| @typescript/typescript-netbsd-x64 | 7.0.2 | Apache-2.0 | build/test only |  | yes |
| @typescript/typescript-openbsd-arm64 | 7.0.2 | Apache-2.0 | build/test only |  | yes |
| @typescript/typescript-openbsd-x64 | 7.0.2 | Apache-2.0 | build/test only |  | yes |
| @typescript/typescript-sunos-x64 | 7.0.2 | Apache-2.0 | build/test only |  | yes |
| @typescript/typescript-win32-arm64 | 7.0.2 | Apache-2.0 | build/test only |  | yes |
| @typescript/typescript-win32-x64 | 7.0.2 | Apache-2.0 | build/test only |  | yes |
| @vitejs/plugin-react | 6.3.0 | MIT | build/test only | yes |  |
| @vitest/mocker | 5.1.2 | MIT | build/test only |  |  |
| @vitest/spy | 5.1.2 | MIT | build/test only |  |  |
| assertion-error | 2.0.1 | MIT | build/test only |  |  |
| baseline-browser-mapping | 2.11.40 | Apache-2.0 | build/test only |  |  |
| browserslist | 4.29.6 | MIT | build/test only |  |  |
| cac | 7.1.1 | MIT | build/test only |  |  |
| caniuse-lite | 1.0.30001828 | CC-BY-4.0 | build/test only |  |  |
| chai | 6.3.0 | MIT | build/test only |  |  |
| convert-source-map | 2.0.0 | MIT | build/test only |  |  |
| csstype | 3.2.3 | MIT | build/test only |  |  |
| detect-libc | 2.1.2 | Apache-2.0 | build/test only |  |  |
| electron-to-chromium | 1.5.495 | ISC | build/test only |  |  |
| electron-vite | 6.0.0 | MIT | build/test only | yes |  |
| es-module-lexer | 2.3.2 | MIT | build/test only |  |  |
| escalade | 3.2.0 | MIT | build/test only |  |  |
| estree-walker | 3.0.3 | MIT | build/test only |  |  |
| expect-type | 1.4.0 | Apache-2.0 | build/test only |  |  |
| fdir | 6.5.0 | MIT | build/test only |  |  |
| fsevents | 2.3.3 | MIT | build/test only |  | yes |
| gensync | 1.0.0-beta.2 | MIT | build/test only |  |  |
| js-tokens | 4.0.0 | MIT | build/test only |  |  |
| jsesc | 3.1.0 | MIT | build/test only |  |  |
| json5 | 2.2.3 | MIT | build/test only |  |  |
| lightningcss | 1.33.0 | MPL-2.0 | build/test only |  |  |
| lightningcss-android-arm64 | 1.33.0 | MPL-2.0 | build/test only |  | yes |
| lightningcss-darwin-arm64 | 1.33.0 | MPL-2.0 | build/test only |  | yes |
| lightningcss-darwin-x64 | 1.33.0 | MPL-2.0 | build/test only |  | yes |
| lightningcss-freebsd-x64 | 1.33.0 | MPL-2.0 | build/test only |  | yes |
| lightningcss-linux-arm-gnueabihf | 1.33.0 | MPL-2.0 | build/test only |  | yes |
| lightningcss-linux-arm64-gnu | 1.33.0 | MPL-2.0 | build/test only |  | yes |
| lightningcss-linux-arm64-musl | 1.33.0 | MPL-2.0 | build/test only |  | yes |
| lightningcss-linux-x64-gnu | 1.33.0 | MPL-2.0 | build/test only |  | yes |
| lightningcss-linux-x64-musl | 1.33.0 | MPL-2.0 | build/test only |  | yes |
| lightningcss-win32-arm64-msvc | 1.33.0 | MPL-2.0 | build/test only |  | yes |
| lightningcss-win32-x64-msvc | 1.33.0 | MPL-2.0 | build/test only |  | yes |
| lru-cache | 5.1.1 | ISC | build/test only |  |  |
| magic-string | 1.4.5 | MIT | build/test only |  |  |
| nanoid | 3.3.20 | MIT | build/test only |  |  |
| napi-windows-process-start-time | 0.1.0 | MIT | build/test only |  | yes |
| node-releases | 2.0.66 | MIT | build/test only |  |  |
| obug | 3.0.0 | MIT | build/test only |  |  |
| picocolors | 1.1.1 | ISC | build/test only |  |  |
| picomatch | 4.0.7 | MIT | build/test only |  |  |
| postcss | 8.5.34 | MIT | build/test only |  |  |
| rolldown | 1.2.19 | MIT | build/test only |  |  |
| rolldown | 1.3.4 | MIT | build/test only |  |  |
| semver | 6.3.2 | ISC | build/test only |  |  |
| source-map-js | 1.2.4 | BSD-3-Clause | build/test only |  |  |
| std-env | 4.3.0 | MIT | build/test only |  |  |
| tinybench | 6.2.5 | MIT | build/test only |  |  |
| tinyexec | 1.3.1 | MIT | build/test only |  |  |
| tinyglobby | 0.2.17 | MIT | build/test only |  |  |
| tslib | 2.9.1 | 0BSD | build/test only |  | yes |
| typescript | 7.0.2 | Apache-2.0 | build/test only | yes |  |
| update-browserslist-db | 1.4.0 | MIT | build/test only |  |  |
| vite | 8.4.0 | MIT | build/test only | yes |  |
| vitest | 5.1.2 | MIT | build/test only | yes |  |
| why-is-node-running | 3.2.1 | MIT | build/test only |  |  |
| yallist | 3.1.1 | ISC | build/test only |  |  |
