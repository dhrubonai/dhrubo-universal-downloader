// Shared utilities for the Dhrubo's Universal Downloader Worker.

const UA_MOBILE =
  "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";
const UA_DESKTOP =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

export function headers(base = {}) {
  return {
    "User-Agent": UA_MOBILE,
    Accept:
      "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "sec-fetch-dest": "document",
    "sec-fetch-mode": "navigate",
    "sec-fetch-site": "none",
    ...base,
  };
}

export function desktopHeaders(base = {}) {
  return headers({ "User-Agent": UA_DESKTOP, ...base });
}

export function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-store",
      ...extra,
    },
  });
}

export function err(message, status = 400, code) {
  return json({ status: "error", error: { code: code || "error", message } }, status);
}

export async function fetchText(url, opts = {}, maxBytes = 2_000_000) {
  const res = await fetch(url, opts);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const ct = res.headers.get("content-type") || "";
  // Stream-read up to maxBytes to avoid OOM on huge pages.
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let out = "";
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    out += dec.decode(value, { stream: true });
    n += value.length;
    if (n >= maxBytes) {
      await reader.cancel();
      break;
    }
  }
  out += dec.decode();
  return { text: out, status: res.status, contentType: ct, finalUrl: res.url, headers: res.headers };
}

export async function fetchJson(url, opts = {}) {
  const res = await fetch(url, opts);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

// Extract the first JSON inside <script id="...">...</script> by id, or a JSON
// inside a tag whose content includes a marker string.
export function extractScriptJson(html, { id, marker } = {}) {
  if (id) {
    const re = new RegExp(
      `<script[^>]*id=["']${id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["'][^>]*>([\\s\\S]*?)</script>`,
      "i"
    );
    const m = html.match(re);
    if (m) return safeJson(m[1].trim());
  }
  if (marker) {
    const idx = html.indexOf(marker);
    if (idx !== -1) {
      // Find the surrounding JSON object.
      const start = html.indexOf("{", idx);
      if (start !== -1) return balancedJson(html, start);
    }
  }
  return null;
}

// Parse meta tags into an object: og:video -> ogVideo, twitter:player:stream -> twitterStream
export function parseMeta(html) {
  const meta = {};
  const re = /<meta[^>]+>/gi;
  let m;
  while ((m = re.exec(html))) {
    const tag = m[0];
    const prop =
      matchAttr(tag, "property") || matchAttr(tag, "name") || matchAttr(tag, "itemprop");
    const content = matchAttr(tag, "content");
    if (prop && content) meta[prop.toLowerCase()] = content;
  }
  // Also pull <link rel="image_src"> and <video src>/<source src>
  const linkRe = /<link[^>]+rel=["']image_src["'][^>]*>/i;
  const lm = html.match(linkRe);
  if (lm) {
    const href = matchAttr(lm[0], "href");
    if (href && !meta["og:image"]) meta["og:image"] = href;
  }
  return meta;
}

function matchAttr(tag, attr) {
  const re = new RegExp(`${attr}=["']([^"']*)["']`, "i");
  const m = tag.match(re);
  return m ? m[1] : null;
}

export function metaGet(meta, ...keys) {
  for (const k of keys) {
    const v = meta[k.toLowerCase()];
    if (v) return v;
  }
  return null;
}

// Read a balanced {...} starting at index start, returns the JSON string.
function balancedJson(s, start) {
  return balancedBraceSlice(s, start);
}

// Read a balanced {...} (respecting strings + escapes) starting at the brace
// at index start. Returns the substring including both braces, or null.
export function balancedBraceSlice(s, start) {
  if (s[start] !== "{") return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
    } else {
      if (c === '"') inStr = true;
      else if (c === "{") depth++;
      else if (c === "}") {
        depth--;
        if (depth === 0) return s.slice(start, i + 1);
      }
    }
  }
  return null;
}

export function safeJson(str) {
  try {
    return JSON.parse(str);
  } catch {
    return null;
  }
}

export function pickFormatBest(formats, prefer = "video/mp4") {
  if (!formats || !formats.length) return null;
  // Prefer mp4, highest bitrate/quality.
  const mp4 = formats.filter((f) => (f.mimeType || f.type || "").includes("mp4"));
  const pool = mp4.length ? mp4 : formats;
  return pool.sort((a, b) => (b.bitrate || b.quality || 0) - (a.bitrate || a.quality || 0))[0];
}

export function humanCount(n) {
  if (n == null) return null;
  n = Number(n);
  if (!isFinite(n)) return null;
  if (n >= 1e9) return (n / 1e9).toFixed(1).replace(/\.0$/, "") + "B";
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "K";
  return String(n);
}

// Decode HTML entities in a string (for titles/descriptions).
export function decodeEntities(s) {
  if (!s) return s;
  const map = { amp: "&", lt: "<", gt: ">", quot: String.fromCharCode(34), apos: String.fromCharCode(39), "#39": String.fromCharCode(39) };
  return String(s).replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, ent) => {
    if (ent[0] === "#") {
      const code =
        ent[1] === "x" || ent[1] === "X"
          ? parseInt(ent.slice(2), 16)
          : parseInt(ent.slice(1), 10);
      return String.fromCharCode(code);
    }
    return map[ent.toLowerCase()] || m;
  });
}
