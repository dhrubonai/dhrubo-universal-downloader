#!/usr/bin/env python3
"""Bundle the ES-module Worker into a single self-contained worker.js.
- Each ./relative file is inlined exactly once.
- `export ` keywords are stripped (everything becomes top-level decls).
- `export default { ... }` is preserved as the module default export (ESM upload).
"""
import re, os

SRC = "worker/src"
ENTRY = "index.js"

def strip_imports(js):
    # Remove import statements (single-line and multi-line) without eating file body.
    # Multi-line: import {\n  ...\n} from "./x.js";
    js = re.sub(r'^\s*import\s+\{[^}]*\}\s+from\s+"[^"]+";?\s*\n', '', js, flags=re.M)
    # Single-line: import x from "./y.js";  or  import "./z.js";
    js = re.sub(r'^\s*import\s+.*?from\s+"[^"]+";?\s*\n', '', js, flags=re.M)
    js = re.sub(r'^\s*import\s+"[^"]+";?\s*\n', '', js, flags=re.M)
    return js

def strip_export(js):
    js = re.sub(r'^(\s*)export\s+(function|const|let|var|class|async\s+function)\b', r'\1\2', js, flags=re.M)
    return js

def main():
    seen = set()

    def load(name):
        if name in seen:
            return ""
        seen.add(name)
        with open(os.path.join(SRC, name)) as f:
            js = f.read()
        deps = re.findall(r'from\s+"(\./[^"]+)"', js)
        js = strip_imports(js)
        body = []
        for d in deps:
            sub = load(d)
            if sub:
                body.append(sub)
        body.append(f"/* ===== inlined: {name} ===== */\n{strip_export(js)}")
        return "\n\n".join(b for b in body if b)

    with open(os.path.join(SRC, ENTRY)) as f:
        main_js = f.read()
    entry_deps = re.findall(r'from\s+"(\./[^"]+)"', main_js)
    main_js = strip_imports(main_js)
    parts = []
    for d in entry_deps:
        s = load(d)
        if s:
            parts.append(s)
    parts.append(f"/* ===== entry: {ENTRY} ===== */\n{main_js}")
    bundled = "\n\n".join(parts)

    os.makedirs("worker/dist", exist_ok=True)
    with open("worker/dist/worker.js", "w") as f:
        f.write(bundled)
    print(f"wrote worker/dist/worker.js ({len(bundled)} bytes)")

if __name__ == "__main__":
    main()
