# Dependency stubs

Empty local packages that replace optional third-party dependencies through `overrides` in the root
`package.json`. Each stub keeps the original package name, so the dependency chain behind it leaves
`package-lock.json`.

| Stub | Replaces | Why |
|---|---|---|
| `rolldown-binding-wasm32-wasi/` | `@rolldown/binding-wasm32-wasi`, Rolldown's optional WebAssembly fallback (used by Vite 8 and electron-vite 6) | It only installs on `cpu=wasm32` runtimes such as browser-based IDEs, never on macOS, Windows or Linux. Its dependencies (`@emnapi/*`, `@napi-rs/wasm-runtime`, `@tybys/wasm-util`) bring in `tslib`, whose 0BSD license isn't on this project's list of preferred licenses (Apache-2.0, BSD, MIT, ISC, MPL). |

Building on Rolldown's native bindings (`@rolldown/binding-<platform>`) is unaffected. If a Rolldown update
starts depending on the wasm binding in a different way, remove the override and the stub and look at the
dependency again.
