import React, { useState, useRef, useCallback } from "react";
import { decipherFormat, youtubeNeedsCipher } from "./youtubeCipher.js";

// API base: empty string => same-origin (production, Pages served alongside Worker).
const API_BASE = import.meta.env.VITE_API_BASE || "";
const CLIENT_TOKEN = "dud-7Kx2-Qm9v-Lp4r";

const SAMPLES = [
  { label: "TikTok", url: "https://www.tiktok.com/@tiktok/video/7106594312292453675" },
  { label: "YouTube", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" },
  { label: "Instagram", url: "https://www.instagram.com/reel/CXXXXXXXX/" },
  { label: "X / Twitter", url: "https://x.com/elonmusk/status/1600000000000000000" },
  { label: "Reddit", url: "https://www.reddit.com/r/aww/comments/xxxxx/" },
];

const SUPPORTED = [
  ["TikTok", "video · profile · slides"],
  ["YouTube", "video · shorts · audio"],
  ["Instagram", "reels · posts · carousels"],
  ["X / Twitter", "video · images"],
  ["Reddit", "hosted video · galleries"],
  ["Pinterest", "pins · videos"],
  ["Vimeo", "progressive mp4"],
  ["SoundCloud", "audio"],
  ["Twitch", "clips"],
  ["Bilibili", "dash video"],
  ["Facebook", "public video"],
  ["Dailymotion", "video"],
  ["Streamable", "video"],
  ["1000+ more", "open-graph fallback"],
];

function api(path, opts) {
  const headers = { "Content-Type": "application/json", "X-Client-Token": CLIENT_TOKEN };
  if (opts?.headers) Object.assign(headers, opts.headers);
  return fetch(API_BASE + path, { ...opts, headers });
}

function downloadUrl(mediaUrl, filename) {
  // Route through the worker proxy to force download + fix CORS.
  const u = new URL(API_BASE + "/api/proxy");
  u.searchParams.set("url", mediaUrl);
  u.searchParams.set("filename", filename);
  u.searchParams.set("token", CLIENT_TOKEN);
  return u.toString();
}

export default function App() {
  const [url, setUrl] = useState("");
  const [mode, setMode] = useState("single"); // single | profile
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState(null); // {type:'info'|'err'|'work', text}
  const [result, setResult] = useState(null);
  const [batch, setBatch] = useState(null); // {items, done, total}
  const [zipProgress, setZipProgress] = useState(0);
  const busyRef = useRef(false);

  const submit = useCallback(
    async (e) => {
      e?.preventDefault();
      if (busyRef.current) return;
      const value = url.trim();
      if (!value) return;

      // Detect profile mode (TikTok @username or profile URL).
      const isTiktokProfile =
        /^@[\w.\-]+$/.test(value) ||
        /tiktok\.com\/@[\w.\-]+/.test(value) ||
        (mode === "profile" && /tiktok/i.test(value));

      busyRef.current = true;
      setLoading(true);
      setResult(null);
      setBatch(null);
      setZipProgress(0);

      try {
        if (isTiktokProfile) {
          const username = value.replace(/^.*@/, "").replace(/\/.*$/, "").trim();
          setStatus({ type: "work", text: `Fetching videos from @${username}…` });
          const all = [];
          let cursor = "0";
          let done = false;
          for (let page = 0; page < 20 && !done; page++) {
            const r = await api("/api/profile", {
              method: "POST",
              body: JSON.stringify({ username, cursor, count: 30 }),
            });
            const data = await r.json();
            if (!r.ok) throw new Error(data.error?.message || "Profile fetch failed");
            const items = data.items || [];
            all.push(...items);
            setBatch({ items: all, done: false, total: all.length });
            setStatus({
              type: "work",
              text: `${all.length} videos found — fetching more…`,
            });
            if (data.done || !data.nextCursor) {
              done = true;
            } else {
              cursor = data.nextCursor;
            }
          }
          setBatch({ items: all, done: true, total: all.length });
          setStatus({ type: "info", text: `${all.length} videos ready. Download all as a ZIP.` });
        } else {
          setStatus({ type: "work", text: "Resolving media…" });
          const r = await api("/api/resolve", {
            method: "POST",
            body: JSON.stringify({ url: value }),
          });
          const data = await r.json();
          if (!r.ok)
            throw new Error(data.error?.message || "Could not resolve this link");
          setResult(data);
          setStatus(null);
        }
      } catch (e) {
        setStatus({ type: "err", text: e.message });
      } finally {
        setLoading(false);
        busyRef.current = false;
      }
    },
    [url, mode]
  );

  async function downloadZip() {
    if (!batch || !batch.items.length) return;
    const urls = batch.items
      .map((it) => it.media?.[0]?.url)
      .filter(Boolean);
    setStatus({ type: "work", text: `Streaming ZIP of ${urls.length} videos…` });
    setZipProgress(0.05);
    try {
      const r = await api("/api/zip", {
        method: "POST",
        body: JSON.stringify({ urls }),
      });
      if (!r.ok) throw new Error("ZIP stream failed");
      const total = Number(r.headers.get("content-length")) || 0;
      const reader = r.body.getReader();
      const chunks = [];
      let received = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.length;
        if (total) setZipProgress(Math.min(0.97, received / total));
      }
      const blob = new Blob(chunks, { type: "application/zip" });
      triggerDownload(URL.createObjectURL(blob), "dhrubo-tiktok-batch.zip");
      setZipProgress(1);
      setStatus({ type: "info", text: "ZIP downloaded." });
    } catch (e) {
      setStatus({ type: "err", text: e.message });
    }
  }

  function triggerDownload(href, name) {
    const a = document.createElement("a");
    a.href = href;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  return (
    <>
      <header className="masthead">
        <div className="wrap masthead-inner">
          <a className="brand" href="/">
            <span className="brand-mark">
              <svg viewBox="0 0 32 32" fill="none">
                <path
                  d="M16 7v13m0 0l-5-5m5 5l5-5M9 24h14"
                  stroke="#e8c547"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <span className="brand-text">
              <b>Dhrubo's Universal Downloader</b>
              <span>1000+ sites · no ads · no watermark</span>
            </span>
          </a>
          <nav className="nav">
            <a href="#supported">Supported</a>
            <a href="#about">About</a>
            <span className="pill">v1.0</span>
          </nav>
        </div>
      </header>

      <main>
        <section className="hero wrap">
          <span className="eyebrow">
            <span className="dot" /> Edge-native · Cloudflare Workers
          </span>
          <h1 className="title">
            Save what you love, <em>from anywhere.</em>
          </h1>
          <p className="lede">
            Paste a link from TikTok, YouTube, Instagram, X, Reddit and a thousand
            more. Clean files, no watermarks, no clutter — resolved on the edge and
            streamed straight to you.
          </p>

          <form className="bar-wrap" onSubmit={submit}>
            <div className="bar">
              <input
                type="text"
                placeholder="Paste a video URL, or @tiktok-username for a whole profile…"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                aria-label="Media URL or TikTok username"
                autoFocus
              />
              <button className="btn" type="submit" disabled={loading}>
                {loading ? "Working…" : "Fetch"}
              </button>
            </div>
          </form>

          <div className="hint-row">
            {SAMPLES.map((s) => (
              <button
                key={s.label}
                className="chip"
                onClick={() => {
                  setUrl(s.url);
                  setMode("single");
                }}
                type="button"
              >
                {s.label}
              </button>
            ))}
            <button
              className="chip"
              onClick={() => {
                setUrl("@tiktok");
                setMode("profile");
              }}
              type="button"
            >
              @profile batch
            </button>
          </div>

          {status && (
            <div className={`status ${status.type === "err" ? "err" : ""}`}>
              {status.type === "work" && <span className="spin" />}
              <span>{status.text}</span>
            </div>
          )}
        </section>

        {/* Single result */}
        {result && (
          <section className="section wrap fadein">
            <div className="section-head">
              <h2>Result</h2>
              <span className="num">{result.site?.toUpperCase()}</span>
            </div>
            {result.type === "gallery" ? (
              <GalleryView result={result} onDownload={triggerDownload} />
            ) : (
              <ResultView result={result} onDownload={triggerDownload} />
            )}
          </section>
        )}

        {/* Profile batch */}
        {batch && (
          <section className="section wrap fadein">
            <div className="section-head">
              <h2>Profile videos</h2>
              <span className="num">{batch.items.length} found</span>
            </div>
            <div className="batch-bar">
              <span className="batch-count">
                {batch.items.length} videos ·{" "}
                {batch.done ? "complete" : "loading…"}
              </span>
              <button
                className="btn accent"
                onClick={downloadZip}
                disabled={!batch.done || zipProgress > 0}
              >
                {zipProgress > 0 && zipProgress < 1
                  ? `Zipping ${Math.round(zipProgress * 100)}%`
                  : "Download all as ZIP"}
              </button>
            </div>
            <div className="progress">
              <i style={{ width: `${zipProgress * 100}%` }} />
            </div>
            <div className="gallery">
              {batch.items.map((it, i) => (
                <div className="gitem" key={i}>
                  {it.type === "video" ? (
                    <img src={it.thumbnail} alt="" loading="lazy" />
                  ) : (
                    <img src={it.thumbnail} alt="" loading="lazy" />
                  )}
                  <div className="gitem-foot">
                    <span>#{i + 1}</span>
                    <a
                      className="btn sm ghost"
                      href={downloadUrl(
                        it.media?.[0]?.url,
                        `tiktok-${i + 1}.${it.media?.[0]?.ext || "mp4"}`
                      )}
                      target="_blank"
                      rel="noreferrer"
                      download
                    >
                      ↓
                    </a>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Supported sites */}
        <section className="section wrap" id="supported">
          <div className="section-head">
            <h2>Supported sources</h2>
            <span className="num">14 platforms · 1000+ via fallback</span>
          </div>
          <div className="sites">
            {SUPPORTED.map(([n, s]) => (
              <div className="site" key={n}>
                <div>
                  <div className="n">{n}</div>
                  <div className="s">{s}</div>
                </div>
              </div>
            ))}
          </div>
        </section>
      </main>

      <footer className="colophon" id="about">
        <div className="wrap colophon-grid">
          <div>
            <h4>Built &amp; maintained by</h4>
            <div className="dev-card">
              <div className="dev-avatar">D</div>
              <div>
                <div className="dev-name">Mohiuddin Abdul Kadir Dhrubo</div>
                <div className="dev-role">Developer · Dhrubo's Universal Downloader</div>
                <div className="socials">
                  <a href="mailto:dhrubobear@gmail.com">
                    <MailIcon /> dhrubobear@gmail.com
                  </a>
                  <a
                    href="https://www.facebook.com/share/1LLhAmRUp2/"
                    target="_blank"
                    rel="noreferrer"
                  >
                    <FbIcon /> Facebook
                  </a>
                  <a
                    href="https://www.instagram.com/dhrubo_morse?igsh=aHNsazZyOTY4dWN2"
                    target="_blank"
                    rel="noreferrer"
                  >
                    <IgIcon /> Instagram · dhrubo_morse
                  </a>
                </div>
              </div>
            </div>
          </div>

          <div>
            <h4>How it works</h4>
            <p className="legal">
              A Cloudflare Worker resolves media URLs at the edge — no servers to
              warm, no files stored, no logs of what you download. Requests are
              proxied through the Worker so downloads work even when the source
              blocks cross-origin traffic. Built with native per-site resolvers
              and an OpenGraph fallback that covers any site that exposes media
              metadata.
            </p>
          </div>

          <div>
            <h4>Fair use</h4>
            <p className="legal">
              This tool downloads public media for personal, archival, or
              research use. You are responsible for respecting the rights of
              creators and the terms of each platform. Do not redistribute
              content you don't have the rights to.
            </p>
          </div>
        </div>
        <div className="wrap foot-base">
          <span>© {new Date().getFullYear()} Mohiuddin Abdul Kadir Dhrubo</span>
          <span>Powered by Cloudflare Workers · Pages</span>
        </div>
      </footer>
    </>
  );
}

function ResultView({ result, onDownload }) {
  const thumb = result.thumbnail || result.media?.[0]?.url;
  const isYt = result.site === "youtube" && youtubeNeedsCipher(result);
  const [deciphered, setDeciphered] = useState(null); // map itag->url
  const [decipherErr, setDecipherErr] = useState(null);

  React.useEffect(() => {
    if (!isYt) return;
    let cancelled = false;
    (async () => {
      try {
        const map = {};
        for (const m of result.media) {
          const u = await decipherFormat(m, result.youtube.playerJsUrl);
          map[m.itag] = u;
        }
        if (!cancelled) setDeciphered(map);
      } catch (e) {
        if (!cancelled) setDecipherErr(e.message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isYt, result]);

  return (
    <div className="result">
      <div className="result-thumb">
        {thumb && <img src={thumb} alt="" />}
        <span className="site-tag">{result.site}</span>
      </div>
      <div className="result-body">
        <h3>{result.title || "Untitled"}</h3>
        <div className="result-meta">
          {result.uploader && (
            <span>
              <b>{result.uploader}</b>
            </span>
          )}
          {result.duration && <span>{fmtDur(result.duration)}</span>}
          {result.views && <span>{result.views} views</span>}
          {result.likes && <span>{result.likes} likes</span>}
        </div>
        {isYt && !deciphered && !decipherErr && (
          <div className="status" style={{ maxWidth: "none", margin: "0 0 14px" }}>
            <span className="spin" /> Preparing download URLs…
          </div>
        )}
        {isYt && decipherErr && (
          <div className="status err" style={{ maxWidth: "none", margin: "0 0 14px" }}>
            Couldn't decipher YouTube signature: {decipherErr}. Try again — YouTube
            rotates this occasionally.
          </div>
        )}
        <div className="formats">
          {result.media?.map((m, i) => {
            const finalUrl =
              isYt && deciphered ? deciphered[m.itag] : m.url;
            const ready = !isYt || deciphered;
            return (
              <div className="fmt" key={i}>
                <div className="fmt-left">
                  <span className="fmt-q">{m.quality || m.type}</span>
                  <span className="fmt-t">
                    {m.mimeType?.split(";")[0] || m.type} · .{m.ext}
                    {m.hasAudio === false ? " · video only" : ""}
                  </span>
                </div>
                <div className="fmt-right">
                  {ready && finalUrl && (
                    <>
                      <a
                        className="btn sm ghost"
                        href={finalUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Open
                      </a>
                      <a
                        className="btn sm"
                        href={downloadProxy(
                          finalUrl,
                          filenameFor(result, m)
                        )}
                        target="_blank"
                        rel="noreferrer"
                        download
                      >
                        Download
                      </a>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function GalleryView({ result, onDownload }) {
  return (
    <div className="gallery">
      {result.items?.map((it, i) => (
        <div className="gitem" key={i}>
          <img src={it.thumbnail} alt="" loading="lazy" />
          <div className="gitem-foot">
            <span>#{i + 1}</span>
            <a
              className="btn sm"
              href={downloadProxy(it.media?.[0]?.url, `media-${i + 1}.${it.media?.[0]?.ext || "mp4"}`)}
              target="_blank"
              rel="noreferrer"
              download
            >
              ↓
            </a>
          </div>
        </div>
      ))}
    </div>
  );
}

function downloadProxy(mediaUrl, filename) {
  const u = new URL(API_BASE + "/api/proxy");
  u.searchParams.set("url", mediaUrl);
  u.searchParams.set("filename", filename);
  u.searchParams.set("token", CLIENT_TOKEN);
  return u.toString();
}

function filenameFor(result, m) {
  const base = (result.title || "media")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 50)
    .toLowerCase();
  return `${base}-${m.quality || m.type}.${m.ext}`;
}

function fmtDur(s) {
  s = Math.round(s);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, "0")}`;
}

function MailIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </svg>
  );
}
function FbIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor">
      <path d="M14 9h3l1-3h-4V4c0-1 .5-2 2-2h2V-1h-3c-3 0-4 1.5-4 4v3H8v3h3v8h3V9z" />
    </svg>
  );
}
function IgIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="3" y="3" width="18" height="18" rx="5" />
      <circle cx="12" cy="12" r="4" />
      <circle cx="17.5" cy="6.5" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}
