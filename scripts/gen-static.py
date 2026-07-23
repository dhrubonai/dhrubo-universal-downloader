#!/usr/bin/env python3
"""Inline the worker/public/* static assets into worker/src/static-assets.js
so the Worker can serve the UI in a single deploy with no external asset binding.
Run after editing anything in worker/public/."""
import base64, json, os

FILES = {
    "/index.html": "worker/public/index.html",
    "/youtube-cipher.js": "worker/public/youtube-cipher.js",
    "/icon.svg": "worker/public/icon.svg",
}
CT = {
    "/index.html": "text/html; charset=utf-8",
    "/youtube-cipher.js": "application/javascript; charset=utf-8",
    "/icon.svg": "image/svg+xml",
}

def main():
    out = [
        "// AUTO-GENERATED. Inlined static assets for single-file Worker deploy.",
        "// Regenerate with: python3 scripts/gen-static.py",
        "",
        "function b64(s){return Uint8Array.from(atob(s),c=>c.charCodeAt(0));}",
        "const dec = new TextDecoder();",
    ]
    entries = []
    for key, path in FILES.items():
        with open(path, "rb") as f:
            data = f.read()
        b64 = base64.b64encode(data).decode("ascii")
        entries.append(
            f'  {json.dumps(key)}: {{ contentType: {json.dumps(CT[key])}, '
            f'body: dec.decode(b64({json.dumps(b64)})) }}'
        )
    out.append("export const STATIC_ASSETS = {")
    out.append(",\n".join(entries))
    out.append("};")
    os.makedirs("worker/src", exist_ok=True)
    with open("worker/src/static-assets.js", "w") as f:
        f.write("\n".join(out) + "\n")
    print("regenerated worker/src/static-assets.js")

if __name__ == "__main__":
    main()
