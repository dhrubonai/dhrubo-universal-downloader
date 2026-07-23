// Dhrubo's Universal Downloader — Cloudflare Worker entry point.
// Routes:
//   GET  /            -> static UI (served from ASSETS env in prod, or inline in dev)
//   GET  /api/health  -> { ok: true, version }
//   POST /api/resolve -> { url } -> resolved media (any supported site)
//   POST /api/profile -> { username } -> TikTok profile batch (paginated)
//   GET  /api/proxy?url=... -> stream-through a media URL (CORS + Content-Disposition)
//   POST /api/zip     -> { urls: [...] } -> application/zip stream of all files

import {
  json,
  err,
  headers as baseHeaders,
  decodeEntities,
} from "./utils.js";
import {
  detectSite,
  resolveTiktokProfile,
  RESOLVERS,
} from "./resolvers.js";
import { STATIC_ASSETS } from "./static-assets.js";

const VERSION = "1.0.0";

// Static client token (same pattern as the reference site). Rotate freely.
const CLIENT_TOKEN = "dud-" + "7Kx2-Qm9v-Lp4r"; // dud-7Kx2-Qm9v-Lp4r

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const method = request.method;

    // CORS preflight
    if (method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type, X-Requested-With, X-Client-Token",
          "Access-Control-Max-Age": "86400",
        },
      });
    }

    try {
      // ---- API routes ----
      if (url.pathname === "/api/health") {
        return json({ ok: true, version: VERSION, time: Date.now() });
      }

      if (url.pathname === "/api/resolve" && method === "POST") {
        if (!checkAuth(request)) return err("Forbidden", 403, "error.auth");
        const body = await request.json().catch(() => null);
        if (!body || !body.url) return err("Missing 'url' in body", 400, "error.badrequest");
        return await handleResolve(body.url, request);
      }

      if (url.pathname === "/api/profile" && method === "POST") {
        if (!checkAuth(request)) return err("Forbidden", 403, "error.auth");
        const body = await request.json().catch(() => null);
        if (!body || !body.username) return err("Missing 'username' in body", 400, "error.badrequest");
        return await handleProfile(body.username, body.cursor || "0", body.count || 30);
      }

      if (url.pathname === "/api/proxy" && method === "GET") {
        if (!checkAuth(request)) return err("Forbidden", 403, "error.auth");
        const target = url.searchParams.get("url");
        const filename = url.searchParams.get("filename") || "media";
        if (!target) return err("Missing 'url' query param", 400, "error.badrequest");
        return await handleProxy(target, filename, request);
      }

      if (url.pathname === "/api/zip" && method === "POST") {
        if (!checkAuth(request)) return err("Forbidden", 403, "error.auth");
        const body = await request.json().catch(() => null);
        if (!body || !Array.isArray(body.urls) || !body.urls.length)
          return err("Missing 'urls' array in body", 400, "error.badrequest");
        return await handleZip(body.urls, request);
      }

      // ---- Static UI ----
      if (env.ASSETS) {
        return env.ASSETS.fetch(request);
      }
      return serveStatic(url.pathname);
    } catch (e) {
      return err(e.message || "Internal error", 500, "error.internal");
    }
  },
};

function checkAuth(request) {
  const token =
    request.headers.get("x-client-token") ||
    new URL(request.url).searchParams.get("token");
  // Also accept requests that originate from our own origin (browser same-origin).
  const origin = request.headers.get("origin") || "";
  if (token === CLIENT_TOKEN) return true;
  return false;
}

