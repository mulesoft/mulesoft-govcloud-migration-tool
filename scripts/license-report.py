#!/usr/bin/env python3
# Copyright (c) 2026, Salesforce, Inc.
# SPDX-License-Identifier: Apache-2.0
# For full license text, see the LICENSE.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0

# Regenerates the dependency license report (docs/oss/dependency-license-report.md and .csv) from
# package-lock.json. Regenerate it whenever package.json or package-lock.json changes.
# Licenses are the SPDX expressions npm recorded in the lockfile;
# repository URLs come from the installed packages, so run `npm install` first.
#
# Usage, from the repo root:
#   python3 scripts/license-report.py                     write the report, dated today
#   python3 scripts/license-report.py --date 2026-11-30   write it with a given date
#   python3 scripts/license-report.py --check             exit 1 if the report is out of date
#                                                         (the generated date is ignored)

import argparse
import datetime
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
LOCKFILE = ROOT / "package-lock.json"
OUT_MD = ROOT / "docs" / "oss" / "dependency-license-report.md"
OUT_CSV = ROOT / "docs" / "oss" / "dependency-license-report.csv"

# devDependencies bundled into the packaged app, so they count as shipped (§6).
EXTRA_SHIPPED = ["electron", "react", "react-dom", "react-markdown", "remark-gfm"]
# The licenses §6 allows; anything else is flagged for review.
ALLOWED = {"MIT", "ISC", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "MPL-2.0"}
SCOPE_ORDER = {"shipped": 0, "build/test only": 1}
DATE_LINE = re.compile(r"^Generated \d{4}-\d{2}-\d{2} ", re.M)


def name_of(path):
    return path.split("node_modules/")[-1]


def resolve(pkgs, from_path, dep):
    """Where Node would find `dep` when required from the package at `from_path`."""
    base = from_path
    while True:
        cand = (base + "/node_modules/" + dep) if base else ("node_modules/" + dep)
        if cand in pkgs:
            return cand
        if not base:
            return None
        idx = base.rfind("/node_modules/")
        base = base[:idx] if idx >= 0 else ""


def shipped_paths(pkgs):
    root = pkgs[""]
    stack = [resolve(pkgs, "", d) for d in list(root.get("dependencies", {})) + EXTRA_SHIPPED]
    seen = set()
    while stack:
        p = stack.pop()
        if not p or p in seen:
            continue
        seen.add(p)
        info = pkgs[p]
        for kind in ("dependencies", "optionalDependencies"):
            for d in info.get(kind, {}):
                stack.append(resolve(pkgs, p, d))
    return seen


def repository(path):
    pj = ROOT / path / "package.json"
    if not pj.exists():
        return ""
    r = json.loads(pj.read_text()).get("repository", "")
    if isinstance(r, dict):
        r = r.get("url", "")
    r = re.sub(r"^git\+", "", r)
    r = re.sub(r"^ssh://git@", "https://", r)
    return re.sub(r"\.git$", "", r)


def collect(lock):
    pkgs = lock["packages"]
    root = pkgs[""]
    shipped = shipped_paths(pkgs)
    direct = set(root.get("dependencies", {})) | set(root.get("devDependencies", {}))
    rows = []
    for path, info in pkgs.items():
        # Skip the root and npm's link entries (they point at a local package listed separately).
        if not path or info.get("link"):
            continue
        local = "node_modules/" not in path  # a file: package inside the repo, e.g. stubs/
        name = info["name"] if local else name_of(path)
        lic = info.get("license", "UNKNOWN")
        rows.append({
            "name": name,
            "version": info["version"],
            "license": lic,
            "scope": "shipped" if path in shipped else "build/test only",
            "direct": "yes" if (local or path.count("node_modules/") == 1) and name in direct else "",
            "opt": "yes" if info.get("optional") else "",
            "flag": "" if lic in ALLOWED else "REVIEW",
            "repo": repository(path),
        })
    # Stable sort: two versions of one package keep their lockfile order.
    rows.sort(key=lambda r: (SCOPE_ORDER[r["scope"]], r["name"]))
    return rows


def license_counts(rows, scope):
    counts = {}
    for r in rows:
        if r["scope"] == scope:
            counts[r["license"]] = counts.get(r["license"], 0) + 1
    return sorted(counts.items(), key=lambda kv: -kv[1])