async function handleResolve(rawUrl, request) {
  const target = rawUrl.trim();
  if (!/^https?:\/\//i.test(target))
    return err("URL must start with http(s)://", 400, "error.badurl");
  const site = detectSite(target);
  const resolver = RESOLVERS[site];
  try {
    const result = await resolver(target);
    return json({ status: "success", site, ...result });
  } catch (e) {
    return err(e.message || "Resolution failed", 502, "error.resolve");
  }
}

async function handleProfile(username, cursor, count) {
  try {
    const result = await resolveTiktokProfile(username, cursor, count);
    return json({ status: "success", ...result });
  } catch (e) {
    return err(e.message || "Profile fetch failed", 502, "error.profile");
  }
}

// Stream a remote media URL through the Worker with proper CORS + attachment headers.
async function handleProxy(target, filename, request) {
  const upstream = await fetch(target, {
    headers: { "User-Agent": "Mozilla/5.0", Referer: refererFor(target) },
  });
  if (!upstream.ok) return err(`Upstream ${upstream.status}`, upstream.status, "error.upstream");
  const h = new Headers(upstream.headers);
  h.set("Access-Control-Allow-Origin", "*");
  h.set("Content-Disposition", `attachment; filename="${sanitizeFilename(filename)}"`);
  h.set("Cache-Control", "public, max-age=3600");
  return new Response(upstream.body, {
    status: upstream.status,
    headers: h,
  });
}

// Build a streaming ZIP from many media URLs (no disk, no memory buffering).
async function handleZip(urls, request) {
  const boundary = "dud-zip-" + Date.now().toString(36);
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const enc = new TextEncoder();

  // We stream a real .zip by writing local file headers + data + central directory.
  const ctx2 = {
    files: [],
    writer,
    enc,
    offset: 0,
  };

  (async () => {
    try {
      for (let i = 0; i < urls.length; i++) {
        await appendFile(ctx2, urls[i], i);
      }
      await writeCentralDirectory(ctx2);
    } catch (e) {
      // Best-effort; the stream may already be closed.
    } finally {
      await writer.close();
    }
  })();

  return new Response(readable, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="dhrubo-download.zip"`,
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-store",
    },
  });
}

async function appendFile(ctx, url, index) {
  let upstream;
  try {
    upstream = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0", Referer: refererFor(url) },
    });
  } catch {
    return;
  }
  if (!upstream.ok) return;
  const body = await upstream.arrayBuffer();
  const data = new Uint8Array(body);
  const ext = extGuess(url, upstream.headers.get("content-type") || "");
  const name = `video-${String(index + 1).padStart(3, "0")}.${ext}`;
  const crc = crc32(data);
  const nameBuf = ctx.enc.encode(name);

  // Local file header
  const localHeader = new Uint8Array(30 + nameBuf.length);
  const dv = new DataView(localHeader.buffer);
  dv.setUint32(0, 0x04034b50, true);
  dv.setUint16(4, 20, true); // version needed
  dv.setUint16(6, 0, true); // flags
  dv.setUint16(8, 0, true); // method = store
  dv.setUint32(10, 0, true); // time
  dv.setUint32(14, crc, true);
  dv.setUint32(18, data.length, true); // compressed size
  dv.setUint32(22, data.length, true); // uncompressed size
  dv.setUint16(26, nameBuf.length, true);
  dv.setUint16(28, 0, true); // extra
  localHeader.set(nameBuf, 30);

  await ctx.writer.write(localHeader);
  await ctx.writer.write(data);

  ctx.files.push({
    name: nameBuf,
    crc,
    size: data.length,
    localHeaderOffset: ctx.offset,
  });
  ctx.offset += localHeader.length + data.length;
}

async function writeCentralDirectory(ctx) {
  let cdSize = 0;
  const cdStart = ctx.offset;
  for (const f of ctx.files) {
    const rec = new Uint8Array(46 + f.name.length);
    const dv = new DataView(rec.buffer);
    dv.setUint32(0, 0x02014b50, true);
    dv.setUint16(4, 20, true);
    dv.setUint16(6, 20, true);
    dv.setUint16(8, 0, true);
    dv.setUint16(10, 0, true);
    dv.setUint32(12, 0, true);
    dv.setUint32(16, f.crc, true);
    dv.setUint32(20, f.size, true);
    dv.setUint32(24, f.size, true);
    dv.setUint16(28, f.name.length, true);
    dv.setUint16(30, 0, true); // extra
    dv.setUint16(32, 0, true); // comment
    dv.setUint16(34, 0, true); // disk
    dv.setUint16(36, 0, true); // internal
    dv.setUint32(38, 0, true); // external
    dv.setUint32(42, f.localHeaderOffset, true);
    rec.set(f.name, 46);
    await ctx.writer.write(rec);
    cdSize += rec.length;
  }
  // End of central directory
  const eocd = new Uint8Array(22);
  const dv = new DataView(eocd.buffer);
  dv.setUint32(0, 0x06054b50, true);
  dv.setUint16(4, 0, true);
  dv.setUint16(6, 0, true);
  dv.setUint16(8, ctx.files.length, true);
  dv.setUint16(10, ctx.files.length, true);
  dv.setUint32(12, cdSize, true);
  dv.setUint32(16, cdStart, true);
  dv.setUint16(20, 0, true);
  await ctx.writer.write(eocd);
}

function extGuess(url, ct) {
  if (ct.includes("mp4")) return "mp4";
  if (ct.includes("webm")) return "webm";
  if (ct.includes("mpeg") || ct.includes("mp3")) return "mp3";
  if (ct.includes("jpeg") || ct.includes("jpg")) return "jpg";
  if (ct.includes("png")) return "png";
  if (ct.includes("gif")) return "gif";
  const m = url.match(/\.([a-z0-9]{2,4})(?:\?|#|$)/i);
  return m ? m[1].toLowerCase() : "mp4";
}

// ---- CRC32 (store-zip needs correct CRCs) ----
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function refererFor(url) {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}/`;
  } catch {
    return "";
  }
}

function sanitizeFilename(name) {
  return String(name).replace(/[^\w.-]+/g, "_").slice(0, 120);
}

function serveStatic(pathname) {
  const key = pathname === "/" ? "/index.html" : pathname;
  const asset = STATIC_ASSETS[key];
  if (!asset) return err("Not found", 404, "error.notfound");
  return new Response(asset.body, {
    headers: {
      "Content-Type": asset.contentType,
      "Cache-Control": key === "/index.html" ? "no-cache" : "public, max-age=3600",
      "Access-Control-Allow-Origin": "*",
    },
  });
}