def render_md(lock, rows, date):
    root = lock["packages"][""]
    n_shipped = sum(r["scope"] == "shipped" for r in rows)
    out = [
        f"# Dependency License Report — {root['name']} {root['version']}\n",
        f"Generated {date} from `package-lock.json` (lockfile v{lock['lockfileVersion']}); license values are the SPDX expressions npm recorded for each resolved package.\n",
        f"- Total packages: **{len(rows)}** ({n_shipped} shipped in the app, {len(rows) - n_shipped} build/test only)",
        "- \"Shipped\" = transitive closure of runtime `dependencies` plus `electron`, `react`, `react-dom`, `react-markdown` and `remark-gfm` (bundled into the packaged app even though they are devDependencies).",
        "- \"Platform optional\" packages are OS/CPU-specific binaries (e.g. rolldown, lightningcss) — only the one matching the build machine is installed.",
    ]
    if any(r["version"].endswith("-stub") for r in rows):
        out.append("- `-stub` versions are empty local packages in `stubs/` that replace an optional dependency through `overrides` in `package.json`; see [stubs/README.md](../../stubs/README.md).")
    out.append("")
    for scope in ("shipped", "build/test only"):
        out += [f"## Summary — {scope}", "| License | Packages |", "|---|---|"]
        out += [f"| {lic}{'' if lic in ALLOWED else ' ⚠️'} | {n} |" for lic, n in license_counts(rows, scope)]
        out.append("")
    out += [
        "## Licenses needing review (non-permissive or non-standard)",
        "| Package | Version | License | Scope |",
        "|---|---|---|---|",
    ]
    out += [f"| {r['name']} | {r['version']} | {r['license']} | {r['scope']} |" for r in rows if r["flag"]]
    out += [
        "",
        "## Not covered by this report",
        "Electron's prebuilt binary bundles Chromium, Node.js, V8, FFmpeg and other components whose licenses are not npm metadata. Electron ships them in `node_modules/electron/dist/LICENSE` and `LICENSES.chromium.html`; that file must accompany any distributed build.\n",
        "## Full package list",
        "| Package | Version | License | Scope | Direct | Platform optional |",
        "|---|---|---|---|---|---|",
    ]
    out += [f"| {r['name']} | {r['version']} | {r['license']} | {r['scope']} | {r['direct']} | {r['opt']} |" for r in rows]
    return "\n".join(out) + "\n"


def render_csv(rows):
    cols = ("name", "version", "license", "scope", "direct", "opt", "flag", "repo")
    lines = ["name,version,license,scope,direct,platform_optional,flag,repository"]
    lines += [",".join('"%s"' % r[c] for c in cols) for r in rows]
    return "\n".join(lines) + "\n"


def main():
    ap = argparse.ArgumentParser(description="Regenerate docs/oss/dependency-license-report.{md,csv} from package-lock.json.")
    ap.add_argument("--date", default=datetime.date.today().isoformat(), help="date written in the report (default: today)")
    ap.add_argument("--check", action="store_true", help="don't write; exit 1 if the committed report is out of date")
    args = ap.parse_args()

    lock = json.loads(LOCKFILE.read_text())
    rows = collect(lock)
    md, csv = render_md(lock, rows, args.date), render_csv(rows)

    if args.check:
        current_md = OUT_MD.read_text() if OUT_MD.exists() else ""
        current_csv = OUT_CSV.read_text() if OUT_CSV.exists() else ""
        undated = lambda s: DATE_LINE.sub("Generated - ", s)
        stale = [p.relative_to(ROOT) for p, new, cur in ((OUT_MD, undated(md), undated(current_md)), (OUT_CSV, csv, current_csv)) if new != cur]
        for p in stale:
            print(f"out of date: {p} (run python3 scripts/license-report.py)")
        return 1 if stale else 0

    OUT_MD.write_text(md)
    OUT_CSV.write_text(csv)
    flagged = [r for r in rows if r["flag"]]
    print(f"{len(rows)} packages; {len(flagged)} need license review" + (": " + ", ".join(f"{r['name']} ({r['license']})" for r in flagged) if flagged else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main())
