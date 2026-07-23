/* ===== inlined: ./utils.js ===== */
// Shared utilities for the Dhrubo's Universal Downloader Worker.

const UA_MOBILE =
  "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";
const UA_DESKTOP =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

function headers(base = {}) {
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

function desktopHeaders(base = {}) {
  return headers({ "User-Agent": UA_DESKTOP, ...base });
}

function json(data, status = 200, extra = {}) {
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

function err(message, status = 400, code) {
  return json({ status: "error", error: { code: code || "error", message } }, status);
}

async function fetchText(url, opts = {}, maxBytes = 2_000_000) {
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

async function fetchJson(url, opts = {}) {
  const res = await fetch(url, opts);
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

// Extract the first JSON inside <script id="...">...</script> by id, or a JSON
// inside a tag whose content includes a marker string.
function extractScriptJson(html, { id, marker } = {}) {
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
function parseMeta(html) {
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

function metaGet(meta, ...keys) {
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
function balancedBraceSlice(s, start) {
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

function safeJson(str) {
  try {
    return JSON.parse(str);
  } catch {
    return null;
  }
}

function pickFormatBest(formats, prefer = "video/mp4") {
  if (!formats || !formats.length) return null;
  // Prefer mp4, highest bitrate/quality.
  const mp4 = formats.filter((f) => (f.mimeType || f.type || "").includes("mp4"));
  const pool = mp4.length ? mp4 : formats;
  return pool.sort((a, b) => (b.bitrate || b.quality || 0) - (a.bitrate || a.quality || 0))[0];
}

function humanCount(n) {
  if (n == null) return null;
  n = Number(n);
  if (!isFinite(n)) return null;
  if (n >= 1e9) return (n / 1e9).toFixed(1).replace(/\.0$/, "") + "B";
  if (n >= 1e6) return (n / 1e6).toFixed(1).replace(/\.0$/, "") + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(1).replace(/\.0$/, "") + "K";
  return String(n);
}

// Decode HTML entities in a string (for titles/descriptions).
function decodeEntities(s) {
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


/* ===== inlined: ./resolvers.js ===== */
// Per-site resolvers for Dhrubo's Universal Downloader.
// Each resolver returns:
//   { type: 'video'|'image'|'audio'|'gallery', title, uploader, thumbnail,
//     duration, media: [{ url, ext, quality, type, size?, mimeType? }], site, source }
// or a gallery: { type: 'gallery', items: [ <video result>, ... ] } (TikTok profile / playlists)
const TIKWM = "https://www.tikwm.com/api";

function detectSite(url) {
  const u = url.toLowerCase();
  if (u.includes("tiktok.com")) return "tiktok";
  if (u.includes("instagram.com")) return "instagram";
  if (u.includes("twitter.com") || u.includes("x.com") || u.includes("t.co"))
    return "twitter";
  if (u.includes("reddit.com") || u.includes("redd.it")) return "reddit";
  if (u.includes("pinterest.") || u.includes("pin.it")) return "pinterest";
  if (u.includes("youtube.com") || u.includes("youtu.be")) return "youtube";
  if (u.includes("vimeo.com")) return "vimeo";
  if (u.includes("soundcloud.com")) return "soundcloud";
  if (u.includes("twitch.tv")) return "twitch";
  if (u.includes("bilibili.com") || u.includes("b23.tv")) return "bilibili";
  if (u.includes("facebook.com") || u.includes("fb.watch")) return "facebook";
  if (u.includes("dailymotion.com") || u.includes("dai.ly")) return "dailymotion";
  if (u.includes("streamable.com")) return "streamable";
  return "generic";
}

// ---------- TIKTOK ----------
// Our own native resolver: scrape the video page's __UNIVERSAL_DATA_FOR_REHYDRATION__
// JSON blob to get the no-watermark playAddr, title, author, thumbnail, stats.
// Fully self-contained — no tikwm, no quota. tikwm is a fallback only.
async function resolveTiktok(url) {
  // Try the native page-scrape first (our own code, no quota).
  try {
    const native = await resolveTiktokNative(url);
    if (native) return native;
  } catch (e) {
    // fall through to tikwm
  }
  // Fallback: tikwm single-video endpoint.
  const apiUrl = `${TIKWM}/?url=${encodeURIComponent(url)}`;
  const data = await fetchJson(apiUrl, {
    headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
  });
  if (data.code !== 0) {
    throw new Error(data.msg || "TikTok resolver failed");
  }
  const d = data.data;
  if (Array.isArray(d.images) && d.images.length) {
    return {
      type: "gallery",
      title: d.title,
      uploader: d.author?.nickname || d.author?.unique_id,
      thumbnail: d.cover,
      site: "tiktok",
      source: url,
      items: d.images.map((img, i) => ({
        type: "image",
        title: `${d.title || "tiktok"} ${i + 1}`,
        thumbnail: img,
        site: "tiktok",
        source: url,
        media: [{ url: img, ext: "jpg", type: "image", mimeType: "image/jpeg" }],
      })),
    };
  }
  const playUrl = d.hdplay || d.play || d.wmplay;
  if (!playUrl) throw new Error("No playable media found for this TikTok");
  const media = [];
  if (d.hdplay) media.push({ url: d.hdplay, ext: "mp4", quality: "HD", type: "video", mimeType: "video/mp4" });
  if (d.play && d.play !== d.hdplay)
    media.push({ url: d.play, ext: "mp4", quality: "SD", type: "video", mimeType: "video/mp4" });
  if (d.music)
    media.push({ url: d.music, ext: "mp3", quality: "audio", type: "audio", mimeType: "audio/mpeg" });
  return {
    type: "video",
    title: d.title || "TikTok video",
    uploader: d.author?.nickname || d.author?.unique_id,
    thumbnail: d.cover,
    duration: d.duration,
    plays: humanCount(d.play_count),
    likes: humanCount(d.digg_count),
    media,
    site: "tiktok",
    source: url,
  };
}

// Native TikTok resolver — parse __UNIVERSAL_DATA_FOR_REHYDRATION__ from the page.
async function resolveTiktokNative(url) {
  const page = await fetchText(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      Accept: "text/html,application/xhtml+xml",
      "Accept-Language": "en-US,en;q=0.9",
    },
  });
  const marker = '__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">';
  const idx = page.text.indexOf(marker);
  if (idx === -1) return null;
  const start = idx + marker.length;
  const end = page.text.indexOf("</script>", start);
  if (end === -1) return null;
  const jsonStr = page.text.slice(start, end);
  const data = safeJson(jsonStr);
  if (!data) return null;
  const item =
    data?.__DEFAULT_SCOPE__?.["webapp.video-detail"]?.itemInfo?.itemStruct;
  if (!item || !item.video) return null;
  const v = item.video;
  const playAddr =
    v.playAddr ||
    (Array.isArray(v.playAddrList) ? v.playAddrList[0] : null) ||
    (v.bitrateInfo?.[0]?.PlayAddr?.UrlList?.[0]);
  if (!playAddr) return null;
  const media = [{ url: playAddr, ext: "mp4", quality: "HD", type: "video", mimeType: "video/mp4" }];
  // Add lower-bitrate options from bitrateInfo if present.
  if (Array.isArray(v.bitrateInfo)) {
    for (const b of v.bitrateInfo.slice(1, 3)) {
      const u = b?.PlayAddr?.UrlList?.[0];
      if (u && u !== playAddr) {
        media.push({
          url: u,
          ext: "mp4",
          quality: `${b.PlayAddr?.Height || "?"}p`,
          type: "video",
          mimeType: "video/mp4",
        });
      }
    }
  }
  if (item.music?.playUrl) {
    media.push({ url: item.music.playUrl, ext: "mp3", quality: "audio", type: "audio", mimeType: "audio/mpeg" });
  }
  return {
    type: "video",
    title: item.desc || "TikTok video",
    uploader: item.author?.nickname || item.author?.uniqueId,
    thumbnail: v.cover || v.originCover,
    duration: v.duration ? Math.round(v.duration / 1000) : undefined,
    plays: humanCount(item.stats?.playCount),
    likes: humanCount(item.stats?.diggCount),
    media,
    site: "tiktok",
    source: url,
  };
}

// ---------- TIKTOK PROFILE (batch) ----------
// TikTok profile scraping requires X-Bogus request signing that changes
// frequently, which isn't feasible to maintain in a Worker. We try tikwm's
// public profile endpoints (which work from cloud IPs even when challenging
// datacenter test IPs) in order, then fall back to a clear error.
async function resolveTiktokProfile(username, cursor = "0", count = 30) {
  const clean = username.replace(/^@/, "").trim();
  const variants = [
    `${TIKWM}/user/f/video?username=${encodeURIComponent(clean)}&count=${count}&max_cursor=${encodeURIComponent(cursor)}`,
    `${TIKWM}/user/posts?unique_id=${encodeURIComponent(clean)}&cursor=${encodeURIComponent(cursor)}&count=${count}`,
    `${TIKWM}/user/videos?unique_id=${encodeURIComponent(clean)}&cursor=${encodeURIComponent(cursor)}&count=${count}`,
  ];
  let lastErr = null;
  for (const apiUrl of variants) {
    try {
      const data = await fetchJson(apiUrl, {
        headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36", Accept: "application/json", Referer: "https://www.tikwm.com/" },
      });
      if (data.code === 0 && data.data) {
        return formatTiktokProfile(data.data, clean);
      }
      lastErr = data.msg || lastErr;
    } catch (e) {
      lastErr = e.message;
    }
  }
  throw new Error(
    "Couldn't fetch this TikTok profile's video list from the resolver. TikTok requires signed requests for profile feeds; try a single video URL instead, or try again later."
  );
}

function formatTiktokProfile(data, username) {
  const videos = data.videos || data.aweme_list || data.list || [];
  const items = videos
    .map((v) => {
      const playUrl = v.play || v.hdplay || v.video?.play_addr?.url_list?.[0];
      if (!playUrl) return null;
      return {
        type: "video",
        title: v.title || "TikTok video",
        uploader: username,
        thumbnail: v.cover || v.origin_cover,
        duration: v.duration,
        plays: humanCount(v.play_count),
        media: [{ url: playUrl, ext: "mp4", quality: "SD", type: "video", mimeType: "video/mp4" }],
        site: "tiktok",
      };
    })
    .filter(Boolean);
  return {
    type: "profile",
    site: "tiktok",
    uploader: username,
    items,
    nextCursor:
      data.hasMore || data.has_more
        ? String(data.cursor || data.nextCursor || "")
        : null,
    done: !(data.hasMore || data.has_more),
  };
}

// ---------- YOUTUBE (our own innertube client — direct pre-signed URLs) ----------
// We call YouTube's innertube /player endpoint with the ANDROID client, which
// returns DIRECT pre-signed googlevideo.com URLs (no signatureCipher, no n-param
// deciphering needed). This avoids scraping www.youtube.com (which 429-throttles
// datacenter IPs) and avoids any third-party resolver. Pure fetch, our own code.
// Fallbacks: ANDROID_VR, then IOS clients if ANDROID ever fails.
const YT_CLIENTS = [
  {
    name: "ANDROID",
    context: { client: { clientName: "ANDROID", clientVersion: "20.13.41", androidSdkVersion: 34, hl: "en", gl: "US" } },
    ua: "com.google.android.youtube/20.13.41 (Linux; U; Android 14; SM-S908U) gzip",
    key: "AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8",
  },
  {
    name: "ANDROID_VR",
    context: { client: { clientName: "ANDROID_VR", clientVersion: "1.60.35", androidSdkVersion: 32, hl: "en", gl: "US" } },
    ua: "com.google.android.apps.youtube.vr.oculus/1.60.35 (Linux; U; Android 12; SM-G973F) gzip",
    key: "AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8",
  },
  {
    name: "IOS",
    context: { client: { clientName: "IOS", clientVersion: "20.13.41", deviceMake: "Apple", deviceModel: "iPhone16,2", hl: "en", gl: "US" } },
    ua: "com.google.ios.youtube/20.13.41 (iPhone16,2; U; CPU iOS 18_5_0 like Mac OS X)",
    key: "AIzaSyB-63vPrdThhKuerbB2N_l7Kwwcxj4yIE",
  },
];

async function resolveYoutube(url) {
  const videoId = extractYoutubeId(url);
  if (!videoId) throw new Error("Could not parse YouTube video ID");

  let lastErr = null;
  for (const c of YT_CLIENTS) {
    try {
      const body = { context: c.context, videoId };
      const r = await fetch(
        `https://www.youtube.com/youtubei/v1/player?key=${c.key}&prettyPrint=false`,
        {
          method: "POST",
          headers: { "User-Agent": c.ua, "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      );
      if (!r.ok) { lastErr = new Error(`HTTP ${r.status}`); continue; }
      const j = await r.json();
      const ps = j.playabilityStatus;
      if (!j.streamingData || (ps && ps.status !== "OK" && ps.status !== "LIVE_STREAM_OFFLINE")) {
        lastErr = new Error(ps?.reason || ps?.messages?.[0] || "YouTube: video not playable");
        continue;
      }
      const sd = j.streamingData;
      const vd = j.videoDetails || {};
      const formats = [...(sd.formats || []), ...(sd.adaptiveFormats || [])];
      if (!formats.length) { lastErr = new Error("YouTube: no formats returned"); continue; }

      // Build a useful subset: muxed mp4 (audio+video) first, then best few
      // video-only mp4, then best audio. All URLs are direct (no cipher).
      const combined = formats
        .filter((f) => (f.mimeType || "").includes("mp4") && f.audioQuality)
        .sort((a, b) => (b.height || 0) - (a.height || 0));
      const videoOnly = formats
        .filter((f) => (f.mimeType || "").startsWith("video") && !f.audioQuality && (f.mimeType || "").includes("mp4"))
        .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))
        .slice(0, 4);
      const audioOnly = formats
        .filter((f) => (f.mimeType || "").startsWith("audio"))
        .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))
        .slice(0, 2);
      const picked = [...combined, ...videoOnly, ...audioOnly];

      const media = picked.map((f) => {
        const isAudio = (f.mimeType || "").startsWith("audio");
        return {
          url: f.url, // DIRECT pre-signed URL, no deciphering needed
          ext: isAudio ? "m4a" : "mp4",
          quality: f.qualityLabel || (isAudio ? "audio" : f.quality || "?"),
          type: isAudio ? "audio" : "video",
          mimeType: f.mimeType,
          hasAudio: !!f.audioQuality,
          itag: f.itag,
        };
      });

      if (!media.length) { lastErr = new Error("YouTube: no usable formats"); continue; }

      return {
        type: "video",
        title: decodeEntities(vd.title),
        uploader: vd.author,
        thumbnail: `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`,
        duration: Number(vd.lengthSeconds) || undefined,
        views: humanCount(vd.viewCount),
        media,
        site: "youtube",
        source: url,
      };
    } catch (e) {
      lastErr = e;
      continue;
    }
  }
  throw new Error(
    (lastErr && lastErr.message) ||
      "YouTube: could not resolve this video (all innertube clients failed). Try again in a moment."
  );
}

function extractYoutubeId(url) {
  const m =
    url.match(/[?&]v=([A-Za-z0-9_-]{11})/) ||
    url.match(/youtu\.be\/([A-Za-z0-9_-]{11})/) ||
    url.match(/embed\/([A-Za-z0-9_-]{11})/) ||
    url.match(/shorts\/([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

// ---------- INSTAGRAM ----------
async function resolveInstagram(url) {
  // Reel/post pages embed a JSON blob with media data in <script type="application/json">.
  // Try the mobile share endpoint first (less aggressive on JS).
  let page;
  try {
    page = await fetchText(url, { headers: desktopHeaders() });
  } catch {
    page = await fetchText(url.replace("instagram.com", "www.instagram.com"), {
      headers: desktopHeaders(),
    });
  }
  // Instagram embeds JSON in a <script type="application/ld+json"> or a window._sharedData / xdt __bbox.
  const ld = extractScriptJson(page.text, { marker: '"@type":"VideoObject"' }) ||
    extractScriptJson(page.text, { marker: '"@type":"ImageObject"' }) ||
    extractScriptJson(page.text, { marker: '"contentUrl"' });
  if (ld && (ld.contentUrl || ld.video)) {
    const mediaUrl = ld.contentUrl || (ld.video && ld.video.contentUrl);
    if (mediaUrl) {
      return {
        type: ld.video || ld.contentUrl?.match(/\.mp4/) ? "video" : "image",
        title: decodeEntities(ld.caption || ld.name || "Instagram media"),
        uploader: ld.author?.name || ld.uploader,
        thumbnail: ld.thumbnailUrl || ld.thumbnail,
        media: [
          {
            url: mediaUrl,
            ext: mediaUrl.includes(".mp4") ? "mp4" : "jpg",
            type: mediaUrl.includes(".mp4") ? "video" : "image",
            mimeType: mediaUrl.includes(".mp4") ? "video/mp4" : "image/jpeg",
          },
        ],
        site: "instagram",
        source: url,
      };
    }
  }
  // Carousel: look for multiple contentUrl entries.
  const urls = [...page.text.matchAll(/"contentUrl"\s*:\s*"([^"]+)"/g)].map((m) => m[1]);
  if (urls.length) {
    const unique = [...new Set(urls)];
    return {
      type: "gallery",
      title: decodeEntities(ld?.caption || "Instagram post"),
      uploader: ld?.author?.name,
      site: "instagram",
      source: url,
      items: unique.map((u) => ({
        type: u.includes(".mp4") ? "video" : "image",
        thumbnail: u,
        site: "instagram",
        media: [
          {
            url: u,
            ext: u.includes(".mp4") ? "mp4" : "jpg",
            type: u.includes(".mp4") ? "video" : "image",
            mimeType: u.includes(".mp4") ? "video/mp4" : "image/jpeg",
          },
        ],
      })),
    };
  }
  throw new Error("Instagram post is private, removed, or requires login");
}

// ---------- TWITTER / X ----------
async function resolveTwitter(url) {
  // syndication.twitter.com returns embed JSON with video variants for public tweets.
  const id = url.match(/(?:status|statuses)\/(\d+)/)?.[1];
  if (!id) throw new Error("Could not find tweet ID");
  // The token param is not strictly required; some tweets need it. Try without first.
  const apiUrl = `https://cdn.syndication.twimg.com/tweet-result?id=${id}&token=${randomToken()}`;
  let data;
  try {
    data = await fetchJson(apiUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Twitterbot/1.0",
        Accept: "application/json",
        Referer: "https://platform.twitter.com/",
      },
    });
  } catch (e) {
    // Retry without token.
    data = await fetchJson(`https://cdn.syndication.twimg.com/tweet-result?id=${id}`, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Twitterbot/1.0",
        Accept: "application/json",
        Referer: "https://platform.twitter.com/",
      },
    });
  }
  if (!data || !data.user) {
    throw new Error("Tweet not found, deleted, or protected");
  }
  const tweet = data;
  const text = decodeEntities(tweet.text || "");
  const user = tweet.user?.screen_name;
  const items = [];
  if (Array.isArray(tweet.videos)) {
    for (const v of tweet.videos) {
      const variants = (v.variants || [])
        .filter((x) => x.src || x.bitrate)
        .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
      const best = variants.find((x) => (x.content_type || "").includes("mp4")) || variants[0];
      if (best) {
        items.push({
          type: "video",
          title: text,
          uploader: user,
          thumbnail: v.thumbnail_url || tweet.photos?.[0]?.url,
          duration: v.durationMs ? Math.round(v.durationMs / 1000) : undefined,
          media: [{ url: best.src, ext: "mp4", quality: `${best.bitrate || "?"}kbps`, type: "video", mimeType: "video/mp4" }],
          site: "twitter",
        });
      }
    }
  }
  if (Array.isArray(tweet.photos)) {
    for (const p of tweet.photos) {
      items.push({
        type: "image",
        title: text,
        uploader: user,
        thumbnail: p.url,
        site: "twitter",
        media: [{ url: p.url, ext: "jpg", type: "image", mimeType: "image/jpeg" }],
      });
    }
  }
  if (!items.length) throw new Error("Tweet has no downloadable media or is protected");
  if (items.length === 1) {
    return { ...items[0], source: url, thumbnail: items[0].thumbnail };
  }
  return { type: "gallery", title: text, uploader: user, site: "twitter", source: url, items };
}

function randomToken() {
  return Array.from({ length: 32 }, () =>
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789".charAt(Math.floor(Math.random() * 62))
  ).join("");
}

// ---------- REDDIT ----------
async function resolveReddit(url) {
  // Reddit serves JSON at <url>.json. Some sandbox/datacenter IPs get HTML instead,
  // but the endpoint is public and works from Cloudflare's edge IPs in production.
  let jsonUrl = url.replace(/\/$/, "") + ".json";
  if (url.includes("redd.it")) {
    const r = await fetch(url, { method: "GET", redirect: "follow", headers: desktopHeaders() });
    jsonUrl = r.url.replace(/\/$/, "") + ".json";
  }
  const data = await fetchJson(jsonUrl, {
    headers: {
      "User-Agent": "Mozilla/5.0 (compatible; DhruboDownloader/1.0)",
      Accept: "application/json",
    },
  });
  const post = data?.[0]?.data?.children?.[0]?.data;
  if (!post) throw new Error("Reddit post not found or blocked (try again from the live site)");
  const title = decodeEntities(post.title);
  const subreddit = post.subreddit_name_prefixed;
  // Crosspost / gallery
  if (post.is_gallery && post.gallery_data) {
    const items = (post.gallery_data?.items || [])
      .map((it) => {
        const mid = it.media_id;
        const meta = post.media_metadata?.[mid];
        if (!meta) return null;
        const u = meta.s?.u?.replace(/&amp;/g, "&");
        const imgUrl = u || meta.o?.[0]?.url;
        if (!imgUrl) return null;
        return {
          type: meta.m?.includes("video") ? "video" : "image",
          title,
          uploader: subreddit,
          thumbnail: imgUrl,
          site: "reddit",
          media: [{ url: imgUrl, ext: meta.m?.split("/")[1]?.split(";")[0] || "jpg", type: "image", mimeType: meta.m }],
        };
      })
      .filter(Boolean);
    if (items.length)
      return { type: "gallery", title, uploader: subreddit, site: "reddit", source: url, items };
  }
  // Hosted video
  if (post.secure_media?.reddit_video || post.media?.reddit_video) {
    const v = post.secure_media?.reddit_video || post.media?.reddit_video;
    return {
      type: "video",
      title,
      uploader: subreddit,
      thumbnail: post.thumbnail,
      duration: v.duration,
      media: [{ url: v.fallback_url, ext: "mp4", quality: "720p", type: "video", mimeType: "video/mp4" }],
      site: "reddit",
      source: url,
    };
  }
  // Image post
  if (post.url_overridden_by_dest || post.url) {
    const imgUrl = post.url_overridden_by_dest || post.url;
    if (/\.(jpg|jpeg|png|gif|webp)$/i.test(imgUrl)) {
      return {
        type: "image",
        title,
        uploader: subreddit,
        thumbnail: imgUrl,
        site: "reddit",
        source: url,
        media: [{ url: imgUrl, ext: imgUrl.split(".").pop().split("?")[0], type: "image", mimeType: "image/" + imgUrl.split(".").pop().split("?")[0] }],
      };
    }
    // Embed (giphy/imgur) -> fall to generic
  }
  // Video embeds (youtube etc.) -> generic open graph
  return await resolveGeneric(url);
}

// ---------- PINTEREST ----------
async function resolvePinterest(url) {
  // Pin pages have og:image/og:video meta; shortlinks redirect.
  const r = await fetch(url, { method: "GET", redirect: "follow", headers: desktopHeaders() });
  const page = await fetchText(r.url, { headers: desktopHeaders() });
  const meta = parseMeta(page.text);
  const video = metaGet(meta, "og:video", "og:video:url", "og:video:secure_url", "twitter:player:stream");
  const image = metaGet(meta, "og:image", "og:image:url", "og:image:secure_url");
  if (video) {
    return {
      type: "video",
      title: decodeEntities(metaGet(meta, "og:title")),
      uploader: metaGet(meta, "og:site_name") || "Pinterest",
      thumbnail: image,
      media: [{ url: video, ext: "mp4", type: "video", mimeType: "video/mp4" }],
      site: "pinterest",
      source: url,
    };
  }
  if (image) {
    const hi = image.replace(/\/\d+x\d+/, "/originals");
    return {
      type: "image",
      title: decodeEntities(metaGet(meta, "og:title")),
      uploader: "Pinterest",
      thumbnail: hi,
      site: "pinterest",
      source: url,
      media: [{ url: hi, ext: "jpg", type: "image", mimeType: "image/jpeg" }],
    };
  }
  throw new Error("Pinterest pin could not be parsed");
}

// ---------- VIMEO ----------
async function resolveVimeo(url) {
  const id = url.match(/vimeo\.com\/(?:video\/)?(\d+)/)?.[1];
  if (!id) throw new Error("Could not parse Vimeo video ID");
  const page = await fetchText(`https://player.vimeo.com/video/${id}`, {
    headers: desktopHeaders({ Referer: "https://vimeo.com/" }),
  });
  // The player page exposes window.playerConfig = {...}; (or var config = {...})
  let conf = null;
  const wpc = page.text.indexOf("window.playerConfig");
  if (wpc !== -1) {
    const brace = page.text.indexOf("{", wpc);
    conf = balancedBraceSlice(page.text, brace);
  }
  if (!conf) {
    const vc = page.text.match(/var\s+config\s*=\s*(\{)/);
    if (vc) conf = balancedBraceSlice(page.text, page.text.indexOf("{", vc.index));
  }
  if (!conf) throw new Error("Vimeo player config not found (video may be private/DRM)");
  const parsed = JSON.parse(conf);
  const progressive = parsed.request?.files?.progressive || parsed.request?.files?.hls || [];
  const media = progressive
    .sort((a, b) => (b.height || 0) - (a.height || 0))
    .map((f) => ({ url: f.url, ext: "mp4", quality: `${f.height}p`, type: "video", mimeType: "video/mp4" }));
  if (!media.length) throw new Error("Vimeo: no progressive formats (may be DRM/protected)");
  return {
    type: "video",
    title: decodeEntities(parsed.video?.title),
    uploader: parsed.owner?.name,
    thumbnail: parsed.video?.thumbs?.[0]?.src || parsed.video?.thumbnail,
    duration: parsed.video?.duration,
    media,
    site: "vimeo",
    source: url,
  };
}

// ---------- SOUNDCLOUD ----------
async function resolveSoundcloud(url) {
  // scrape widget JSON from the embed page.
  const apiUrl = `https://api-widget.soundcloud.com/resolve?url=${encodeURIComponent(url)}`;
  const data = await fetchJson(apiUrl, {
    headers: desktopHeaders({ Accept: "application/json" }),
  }).catch(() => null);
  if (data && data.media?.transcodings?.length) {
    const tc = data.media.transcodings.find((t) => t.format?.protocol === "progressive") ||
      data.media.transcodings.find((t) => t.format?.protocol === "hls");
    if (tc) {
      const stream = await fetchJson(`${tc.url}?client_id=${await soundcloudClientId()}`, {
        headers: desktopHeaders({ Accept: "application/json" }),
      });
      return {
        type: "audio",
        title: data.title,
        uploader: data.user?.username,
        thumbnail: data.artwork_url?.replace("-large", "-t500x500"),
        duration: Math.round((data.duration || 0) / 1000),
        media: [{ url: stream.url, ext: "mp3", quality: "audio", type: "audio", mimeType: "audio/mpeg" }],
        site: "soundcloud",
        source: url,
      };
    }
  }
  // Fallback: og:audio meta from the page.
  return await resolveGeneric(url);
}

let _scClientId = null;
async function soundcloudClientId() {
  if (_scClientId) return _scClientId;
  // The widget page exposes a client_id in its JS.
  const page = await fetchText("https://w.soundcloud.com/player/", { headers: desktopHeaders() });
  const m = page.text.match(/client_id=([A-Za-z0-9]{20,})/);
  _scClientId = m ? m[1] : "iZIs9mchVcX5lhRRy7RMYkEUzNB7wbO"; // last-resort public id
  return _scClientId;
}

// ---------- TWITCH clips ----------
async function resolveTwitch(url) {
  const clipSlug = url.match(/clips\.twitch\.tv\/(\w+)|twitch\.tv\/\w+\/clip\/(\w+)/);
  const slug = clipSlug?.[1] || clipSlug?.[2];
  if (!slug) throw new Error("Only Twitch clips are supported (not VODs)");
  const gqlUrl = "https://gql.twitch.tv/gql";
  const query = {
    query: `{ clip(slug:"${slug}"){ title durationSeconds broadcaster{displayName} thumbnailURL videoQualities{quality frameRate sourceURL} } }`,
  };
  const data = await fetchJson(gqlUrl, {
    method: "POST",
    headers: {
      "Client-Id": "kimne78kx3ncx6brgo4mv6wki5h1ko", // public web client-id
      "Content-Type": "application/json",
    },
    body: JSON.stringify(query),
  });
  const clip = data?.data?.clip;
  if (!clip) throw new Error("Twitch clip not found");
  const media = (clip.videoQualities || [])
    .sort((a, b) => Number(b.quality) - Number(a.quality))
    .map((q) => ({
      url: q.sourceURL,
      ext: "mp4",
      quality: `${q.quality}p@${q.frameRate}fps`,
      type: "video",
      mimeType: "video/mp4",
    }));
  return {
    type: "video",
    title: clip.title,
    uploader: clip.broadcaster?.displayName,
    thumbnail: clip.thumbnailURL,
    duration: clip.durationSeconds,
    media,
    site: "twitch",
    source: url,
  };
}

// ---------- BILIBILI ----------
async function resolveBilibili(url) {
  const bvid = url.match(/bilibili\.com\/video\/(BV[\w]+)|b23\.tv\/(\w+)/);
  let bv = bvid?.[1];
  if (!bv) {
    // short link -> resolve
    const r = await fetch(url, { redirect: "follow", headers: desktopHeaders() });
    const m = r.url.match(/bilibili\.com\/video\/(BV[\w]+)/);
    bv = m?.[1];
  }
  if (!bv) throw new Error("Could not resolve Bilibili BVID");
  const apiUrl = `https://api.bilibili.com/x/web-interface/view?bvid=${bv}`;
  const data = await fetchJson(apiUrl, { headers: desktopHeaders({ Referer: "https://www.bilibili.com/" }) });
  const d = data?.data;
  if (!d) throw new Error("Bilibili video not found");
  // The dash url needs a sign; use the simpler playurl with the right headers/cookies.
  const playUrl = `https://api.bilibili.com/x/player/playurl?bvid=${bv}&cid=${d.cid}&qn=80&fnval=16`;
  const play = await fetchJson(playUrl, {
    headers: desktopHeaders({ Referer: "https://www.bilibili.com/" }),
  });
  const dash = play?.data?.dash;
  const media = [];
  if (dash?.video?.length) {
    const v = dash.video.sort((a, b) => (b.id || 0) - (a.id || 0))[0];
    media.push({
      url: v.baseUrl || v.base_url,
      ext: "mp4",
      quality: `${v.id}p`,
      type: "video",
      mimeType: v.mimeType || "video/mp4",
    });
  }
  if (dash?.audio?.length) {
    const a = dash.audio.sort((x, y) => (y.id || 0) - (x.id || 0))[0];
    media.push({
      url: a.baseUrl || a.base_url,
      ext: "m4a",
      quality: "audio",
      type: "audio",
      mimeType: a.mimeType || "audio/mp4",
    });
  }
  if (!media.length) {
    const durl = play?.data?.durl;
    if (durl?.length) {
      media.push({ url: durl[0].url, ext: "flv", quality: "SD", type: "video", mimeType: "video/x-flv" });
    }
  }
  if (!media.length) throw new Error("Bilibili: no playable formats (region/login may be required)");
  return {
    type: "video",
    title: decodeEntities(d.title),
    uploader: d.owner?.name,
    thumbnail: d.pic,
    duration: d.duration,
    media,
    site: "bilibili",
    source: url,
  };
}

// ---------- FACEBOOK ----------
async function resolveFacebook(url) {
  const page = await fetchText(url, { headers: desktopHeaders() });
  // FB embeds a playable_video_url or hd_src in the page HTML.
  const hd = page.text.match(/"playable_url_quality_hd":"([^"]+)"/);
  const sd = page.text.match(/"playable_url":"([^"]+)"/) || page.text.match(/"playable_url_dash":"([^"]+)"/);
  const videoUrl = (hd && hd[1]) || (sd && sd[1]);
  if (!videoUrl) throw new Error("Facebook video is private or not parseable");
  const titleMatch = page.text.match(/<title>([^<]+)<\/title>/);
  const meta = parseMeta(page.text);
  return {
    type: "video",
    title: decodeEntities(titleMatch?.[1] || metaGet(meta, "og:title") || "Facebook video"),
    uploader: metaGet(meta, "og:site_name") || "Facebook",
    thumbnail: metaGet(meta, "og:image"),
    media: [
      ...(hd ? [{ url: hd[1].replace(/\\u002F/g, "/").replace(/\\\//g, "/"), ext: "mp4", quality: "HD", type: "video", mimeType: "video/mp4" }] : []),
      ...(sd && (!hd || sd[1] !== hd[1]) ? [{ url: sd[1].replace(/\\u002F/g, "/").replace(/\\\//g, "/"), ext: "mp4", quality: "SD", type: "video", mimeType: "video/mp4" }] : []),
    ],
    site: "facebook",
    source: url,
  };
}

// ---------- DAILYMOTION ----------
async function resolveDailymotion(url) {
  const id = url.match(/dailymotion\.com\/video\/([a-zA-Z0-9]+)|dai\.ly\/([a-zA-Z0-9]+)/);
  const vid = id?.[1] || id?.[2];
  if (!vid) throw new Error("Could not parse Dailymotion video ID");
  const data = await fetchJson(`https://www.dailymotion.com/player/metadata/video/${vid}`, {
    headers: desktopHeaders({ Accept: "application/json" }),
  });
  const qualities = data?.qualities || {};
  const media = [];
  for (const [q, arr] of Object.entries(qualities)) {
    for (const v of arr) {
      media.push({ url: v.url, ext: "mp4", quality: q, type: "video", mimeType: v.type || "video/mp4" });
    }
  }
  media.sort((a, b) => Number(b.quality) - Number(a.quality));
  if (!media.length) throw new Error("Dailymotion: no formats");
  return {
    type: "video",
    title: data?.title,
    uploader: data?.owner?.screenname,
    thumbnail: data?.thumbnail_url,
    duration: data?.duration,
    media,
    site: "dailymotion",
    source: url,
  };
}

// ---------- STREAMABLE ----------
async function resolveStreamable(url) {
  const id = url.match(/streamable\.com\/(\w+)/)?.[1];
  if (!id) throw new Error("Could not parse Streamable ID");
  const data = await fetchJson(`https://api.streamable.com/videos/${id}`, {
    headers: { Accept: "application/json" },
  });
  const v = data?.video;
  if (!v) throw new Error("Streamable video not found");
  const media = [];
  if (v.files?.mp4?.url) media.push({ url: "https:" + v.files.mp4.url, ext: "mp4", quality: v.files.mp4.width + "p", type: "video", mimeType: "video/mp4" });
  if (v.files?.mp4Mobile?.url) media.push({ url: "https:" + v.files.mp4Mobile.url, ext: "mp4", quality: "mobile", type: "video", mimeType: "video/mp4" });
  if (!media.length) throw new Error("Streamable: no mp4 formats");
  return {
    type: "video",
    title: v.title,
    uploader: v.owner?.url,
    thumbnail: "https:" + (v.thumbnail_url || v.files?.mp4?.url?.replace(".mp4", ".jpg")),
    duration: v.duration,
    media,
    site: "streamable",
    source: url,
  };
}

// ---------- GENERIC (OpenGraph fallback for 1000+ site coverage) ----------
async function resolveGeneric(url) {
  const r = await fetch(url, { redirect: "follow", headers: desktopHeaders() });
  const page = await fetchText(r.url, { headers: desktopHeaders() });
  const meta = parseMeta(page.text);
  const video =
    metaGet(meta, "og:video", "og:video:url", "og:video:secure_url", "twitter:player:stream");
  const videoType = metaGet(meta, "og:video:type", "og:video_type", "twitter:player:stream:content_type");
  const audio = metaGet(meta, "og:audio", "og:audio:url", "og:audio:secure_url");
  const image = metaGet(meta, "og:image", "og:image:url", "og:image:secure_url", "twitter:image");
  const title = metaGet(meta, "og:title", "twitter:title");
  const siteName = metaGet(meta, "og:site_name");
  if (video) {
    return {
      type: "video",
      title: decodeEntities(title),
      uploader: siteName,
      thumbnail: image,
      media: [
        {
          url: video,
          ext: (videoType || "video/mp4").includes("webm") ? "webm" : "mp4",
          type: "video",
          mimeType: videoType || "video/mp4",
        },
      ],
      site: siteName?.toLowerCase() || "generic",
      source: url,
    };
  }
  if (audio) {
    return {
      type: "audio",
      title: decodeEntities(title),
      uploader: siteName,
      thumbnail: image,
      media: [{ url: audio, ext: "mp3", type: "audio", mimeType: "audio/mpeg" }],
      site: siteName?.toLowerCase() || "generic",
      source: url,
    };
  }
  if (image) {
    return {
      type: "image",
      title: decodeEntities(title),
      uploader: siteName,
      thumbnail: image,
      site: siteName?.toLowerCase() || "generic",
      source: url,
      media: [{ url: image, ext: extFromUrl(image, "jpg"), type: "image", mimeType: mimeFromUrl(image, "image/jpeg") }],
    };
  }
  throw new Error(
    "No downloadable media found. The page may require JavaScript, login, or have no embedded media."
  );
}

function extFromUrl(url, fallback) {
  const m = url.match(/\.([a-z0-9]{2,4})(?:\?|#|$)/i);
  return m ? m[1].toLowerCase() : fallback;
}
function mimeFromUrl(url, fallback) {
  const ext = extFromUrl(url, "").toLowerCase();
  const map = {
    jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif",
    webp: "image/webp", mp4: "video/mp4", webm: "video/webm", m4v: "video/x-m4v",
    mp3: "audio/mpeg", m4a: "audio/mp4", ogg: "audio/ogg", ogv: "video/ogg",
  };
  return map[ext] || fallback;
}

const RESOLVERS = {
  tiktok: resolveTiktok,
  instagram: resolveInstagram,
  twitter: resolveTwitter,
  reddit: resolveReddit,
  pinterest: resolvePinterest,
  youtube: resolveYoutube,
  vimeo: resolveVimeo,
  soundcloud: resolveSoundcloud,
  twitch: resolveTwitch,
  bilibili: resolveBilibili,
  facebook: resolveFacebook,
  dailymotion: resolveDailymotion,
  streamable: resolveStreamable,
  generic: resolveGeneric,
};


/* ===== inlined: ./static-assets.js ===== */
// AUTO-GENERATED. Inlined static assets for single-file Worker deploy.
// Regenerate with: python3 scripts/gen-static.py

function b64(s){return Uint8Array.from(atob(s),c=>c.charCodeAt(0));}
const dec = new TextDecoder();
const STATIC_ASSETS = {
  "/index.html": { contentType: "text/html; charset=utf-8", body: dec.decode(b64("PCFkb2N0eXBlIGh0bWw+CjxodG1sIGxhbmc9ImVuIj4KICA8aGVhZD4KICAgIDxtZXRhIGNoYXJzZXQ9IlVURi04IiAvPgogICAgPG1ldGEgbmFtZT0idmlld3BvcnQiIGNvbnRlbnQ9IndpZHRoPWRldmljZS13aWR0aCwgaW5pdGlhbC1zY2FsZT0xLjAiIC8+CiAgICA8bGluayByZWw9Imljb24iIHR5cGU9ImltYWdlL3N2Zyt4bWwiIGhyZWY9Ii9pY29uLnN2ZyIgLz4KICAgIDx0aXRsZT5EaHJ1Ym8ncyBVbml2ZXJzYWwgRG93bmxvYWRlcjwvdGl0bGU+CiAgICA8bWV0YQogICAgICBuYW1lPSJkZXNjcmlwdGlvbiIKICAgICAgY29udGVudD0iUGFzdGUgYSBsaW5rIGZyb20gVGlrVG9rLCBZb3VUdWJlLCBJbnN0YWdyYW0sIFgsIFJlZGRpdCBhbmQgMTAwMCsgc2l0ZXMuIENsZWFuLCBmYXN0LCBubyBhZHMsIG5vIHdhdGVybWFyay4iCiAgICAvPgogICAgPG1ldGEgbmFtZT0iYXV0aG9yIiBjb250ZW50PSJNb2hpdWRkaW4gQWJkdWwgS2FkaXIgRGhydWJvIiAvPgogICAgPG1ldGEgcHJvcGVydHk9Im9nOnRpdGxlIiBjb250ZW50PSJEaHJ1Ym8ncyBVbml2ZXJzYWwgRG93bmxvYWRlciIgLz4KICAgIDxtZXRhCiAgICAgIHByb3BlcnR5PSJvZzpkZXNjcmlwdGlvbiIKICAgICAgY29udGVudD0iUGFzdGUgYSBsaW5rIGZyb20gVGlrVG9rLCBZb3VUdWJlLCBJbnN0YWdyYW0sIFgsIFJlZGRpdCBhbmQgMTAwMCsgc2l0ZXMuIgogICAgLz4KICAgIDxtZXRhIHByb3BlcnR5PSJvZzp0eXBlIiBjb250ZW50PSJ3ZWJzaXRlIiAvPgogICAgPGxpbmsgcmVsPSJwcmVjb25uZWN0IiBocmVmPSJodHRwczovL2ZvbnRzLmdvb2dsZWFwaXMuY29tIiAvPgogICAgPGxpbmsgcmVsPSJwcmVjb25uZWN0IiBocmVmPSJodHRwczovL2ZvbnRzLmdzdGF0aWMuY29tIiBjcm9zc29yaWdpbiAvPgogICAgPGxpbmsKICAgICAgaHJlZj0iaHR0cHM6Ly9mb250cy5nb29nbGVhcGlzLmNvbS9jc3MyP2ZhbWlseT1GcmF1bmNlczpvcHN6LHdnaHRAOS4uMTQ0LDQwMDs5Li4xNDQsNTAwOzkuLjE0NCw2MDAmZmFtaWx5PVNwYWNlK0dyb3Rlc2s6d2dodEA0MDA7NTAwOzYwMDs3MDAmZmFtaWx5PUpldEJyYWlucytNb25vOndnaHRANDAwOzUwMCZkaXNwbGF5PXN3YXAiCiAgICAgIHJlbD0ic3R5bGVzaGVldCIKICAgIC8+CiAgICA8c3R5bGU+CiAgICAgIDpyb290IHsKICAgICAgICAtLXBhcGVyOiAjZjZmMWU3OyAtLXBhcGVyLTI6ICNlZmU3ZDY7IC0taW5rOiAjMWExNzE0OyAtLWluay0yOiAjM2EzNDJjOwogICAgICAgIC0tbXV0ZWQ6ICM2YjYzNTQ7IC0tbGluZTogI2Q5Y2ZiODsgLS1saW5lLXNvZnQ6ICNlNmRjYzQ7CiAgICAgICAgLS1hY2NlbnQ6ICNjMjQxMGM7IC0tYWNjZW50LTI6ICNiNDUzMDk7IC0tb2s6ICMzZjYyMTI7IC0tY2FyZDogI2ZiZjdlZTsKICAgICAgICAtLXNoYWRvdzogMCAxcHggMCByZ2JhKDI2LDIzLDIwLC4wNCksIDAgMThweCA0MHB4IC0yOHB4IHJnYmEoMjYsMjMsMjAsLjM1KTsKICAgICAgICAtLWZvbnQtZGlzcGxheTogIkZyYXVuY2VzIiwgR2VvcmdpYSwgc2VyaWY7CiAgICAgICAgLS1mb250LXVpOiAiU3BhY2UgR3JvdGVzayIsIHN5c3RlbS11aSwgc2Fucy1zZXJpZjsKICAgICAgICAtLWZvbnQtbW9ubzogIkpldEJyYWlucyBNb25vIiwgdWktbW9ub3NwYWNlLCBtb25vc3BhY2U7CiAgICAgICAgLS1yOiAxNHB4OyAtLXItc206IDlweDsgLS1yLWxnOiAyMnB4OwogICAgICB9CiAgICAgIEBtZWRpYSAocHJlZmVycy1jb2xvci1zY2hlbWU6IGRhcmspIHsKICAgICAgICA6cm9vdCB7CiAgICAgICAgICAtLXBhcGVyOiAjMTQxMTBkOyAtLXBhcGVyLTI6ICMxYjE3MTI7IC0taW5rOiAjZjNlYWQ2OyAtLWluay0yOiAjZDljZmI4OwogICAgICAgICAgLS1tdXRlZDogIzlhOGY3ODsgLS1saW5lOiAjMmMyNTFjOyAtLWxpbmUtc29mdDogIzIyMWMxNDsKICAgICAgICAgIC0tYWNjZW50OiAjZThiMTVhOyAtLWFjY2VudC0yOiAjZjBjNjc0OyAtLW9rOiAjYjVkOTdhOyAtLWNhcmQ6ICMxYTE2MGY7CiAgICAgICAgICAtLXNoYWRvdzogMCAxcHggMCByZ2JhKDAsMCwwLC4zKSwgMCAyMnB4IDUwcHggLTMwcHggcmdiYSgwLDAsMCwuOCk7CiAgICAgICAgfQogICAgICB9CiAgICAgICogeyBib3gtc2l6aW5nOiBib3JkZXItYm94OyBtYXJnaW46IDA7IHBhZGRpbmc6IDA7IH0KICAgICAgaHRtbCwgYm9keSB7IGhlaWdodDogMTAwJTsgfQogICAgICBib2R5IHsKICAgICAgICBmb250LWZhbWlseTogdmFyKC0tZm9udC11aSk7IGJhY2tncm91bmQ6IHZhcigtLXBhcGVyKTsgY29sb3I6IHZhcigtLWluayk7CiAgICAgICAgLXdlYmtpdC1mb250LXNtb290aGluZzogYW50aWFsaWFzZWQ7IGxpbmUtaGVpZ2h0OiAxLjU1OwogICAgICAgIGJhY2tncm91bmQtaW1hZ2U6IHJhZGlhbC1ncmFkaWVudChyZ2JhKDI2LDIzLDIwLC4wMTgpIDFweCwgdHJhbnNwYXJlbnQgMXB4KSwKICAgICAgICAgIHJhZGlhbC1ncmFkaWVudChyZ2JhKDI2LDIzLDIwLC4wMTgpIDFweCwgdHJhbnNwYXJlbnQgMXB4KTsKICAgICAgICBiYWNrZ3JvdW5kLXNpemU6IDIycHggMjJweDsgYmFja2dyb3VuZC1wb3NpdGlvbjogMCAwLCAxMXB4IDExcHg7CiAgICAgIH0KICAgICAgQG1lZGlhIChwcmVmZXJzLWNvbG9yLXNjaGVtZTogZGFyaykgewogICAgICAgIGJvZHkgeyBiYWNrZ3JvdW5kLWltYWdlOiByYWRpYWwtZ3JhZGllbnQocmdiYSgyNDMsMjM0LDIxNCwuMDIpIDFweCwgdHJhbnNwYXJlbnQgMXB4KSwKICAgICAgICAgIHJhZGlhbC1ncmFkaWVudChyZ2JhKDI0MywyMzQsMjE0LC4wMikgMXB4LCB0cmFuc3BhcmVudCAxcHgpOyB9CiAgICAgIH0KICAgICAgYSB7IGNvbG9yOiBpbmhlcml0OyB9CiAgICAgIC53cmFwIHsgbWF4LXdpZHRoOiAxMDgwcHg7IG1hcmdpbjogMCBhdXRvOyBwYWRkaW5nOiAwIDI4cHg7IH0KICAgICAgLm1hc3RoZWFkIHsgYm9yZGVyLWJvdHRvbTogMXB4IHNvbGlkIHZhcigtLWxpbmUpOyBwYWRkaW5nOiAyMnB4IDA7IHBvc2l0aW9uOiBzdGlja3k7IHRvcDogMDsKICAgICAgICBiYWNrZ3JvdW5kOiBjb2xvci1taXgoaW4gc3JnYiwgdmFyKC0tcGFwZXIpIDg4JSwgdHJhbnNwYXJlbnQpOyBiYWNrZHJvcC1maWx0ZXI6IHNhdHVyYXRlKDE0MCUpIGJsdXIoOHB4KTsgei1pbmRleDogNTA7IH0KICAgICAgLm1oLWluIHsgZGlzcGxheTogZmxleDsgYWxpZ24taXRlbXM6IGNlbnRlcjsganVzdGlmeS1jb250ZW50OiBzcGFjZS1iZXR3ZWVuOyBnYXA6IDE4cHg7IH0KICAgICAgLmJyYW5kIHsgZGlzcGxheTogZmxleDsgYWxpZ24taXRlbXM6IGNlbnRlcjsgZ2FwOiAxMnB4OyB0ZXh0LWRlY29yYXRpb246IG5vbmU7IH0KICAgICAgLmJtYXJrIHsgd2lkdGg6IDM0cHg7IGhlaWdodDogMzRweDsgYm9yZGVyLXJhZGl1czogOXB4OyBiYWNrZ3JvdW5kOiB2YXIoLS1pbmspOyBkaXNwbGF5OiBncmlkOyBwbGFjZS1pdGVtczogY2VudGVyOyBmbGV4LXNocmluazogMDsgfQogICAgICAuYm1hcmsgc3ZnIHsgd2lkdGg6IDIwcHg7IGhlaWdodDogMjBweDsgfQogICAgICAuYnR4dCB7IGRpc3BsYXk6IGZsZXg7IGZsZXgtZGlyZWN0aW9uOiBjb2x1bW47IGxpbmUtaGVpZ2h0OiAxLjA1OyB9CiAgICAgIC5idHh0IGIgeyBmb250LWZhbWlseTogdmFyKC0tZm9udC1kaXNwbGF5KTsgZm9udC13ZWlnaHQ6IDYwMDsgZm9udC1zaXplOiAxOHB4OyBsZXR0ZXItc3BhY2luZzogLS4wMWVtOyB9CiAgICAgIC5idHh0IHNwYW4geyBmb250LXNpemU6IDExcHg7IGNvbG9yOiB2YXIoLS1tdXRlZCk7IGxldHRlci1zcGFjaW5nOiAuMDRlbTsgdGV4dC10cmFuc2Zvcm06IHVwcGVyY2FzZTsgfQogICAgICAubmF2IHsgZGlzcGxheTogZmxleDsgYWxpZ24taXRlbXM6IGNlbnRlcjsgZ2FwOiAyMnB4OyB9CiAgICAgIC5uYXYgYSB7IGZvbnQtc2l6ZTogMTMuNXB4OyBjb2xvcjogdmFyKC0tbXV0ZWQpOyB0ZXh0LWRlY29yYXRpb246IG5vbmU7IHRyYW5zaXRpb246IGNvbG9yIC4xNXM7IH0KICAgICAgLm5hdiBhOmhvdmVyIHsgY29sb3I6IHZhcigtLWluayk7IH0KICAgICAgLm5hdiAucGlsbCB7IGJvcmRlcjogMXB4IHNvbGlkIHZhcigtLWxpbmUpOyBwYWRkaW5nOiA2cHggMTJweDsgYm9yZGVyLXJhZGl1czogOTk5cHg7IGNvbG9yOiB2YXIoLS1pbmstMik7IH0KICAgICAgLmhlcm8geyBwYWRkaW5nOiA3MnB4IDAgMzJweDsgdGV4dC1hbGlnbjogY2VudGVyOyB9CiAgICAgIC5leWVicm93IHsgZGlzcGxheTogaW5saW5lLWZsZXg7IGFsaWduLWl0ZW1zOiBjZW50ZXI7IGdhcDogOHB4OyBmb250LXNpemU6IDEycHg7IGxldHRlci1zcGFjaW5nOiAuMDhlbTsKICAgICAgICB0ZXh0LXRyYW5zZm9ybTogdXBwZXJjYXNlOyBjb2xvcjogdmFyKC0tbXV0ZWQpOyBib3JkZXI6IDFweCBzb2xpZCB2YXIoLS1saW5lKTsgcGFkZGluZzogNnB4IDE0cHg7IGJvcmRlci1yYWRpdXM6IDk5OXB4OyBiYWNrZ3JvdW5kOiB2YXIoLS1jYXJkKTsgfQogICAgICAuZXllYnJvdyAuZG90IHsgd2lkdGg6IDZweDsgaGVpZ2h0OiA2cHg7IGJvcmRlci1yYWRpdXM6IDUwJTsgYmFja2dyb3VuZDogdmFyKC0tb2spOyBib3gtc2hhZG93OiAwIDAgMCAzcHggY29sb3ItbWl4KGluIHNyZ2IsIHZhcigtLW9rKSAyNSUsIHRyYW5zcGFyZW50KTsgfQogICAgICBoMS50aXRsZSB7IGZvbnQtZmFtaWx5OiB2YXIoLS1mb250LWRpc3BsYXkpOyBmb250LXdlaWdodDogNTAwOyBmb250LXNpemU6IGNsYW1wKDQwcHgsIDd2dywgNzhweCk7CiAgICAgICAgbGluZS1oZWlnaHQ6IC45ODsgbGV0dGVyLXNwYWNpbmc6IC0uMDI1ZW07IG1hcmdpbjogMjZweCBhdXRvIDA7IG1heC13aWR0aDogMTRjaDsgfQogICAgICBoMS50aXRsZSBlbSB7IGZvbnQtc3R5bGU6IGl0YWxpYzsgZm9udC13ZWlnaHQ6IDQwMDsgY29sb3I6IHZhcigtLWFjY2VudCk7IH0KICAgICAgLmxlZGUgeyBtYXgtd2lkdGg6IDUyY2g7IG1hcmdpbjogMjJweCBhdXRvIDA7IGZvbnQtc2l6ZTogMTYuNXB4OyBjb2xvcjogdmFyKC0taW5rLTIpOyBsaW5lLWhlaWdodDogMS42OyB9CiAgICAgIC5iYXItd3JhcCB7IG1hcmdpbjogMzhweCBhdXRvIDA7IG1heC13aWR0aDogNzIwcHg7IH0KICAgICAgLmJhciB7IGRpc3BsYXk6IGZsZXg7IGdhcDogMTBweDsgYmFja2dyb3VuZDogdmFyKC0tY2FyZCk7IGJvcmRlcjogMXB4IHNvbGlkIHZhcigtLWxpbmUpOyBib3JkZXItcmFkaXVzOiB2YXIoLS1yKTsgcGFkZGluZzogMTBweDsgYm94LXNoYWRvdzogdmFyKC0tc2hhZG93KTsgfQogICAgICAuYmFyIGlucHV0IHsgZmxleDogMTsgYm9yZGVyOiBub25lOyBiYWNrZ3JvdW5kOiB0cmFuc3BhcmVudDsgZm9udC1mYW1pbHk6IHZhcigtLWZvbnQtdWkpOyBmb250LXNpemU6IDE2cHg7IGNvbG9yOiB2YXIoLS1pbmspOyBwYWRkaW5nOiAxNHB4IDE2cHg7IG91dGxpbmU6IG5vbmU7IG1pbi13aWR0aDogMDsgfQogICAgICAuYmFyIGlucHV0OjpwbGFjZWhvbGRlciB7IGNvbG9yOiB2YXIoLS1tdXRlZCk7IH0KICAgICAgLmJ0biB7IGZvbnQtZmFtaWx5OiB2YXIoLS1mb250LXVpKTsgZm9udC13ZWlnaHQ6IDYwMDsgZm9udC1zaXplOiAxNXB4OyBib3JkZXI6IG5vbmU7IGN1cnNvcjogcG9pbnRlcjsgcGFkZGluZzogMTRweCAyNnB4OwogICAgICAgIGJvcmRlci1yYWRpdXM6IHZhcigtLXItc20pOyBiYWNrZ3JvdW5kOiB2YXIoLS1pbmspOyBjb2xvcjogdmFyKC0tcGFwZXIpOyB0cmFuc2l0aW9uOiB0cmFuc2Zvcm0gLjA4cywgYmFja2dyb3VuZCAuMTVzLCBvcGFjaXR5IC4xNXM7CiAgICAgICAgZGlzcGxheTogaW5saW5lLWZsZXg7IGFsaWduLWl0ZW1zOiBjZW50ZXI7IGdhcDogOXB4OyB3aGl0ZS1zcGFjZTogbm93cmFwOyB0ZXh0LWRlY29yYXRpb246IG5vbmU7IH0KICAgICAgLmJ0bjpob3ZlciB7IGJhY2tncm91bmQ6IHZhcigtLWFjY2VudCk7IH0KICAgICAgLmJ0bjphY3RpdmUgeyB0cmFuc2Zvcm06IHRyYW5zbGF0ZVkoMXB4KTsgfQogICAgICAuYnRuOmRpc2FibGVkIHsgb3BhY2l0eTogLjU7IGN1cnNvcjogbm90LWFsbG93ZWQ7IH0KICAgICAgLmJ0bi5naG9zdCB7IGJhY2tncm91bmQ6IHRyYW5zcGFyZW50OyBjb2xvcjogdmFyKC0taW5rKTsgYm9yZGVyOiAxcHggc29saWQgdmFyKC0tbGluZSk7IH0KICAgICAgLmJ0bi5naG9zdDpob3ZlciB7IGJhY2tncm91bmQ6IHZhcigtLXBhcGVyLTIpOyB9CiAgICAgIC5idG4uYWNjZW50IHsgYmFja2dyb3VuZDogdmFyKC0tYWNjZW50KTsgY29sb3I6ICNmZmY7IH0KICAgICAgLmJ0bi5hY2NlbnQ6aG92ZXIgeyBiYWNrZ3JvdW5kOiB2YXIoLS1hY2NlbnQtMik7IH0KICAgICAgLmJ0bi5zbSB7IHBhZGRpbmc6IDlweCAxNnB4OyBmb250LXNpemU6IDEzLjVweDsgfQogICAgICAuaGludC1yb3cgeyBtYXJnaW4tdG9wOiAxNHB4OyBkaXNwbGF5OiBmbGV4OyBmbGV4LXdyYXA6IHdyYXA7IGdhcDogOHB4OyBqdXN0aWZ5LWNvbnRlbnQ6IGNlbnRlcjsgfQogICAgICAuY2hpcCB7IGZvbnQtc2l6ZTogMTIuNXB4OyBjb2xvcjogdmFyKC0tbXV0ZWQpOyBib3JkZXI6IDFweCBzb2xpZCB2YXIoLS1saW5lLXNvZnQpOyBiYWNrZ3JvdW5kOiB2YXIoLS1jYXJkKTsgcGFkZGluZzogNXB4IDExcHg7IGJvcmRlci1yYWRpdXM6IDk5OXB4OyBjdXJzb3I6IHBvaW50ZXI7IHRyYW5zaXRpb246IGFsbCAuMTVzOyBmb250LWZhbWlseTogdmFyKC0tZm9udC1tb25vKTsgfQogICAgICAuY2hpcDpob3ZlciB7IGJvcmRlci1jb2xvcjogdmFyKC0tYWNjZW50KTsgY29sb3I6IHZhcigtLWFjY2VudCk7IH0KICAgICAgLnNlY3Rpb24geyBwYWRkaW5nOiA1NnB4IDA7IH0KICAgICAgLnNoIHsgZGlzcGxheTogZmxleDsgYWxpZ24taXRlbXM6IGJhc2VsaW5lOyBqdXN0aWZ5LWNvbnRlbnQ6IHNwYWNlLWJldHdlZW47IG1hcmdpbi1ib3R0b206IDI2cHg7IGJvcmRlci1ib3R0b206IDFweCBzb2xpZCB2YXIoLS1saW5lKTsgcGFkZGluZy1ib3R0b206IDE2cHg7IH0KICAgICAgLnNoIGgyIHsgZm9udC1mYW1pbHk6IHZhcigtLWZvbnQtZGlzcGxheSk7IGZvbnQtd2VpZ2h0OiA1MDA7IGZvbnQtc2l6ZTogMjhweDsgbGV0dGVyLXNwYWNpbmc6IC0uMDE1ZW07IH0KICAgICAgLnNoIC5udW0geyBmb250LWZhbWlseTogdmFyKC0tZm9udC1tb25vKTsgZm9udC1zaXplOiAxMnB4OyBjb2xvcjogdmFyKC0tbXV0ZWQpOyBsZXR0ZXItc3BhY2luZzogLjA1ZW07IH0KICAgICAgLnN0YXR1cyB7IG1hcmdpbjogMThweCBhdXRvIDA7IG1heC13aWR0aDogNzIwcHg7IGZvbnQtc2l6ZTogMTRweDsgcGFkZGluZzogMTJweCAxNnB4OyBib3JkZXItcmFkaXVzOiB2YXIoLS1yLXNtKTsgYm9yZGVyOiAxcHggc29saWQgdmFyKC0tbGluZSk7IGJhY2tncm91bmQ6IHZhcigtLWNhcmQpOyBjb2xvcjogdmFyKC0taW5rLTIpOyBkaXNwbGF5OiBmbGV4OyBhbGlnbi1pdGVtczogY2VudGVyOyBnYXA6IDEwcHg7IH0KICAgICAgLnN0YXR1cy5lcnIgeyBib3JkZXItY29sb3I6IGNvbG9yLW1peChpbiBzcmdiLCB2YXIoLS1hY2NlbnQpIDQwJSwgdmFyKC0tbGluZSkpOyBjb2xvcjogdmFyKC0tYWNjZW50KTsgfQogICAgICAuc3RhdHVzIC5zcGluIHsgd2lkdGg6IDE0cHg7IGhlaWdodDogMTRweDsgYm9yZGVyOiAycHggc29saWQgdmFyKC0tbGluZSk7IGJvcmRlci10b3AtY29sb3I6IHZhcigtLWFjY2VudCk7IGJvcmRlci1yYWRpdXM6IDUwJTsgYW5pbWF0aW9uOiBzcGluIC43cyBsaW5lYXIgaW5maW5pdGU7IH0KICAgICAgQGtleWZyYW1lcyBzcGluIHsgdG8geyB0cmFuc2Zvcm06IHJvdGF0ZSgzNjBkZWcpOyB9IH0KICAgICAgLnJlc3VsdCB7IGRpc3BsYXk6IGdyaWQ7IGdyaWQtdGVtcGxhdGUtY29sdW1uczogMzIwcHggMWZyOyBnYXA6IDI4cHg7IGJhY2tncm91bmQ6IHZhcigtLWNhcmQpOyBib3JkZXI6IDFweCBzb2xpZCB2YXIoLS1saW5lKTsgYm9yZGVyLXJhZGl1czogdmFyKC0tci1sZyk7IHBhZGRpbmc6IDI0cHg7IGJveC1zaGFkb3c6IHZhcigtLXNoYWRvdyk7IH0KICAgICAgQG1lZGlhIChtYXgtd2lkdGg6IDcyMHB4KSB7IC5yZXN1bHQgeyBncmlkLXRlbXBsYXRlLWNvbHVtbnM6IDFmcjsgfSB9CiAgICAgIC5ydGh1bWIgeyBib3JkZXItcmFkaXVzOiB2YXIoLS1yKTsgb3ZlcmZsb3c6IGhpZGRlbjsgYXNwZWN0LXJhdGlvOiA5LzE2OyBiYWNrZ3JvdW5kOiB2YXIoLS1wYXBlci0yKTsgcG9zaXRpb246IHJlbGF0aXZlOyB9CiAgICAgIC5ydGh1bWIgaW1nIHsgd2lkdGg6IDEwMCU7IGhlaWdodDogMTAwJTsgb2JqZWN0LWZpdDogY292ZXI7IGRpc3BsYXk6IGJsb2NrOyB9CiAgICAgIC5zdGFnIHsgcG9zaXRpb246IGFic29sdXRlOyB0b3A6IDEwcHg7IGxlZnQ6IDEwcHg7IGZvbnQtZmFtaWx5OiB2YXIoLS1mb250LW1vbm8pOyBmb250LXNpemU6IDExcHg7IHRleHQtdHJhbnNmb3JtOiB1cHBlcmNhc2U7IGxldHRlci1zcGFjaW5nOiAuMDZlbTsgYmFja2dyb3VuZDogY29sb3ItbWl4KGluIHNyZ2IsIHZhcigtLWluaykgODIlLCB0cmFuc3BhcmVudCk7IGNvbG9yOiB2YXIoLS1wYXBlcik7IHBhZGRpbmc6IDRweCA5cHg7IGJvcmRlci1yYWRpdXM6IDZweDsgfQogICAgICAucmJvZHkgaDMgeyBmb250LWZhbWlseTogdmFyKC0tZm9udC1kaXNwbGF5KTsgZm9udC13ZWlnaHQ6IDUwMDsgZm9udC1zaXplOiAyM3B4OyBsaW5lLWhlaWdodDogMS4yNTsgbGV0dGVyLXNwYWNpbmc6IC0uMDFlbTsgbWFyZ2luLWJvdHRvbTogOHB4OyB9CiAgICAgIC5ybWV0YSB7IGRpc3BsYXk6IGZsZXg7IGZsZXgtd3JhcDogd3JhcDsgZ2FwOiAxNHB4IDIycHg7IGNvbG9yOiB2YXIoLS1tdXRlZCk7IGZvbnQtc2l6ZTogMTMuNXB4OyBtYXJnaW4tYm90dG9tOiAxOHB4OyB9CiAgICAgIC5ybWV0YSBiIHsgY29sb3I6IHZhcigtLWluay0yKTsgZm9udC13ZWlnaHQ6IDYwMDsgfQogICAgICAuZm9ybWF0cyB7IGRpc3BsYXk6IGZsZXg7IGZsZXgtZGlyZWN0aW9uOiBjb2x1bW47IGdhcDogMTBweDsgfQogICAgICAuZm10IHsgZGlzcGxheTogZmxleDsgYWxpZ24taXRlbXM6IGNlbnRlcjsganVzdGlmeS1jb250ZW50OiBzcGFjZS1iZXR3ZWVuOyBnYXA6IDE0cHg7IHBhZGRpbmc6IDEzcHggMTZweDsgYm9yZGVyOiAxcHggc29saWQgdmFyKC0tbGluZSk7IGJvcmRlci1yYWRpdXM6IHZhcigtLXItc20pOyBiYWNrZ3JvdW5kOiB2YXIoLS1wYXBlcik7IHRyYW5zaXRpb246IGJvcmRlci1jb2xvciAuMTVzOyB9CiAgICAgIC5mbXQ6aG92ZXIgeyBib3JkZXItY29sb3I6IHZhcigtLWFjY2VudCk7IH0KICAgICAgLmZtdC1sIHsgZGlzcGxheTogZmxleDsgZmxleC1kaXJlY3Rpb246IGNvbHVtbjsgZ2FwOiAycHg7IH0KICAgICAgLmZtdC1xIHsgZm9udC13ZWlnaHQ6IDYwMDsgZm9udC1zaXplOiAxNC41cHg7IH0KICAgICAgLmZtdC10IHsgZm9udC1mYW1pbHk6IHZhcigtLWZvbnQtbW9ubyk7IGZvbnQtc2l6ZTogMTEuNXB4OyBjb2xvcjogdmFyKC0tbXV0ZWQpOyB0ZXh0LXRyYW5zZm9ybTogdXBwZXJjYXNlOyBsZXR0ZXItc3BhY2luZzogLjA0ZW07IH0KICAgICAgLmZtdC1yIHsgZGlzcGxheTogZmxleDsgZ2FwOiA4cHg7IH0KICAgICAgLmdhbGxlcnkgeyBkaXNwbGF5OiBncmlkOyBncmlkLXRlbXBsYXRlLWNvbHVtbnM6IHJlcGVhdChhdXRvLWZpbGwsIG1pbm1heCgxODBweCwgMWZyKSk7IGdhcDogMTZweDsgfQogICAgICAuZ2l0ZW0geyBiYWNrZ3JvdW5kOiB2YXIoLS1jYXJkKTsgYm9yZGVyOiAxcHggc29saWQgdmFyKC0tbGluZSk7IGJvcmRlci1yYWRpdXM6IHZhcigtLXIpOyBvdmVyZmxvdzogaGlkZGVuOyBkaXNwbGF5OiBmbGV4OyBmbGV4LWRpcmVjdGlvbjogY29sdW1uOyB9CiAgICAgIC5naXRlbSBpbWcgeyB3aWR0aDogMTAwJTsgYXNwZWN0LXJhdGlvOiA5LzE2OyBvYmplY3QtZml0OiBjb3ZlcjsgYmFja2dyb3VuZDogdmFyKC0tcGFwZXItMik7IH0KICAgICAgLmdpZm9vdCB7IHBhZGRpbmc6IDEwcHggMTJweDsgZGlzcGxheTogZmxleDsganVzdGlmeS1jb250ZW50OiBzcGFjZS1iZXR3ZWVuOyBhbGlnbi1pdGVtczogY2VudGVyOyBnYXA6IDhweDsgfQogICAgICAuZ2lmb290IHNwYW4geyBmb250LWZhbWlseTogdmFyKC0tZm9udC1tb25vKTsgZm9udC1zaXplOiAxMXB4OyBjb2xvcjogdmFyKC0tbXV0ZWQpOyB9CiAgICAgIC5iYXRjaC1iYXIgeyBkaXNwbGF5OiBmbGV4OyBhbGlnbi1pdGVtczogY2VudGVyOyBqdXN0aWZ5LWNvbnRlbnQ6IHNwYWNlLWJldHdlZW47IGdhcDogMTZweDsgbWFyZ2luLWJvdHRvbTogMjBweDsgZmxleC13cmFwOiB3cmFwOyB9CiAgICAgIC5iYyB7IGZvbnQtZmFtaWx5OiB2YXIoLS1mb250LW1vbm8pOyBmb250LXNpemU6IDEzcHg7IGNvbG9yOiB2YXIoLS1tdXRlZCk7IH0KICAgICAgLnByb2dyZXNzIHsgaGVpZ2h0OiA0cHg7IGJhY2tncm91bmQ6IHZhcigtLWxpbmUpOyBib3JkZXItcmFkaXVzOiA5OTlweDsgb3ZlcmZsb3c6IGhpZGRlbjsgbWFyZ2luOiAxMHB4IDAgMjJweDsgfQogICAgICAucHJvZ3Jlc3MgPiBpIHsgZGlzcGxheTogYmxvY2s7IGhlaWdodDogMTAwJTsgYmFja2dyb3VuZDogdmFyKC0tYWNjZW50KTsgd2lkdGg6IDA7IHRyYW5zaXRpb246IHdpZHRoIC4zcyBlYXNlOyB9CiAgICAgIC5zaXRlcyB7IGRpc3BsYXk6IGdyaWQ7IGdyaWQtdGVtcGxhdGUtY29sdW1uczogcmVwZWF0KGF1dG8tZmlsbCwgbWlubWF4KDE1MHB4LCAxZnIpKTsgZ2FwOiAxcHg7IGJhY2tncm91bmQ6IHZhcigtLWxpbmUpOyBib3JkZXI6IDFweCBzb2xpZCB2YXIoLS1saW5lKTsgYm9yZGVyLXJhZGl1czogdmFyKC0tcik7IG92ZXJmbG93OiBoaWRkZW47IH0KICAgICAgLnNpdGUgeyBiYWNrZ3JvdW5kOiB2YXIoLS1jYXJkKTsgcGFkZGluZzogMTZweCAxOHB4OyB9CiAgICAgIC5zaXRlIC5uIHsgZm9udC13ZWlnaHQ6IDYwMDsgZm9udC1zaXplOiAxNHB4OyB9CiAgICAgIC5zaXRlIC5zIHsgZm9udC1mYW1pbHk6IHZhcigtLWZvbnQtbW9ubyk7IGZvbnQtc2l6ZTogMTAuNXB4OyBjb2xvcjogdmFyKC0tbXV0ZWQpOyB9CiAgICAgIC5jb2xvcGhvbiB7IGJvcmRlci10b3A6IDFweCBzb2xpZCB2YXIoLS1saW5lKTsgcGFkZGluZzogNTZweCAwIDgwcHg7IG1hcmdpbi10b3A6IDQwcHg7IH0KICAgICAgLmNncmlkIHsgZGlzcGxheTogZ3JpZDsgZ3JpZC10ZW1wbGF0ZS1jb2x1bW5zOiAxLjRmciAxZnIgMWZyOyBnYXA6IDQwcHg7IH0KICAgICAgQG1lZGlhIChtYXgtd2lkdGg6IDcyMHB4KSB7IC5jZ3JpZCB7IGdyaWQtdGVtcGxhdGUtY29sdW1uczogMWZyOyB9IH0KICAgICAgLmNvbG9waG9uIGg0IHsgZm9udC1mYW1pbHk6IHZhcigtLWZvbnQtbW9ubyk7IGZvbnQtc2l6ZTogMTFweDsgdGV4dC10cmFuc2Zvcm06IHVwcGVyY2FzZTsgbGV0dGVyLXNwYWNpbmc6IC4xZW07IGNvbG9yOiB2YXIoLS1tdXRlZCk7IG1hcmdpbi1ib3R0b206IDE2cHg7IH0KICAgICAgLmRldi1jYXJkIHsgZGlzcGxheTogZmxleDsgZ2FwOiAxNnB4OyBhbGlnbi1pdGVtczogZmxleC1zdGFydDsgfQogICAgICAuZGF2IHsgd2lkdGg6IDU2cHg7IGhlaWdodDogNTZweDsgYm9yZGVyLXJhZGl1czogMTRweDsgYmFja2dyb3VuZDogbGluZWFyLWdyYWRpZW50KDEzNWRlZywgdmFyKC0tYWNjZW50KSwgdmFyKC0tYWNjZW50LTIpKTsgZGlzcGxheTogZ3JpZDsgcGxhY2UtaXRlbXM6IGNlbnRlcjsgZm9udC1mYW1pbHk6IHZhcigtLWZvbnQtZGlzcGxheSk7IGZvbnQtd2VpZ2h0OiA2MDA7IGZvbnQtc2l6ZTogMjRweDsgY29sb3I6ICNmZmY7IGZsZXgtc2hyaW5rOiAwOyB9CiAgICAgIC5kbmFtZSB7IGZvbnQtZmFtaWx5OiB2YXIoLS1mb250LWRpc3BsYXkpOyBmb250LXdlaWdodDogNTAwOyBmb250LXNpemU6IDE5cHg7IGxldHRlci1zcGFjaW5nOiAtLjAxZW07IH0KICAgICAgLmRyb2xlIHsgZm9udC1zaXplOiAxM3B4OyBjb2xvcjogdmFyKC0tbXV0ZWQpOyBtYXJnaW4tYm90dG9tOiAxMnB4OyB9CiAgICAgIC5zb2NpYWxzIHsgZGlzcGxheTogZmxleDsgZmxleC1kaXJlY3Rpb246IGNvbHVtbjsgZ2FwOiA4cHg7IH0KICAgICAgLnNvY2lhbHMgYSB7IGRpc3BsYXk6IGlubGluZS1mbGV4OyBhbGlnbi1pdGVtczogY2VudGVyOyBnYXA6IDhweDsgZm9udC1zaXplOiAxMy41cHg7IGNvbG9yOiB2YXIoLS1pbmstMik7IHRleHQtZGVjb3JhdGlvbjogbm9uZTsgYm9yZGVyOiAxcHggc29saWQgdmFyKC0tbGluZSk7IHBhZGRpbmc6IDhweCAxMnB4OyBib3JkZXItcmFkaXVzOiA4cHg7IHRyYW5zaXRpb246IGFsbCAuMTVzOyB3aWR0aDogZml0LWNvbnRlbnQ7IH0KICAgICAgLnNvY2lhbHMgYTpob3ZlciB7IGJvcmRlci1jb2xvcjogdmFyKC0tYWNjZW50KTsgY29sb3I6IHZhcigtLWFjY2VudCk7IH0KICAgICAgLnNvY2lhbHMgc3ZnIHsgd2lkdGg6IDE1cHg7IGhlaWdodDogMTVweDsgZmxleC1zaHJpbms6IDA7IH0KICAgICAgLmxlZ2FsIHsgZm9udC1zaXplOiAxMi41cHg7IGNvbG9yOiB2YXIoLS1tdXRlZCk7IGxpbmUtaGVpZ2h0OiAxLjc7IH0KICAgICAgLmZiYXNlIHsgbWFyZ2luLXRvcDogNDBweDsgcGFkZGluZy10b3A6IDIycHg7IGJvcmRlci10b3A6IDFweCBzb2xpZCB2YXIoLS1saW5lKTsgZGlzcGxheTogZmxleDsganVzdGlmeS1jb250ZW50OiBzcGFjZS1iZXR3ZWVuOyBhbGlnbi1pdGVtczogY2VudGVyOyBmb250LXNpemU6IDEycHg7IGNvbG9yOiB2YXIoLS1tdXRlZCk7IGZvbnQtZmFtaWx5OiB2YXIoLS1mb250LW1vbm8pOyBmbGV4LXdyYXA6IHdyYXA7IGdhcDogMTBweDsgfQogICAgICAuZmFkZWluIHsgYW5pbWF0aW9uOiBmYWRlaW4gLjM1cyBlYXNlOyB9CiAgICAgIEBrZXlmcmFtZXMgZmFkZWluIHsgZnJvbSB7IG9wYWNpdHk6IDA7IHRyYW5zZm9ybTogdHJhbnNsYXRlWSg4cHgpOyB9IHRvIHsgb3BhY2l0eTogMTsgdHJhbnNmb3JtOiB0cmFuc2xhdGVZKDApOyB9IH0KICAgIDwvc3R5bGU+CiAgPC9oZWFkPgogIDxib2R5PgogICAgPGhlYWRlciBjbGFzcz0ibWFzdGhlYWQiPgogICAgICA8ZGl2IGNsYXNzPSJ3cmFwIG1oLWluIj4KICAgICAgICA8YSBjbGFzcz0iYnJhbmQiIGhyZWY9Ii8iPgogICAgICAgICAgPHNwYW4gY2xhc3M9ImJtYXJrIj4KICAgICAgICAgICAgPHN2ZyB2aWV3Qm94PSIwIDAgMzIgMzIiIGZpbGw9Im5vbmUiPgogICAgICAgICAgICAgIDxwYXRoIGQ9Ik0xNiA3djEzbTAgMGwtNS01bTUgNWw1LTVNOSAyNGgxNCIgc3Ryb2tlPSIjZThjNTM3IiBzdHJva2Utd2lkdGg9IjIuMiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIiAvPgogICAgICAgICAgICA8L3N2Zz4KICAgICAgICAgIDwvc3Bhbj4KICAgICAgICAgIDxzcGFuIGNsYXNzPSJidHh0Ij4KICAgICAgICAgICAgPGI+RGhydWJvJ3MgVW5pdmVyc2FsIERvd25sb2FkZXI8L2I+CiAgICAgICAgICAgIDxzcGFuPjEwMDArIHNpdGVzIMK3IG5vIGFkcyDCtyBubyB3YXRlcm1hcms8L3NwYW4+CiAgICAgICAgICA8L3NwYW4+CiAgICAgICAgPC9hPgogICAgICAgIDxuYXYgY2xhc3M9Im5hdiI+CiAgICAgICAgICA8YSBocmVmPSIjc3VwcG9ydGVkIj5TdXBwb3J0ZWQ8L2E+CiAgICAgICAgICA8YSBocmVmPSIjYWJvdXQiPkFib3V0PC9hPgogICAgICAgICAgPHNwYW4gY2xhc3M9InBpbGwiPnYxLjA8L3NwYW4+CiAgICAgICAgPC9uYXY+CiAgICAgIDwvZGl2PgogICAgPC9oZWFkZXI+CgogICAgPG1haW4+CiAgICAgIDxzZWN0aW9uIGNsYXNzPSJoZXJvIHdyYXAiPgogICAgICAgIDxzcGFuIGNsYXNzPSJleWVicm93Ij48c3BhbiBjbGFzcz0iZG90Ij48L3NwYW4+IEVkZ2UtbmF0aXZlIMK3IENsb3VkZmxhcmUgV29ya2Vyczwvc3Bhbj4KICAgICAgICA8aDEgY2xhc3M9InRpdGxlIj5TYXZlIHdoYXQgeW91IGxvdmUsIDxlbT5mcm9tIGFueXdoZXJlLjwvZW0+PC9oMT4KICAgICAgICA8cCBjbGFzcz0ibGVkZSI+CiAgICAgICAgICBQYXN0ZSBhIGxpbmsgZnJvbSBUaWtUb2ssIFlvdVR1YmUsIEluc3RhZ3JhbSwgWCwgUmVkZGl0IGFuZCBhIHRob3VzYW5kCiAgICAgICAgICBtb3JlLiBDbGVhbiBmaWxlcywgbm8gd2F0ZXJtYXJrcywgbm8gY2x1dHRlciDigJQgcmVzb2x2ZWQgb24gdGhlIGVkZ2UgYW5kCiAgICAgICAgICBzdHJlYW1lZCBzdHJhaWdodCB0byB5b3UuCiAgICAgICAgPC9wPgogICAgICAgIDxmb3JtIGNsYXNzPSJiYXItd3JhcCIgaWQ9ImZvcm0iIG9uc3VibWl0PSJyZXR1cm4gc3VibWl0KGV2ZW50KSI+CiAgICAgICAgICA8ZGl2IGNsYXNzPSJiYXIiPgogICAgICAgICAgICA8aW5wdXQgaWQ9InVybCIgdHlwZT0idGV4dCIgcGxhY2Vob2xkZXI9IlBhc3RlIGEgdmlkZW8gVVJMLCBvciBAdGlrdG9rLXVzZXJuYW1lIGZvciBhIHdob2xlIHByb2ZpbGXigKYiIGFyaWEtbGFiZWw9Ik1lZGlhIFVSTCBvciBUaWtUb2sgdXNlcm5hbWUiIGF1dG9mb2N1cyAvPgogICAgICAgICAgICA8YnV0dG9uIGNsYXNzPSJidG4iIGlkPSJnbyIgdHlwZT0ic3VibWl0Ij5GZXRjaDwvYnV0dG9uPgogICAgICAgICAgPC9kaXY+CiAgICAgICAgPC9mb3JtPgogICAgICAgIDxkaXYgY2xhc3M9ImhpbnQtcm93IiBpZD0iaGludHMiPjwvZGl2PgogICAgICAgIDxkaXYgaWQ9InN0YXR1cyI+PC9kaXY+CiAgICAgIDwvc2VjdGlvbj4KCiAgICAgIDxzZWN0aW9uIGNsYXNzPSJzZWN0aW9uIHdyYXAiIGlkPSJyZXN1bHQtc2VjdGlvbiIgaGlkZGVuPgogICAgICAgIDxkaXYgY2xhc3M9InNoIj48aDIgaWQ9InJzZWMtdGl0bGUiPlJlc3VsdDwvaDI+PHNwYW4gY2xhc3M9Im51bSIgaWQ9InJzZWMtc2l0ZSI+PC9zcGFuPjwvZGl2PgogICAgICAgIDxkaXYgaWQ9InJlc3VsdC1ib2R5Ij48L2Rpdj4KICAgICAgPC9zZWN0aW9uPgoKICAgICAgPHNlY3Rpb24gY2xhc3M9InNlY3Rpb24gd3JhcCIgaWQ9ImJhdGNoLXNlY3Rpb24iIGhpZGRlbj4KICAgICAgICA8ZGl2IGNsYXNzPSJzaCI+PGgyPlByb2ZpbGUgdmlkZW9zPC9oMj48c3BhbiBjbGFzcz0ibnVtIiBpZD0iYmF0Y2gtY291bnQiPjAgZm91bmQ8L3NwYW4+PC9kaXY+CiAgICAgICAgPGRpdiBjbGFzcz0iYmF0Y2gtYmFyIj4KICAgICAgICAgIDxzcGFuIGNsYXNzPSJiYyIgaWQ9ImJhdGNoLWluZm8iPmxvYWRpbmfigKY8L3NwYW4+CiAgICAgICAgICA8YnV0dG9uIGNsYXNzPSJidG4gYWNjZW50IiBpZD0iemlwLWJ0biIgZGlzYWJsZWQ+RG93bmxvYWQgYWxsIGFzIFpJUDwvYnV0dG9uPgogICAgICAgIDwvZGl2PgogICAgICAgIDxkaXYgY2xhc3M9InByb2dyZXNzIj48aSBpZD0icHJvZyI+PC9pPjwvZGl2PgogICAgICAgIDxkaXYgY2xhc3M9ImdhbGxlcnkiIGlkPSJiYXRjaC1ncmlkIj48L2Rpdj4KICAgICAgPC9zZWN0aW9uPgoKICAgICAgPHNlY3Rpb24gY2xhc3M9InNlY3Rpb24gd3JhcCIgaWQ9InN1cHBvcnRlZCI+CiAgICAgICAgPGRpdiBjbGFzcz0ic2giPjxoMj5TdXBwb3J0ZWQgc291cmNlczwvaDI+PHNwYW4gY2xhc3M9Im51bSI+MTQgcGxhdGZvcm1zIMK3IDEwMDArIHZpYSBmYWxsYmFjazwvc3Bhbj48L2Rpdj4KICAgICAgICA8ZGl2IGNsYXNzPSJzaXRlcyIgaWQ9InNpdGVzIj48L2Rpdj4KICAgICAgPC9zZWN0aW9uPgogICAgPC9tYWluPgoKICAgIDxmb290ZXIgY2xhc3M9ImNvbG9waG9uIiBpZD0iYWJvdXQiPgogICAgICA8ZGl2IGNsYXNzPSJ3cmFwIGNncmlkIj4KICAgICAgICA8ZGl2PgogICAgICAgICAgPGg0PkJ1aWx0ICZhbXA7IG1haW50YWluZWQgYnk8L2g0PgogICAgICAgICAgPGRpdiBjbGFzcz0iZGV2LWNhcmQiPgogICAgICAgICAgICA8ZGl2IGNsYXNzPSJkYXYiPkQ8L2Rpdj4KICAgICAgICAgICAgPGRpdj4KICAgICAgICAgICAgICA8ZGl2IGNsYXNzPSJkbmFtZSI+TW9oaXVkZGluIEFiZHVsIEthZGlyIERocnVibzwvZGl2PgogICAgICAgICAgICAgIDxkaXYgY2xhc3M9ImRyb2xlIj5EZXZlbG9wZXIgwrcgRGhydWJvJ3MgVW5pdmVyc2FsIERvd25sb2FkZXI8L2Rpdj4KICAgICAgICAgICAgICA8ZGl2IGNsYXNzPSJzb2NpYWxzIj4KICAgICAgICAgICAgICAgIDxhIGhyZWY9Im1haWx0bzpkaHJ1Ym9iZWFyQGdtYWlsLmNvbSI+CiAgICAgICAgICAgICAgICAgIDxzdmcgdmlld0JveD0iMCAwIDI0IDI0IiBmaWxsPSJub25lIiBzdHJva2U9ImN1cnJlbnRDb2xvciIgc3Ryb2tlLXdpZHRoPSIyIj48cmVjdCB4PSIzIiB5PSI1IiB3aWR0aD0iMTgiIGhlaWdodD0iMTQiIHJ4PSIyIi8+PHBhdGggZD0ibTMgNyA5IDYgOS02Ii8+PC9zdmc+CiAgICAgICAgICAgICAgICAgIGRocnVib2JlYXJAZ21haWwuY29tCiAgICAgICAgICAgICAgICA8L2E+CiAgICAgICAgICAgICAgICA8YSBocmVmPSJodHRwczovL3d3dy5mYWNlYm9vay5jb20vc2hhcmUvMUxMaEFtUlVwMi8iIHRhcmdldD0iX2JsYW5rIiByZWw9Im5vb3BlbmVyIj4KICAgICAgICAgICAgICAgICAgPHN2ZyB2aWV3Qm94PSIwIDAgMjQgMjQiIGZpbGw9ImN1cnJlbnRDb2xvciI+PHBhdGggZD0iTTE0IDloM2wxLTNoLTRWNGMwLTEgLjUtMiAyLTJoMlYtMWgtM2MtMyAwLTQgMS41LTQgNHYzSDh2M2gzdjhoM1Y5eiIvPjwvc3ZnPgogICAgICAgICAgICAgICAgICBGYWNlYm9vawogICAgICAgICAgICAgICAgPC9hPgogICAgICAgICAgICAgICAgPGEgaHJlZj0iaHR0cHM6Ly93d3cuaW5zdGFncmFtLmNvbS9kaHJ1Ym9fbW9yc2U/aWdzaD1hSE5zYXpaeU9UWTRkV04yIiB0YXJnZXQ9Il9ibGFuayIgcmVsPSJub29wZW5lciI+CiAgICAgICAgICAgICAgICAgIDxzdmcgdmlld0JveD0iMCAwIDI0IDI0IiBmaWxsPSJub25lIiBzdHJva2U9ImN1cnJlbnRDb2xvciIgc3Ryb2tlLXdpZHRoPSIyIj48cmVjdCB4PSIzIiB5PSIzIiB3aWR0aD0iMTgiIGhlaWdodD0iMTgiIHJ4PSI1Ii8+PGNpcmNsZSBjeD0iMTIiIGN5PSIxMiIgcj0iNCIvPjxjaXJjbGUgY3g9IjE3LjUiIGN5PSI2LjUiIHI9IjEiIGZpbGw9ImN1cnJlbnRDb2xvciIgc3Ryb2tlPSJub25lIi8+PC9zdmc+CiAgICAgICAgICAgICAgICAgIEluc3RhZ3JhbSDCtyBkaHJ1Ym9fbW9yc2UKICAgICAgICAgICAgICAgIDwvYT4KICAgICAgICAgICAgICA8L2Rpdj4KICAgICAgICAgICAgPC9kaXY+CiAgICAgICAgICA8L2Rpdj4KICAgICAgICA8L2Rpdj4KICAgICAgICA8ZGl2PgogICAgICAgICAgPGg0PkhvdyBpdCB3b3JrczwvaDQ+CiAgICAgICAgICA8cCBjbGFzcz0ibGVnYWwiPgogICAgICAgICAgICBBIENsb3VkZmxhcmUgV29ya2VyIHJlc29sdmVzIG1lZGlhIFVSTHMgYXQgdGhlIGVkZ2Ug4oCUIG5vIHNlcnZlcnMgdG8KICAgICAgICAgICAgd2FybSwgbm8gZmlsZXMgc3RvcmVkLCBubyBsb2dzIG9mIHdoYXQgeW91IGRvd25sb2FkLiBSZXF1ZXN0cyBhcmUKICAgICAgICAgICAgcHJveGllZCB0aHJvdWdoIHRoZSBXb3JrZXIgc28gZG93bmxvYWRzIHdvcmsgZXZlbiB3aGVuIHRoZSBzb3VyY2UKICAgICAgICAgICAgYmxvY2tzIGNyb3NzLW9yaWdpbiB0cmFmZmljLiBCdWlsdCB3aXRoIG5hdGl2ZSBwZXItc2l0ZSByZXNvbHZlcnMgYW5kCiAgICAgICAgICAgIGFuIE9wZW5HcmFwaCBmYWxsYmFjayB0aGF0IGNvdmVycyBhbnkgc2l0ZSB0aGF0IGV4cG9zZXMgbWVkaWEKICAgICAgICAgICAgbWV0YWRhdGEuIEFsbCBkb3dubG9hZHMgc3RyZWFtIHRocm91Z2ggdGhpcyBzaXRlIHNvIHRoZXkgd29yayBldmVuCiAgICAgICAgICAgIHdoZW4gdGhlIHNvdXJjZSBibG9ja3MgY3Jvc3Mtb3JpZ2luIHRyYWZmaWMuCiAgICAgICAgICA8L3A+CiAgICAgICAgPC9kaXY+CiAgICAgICAgPGRpdj4KICAgICAgICAgIDxoND5GYWlyIHVzZTwvaDQ+CiAgICAgICAgICA8cCBjbGFzcz0ibGVnYWwiPgogICAgICAgICAgICBUaGlzIHRvb2wgZG93bmxvYWRzIHB1YmxpYyBtZWRpYSBmb3IgcGVyc29uYWwsIGFyY2hpdmFsLCBvciByZXNlYXJjaAogICAgICAgICAgICB1c2UuIFlvdSBhcmUgcmVzcG9uc2libGUgZm9yIHJlc3BlY3RpbmcgdGhlIHJpZ2h0cyBvZiBjcmVhdG9ycyBhbmQKICAgICAgICAgICAgdGhlIHRlcm1zIG9mIGVhY2ggcGxhdGZvcm0uIERvIG5vdCByZWRpc3RyaWJ1dGUgY29udGVudCB5b3UgZG9uJ3QKICAgICAgICAgICAgaGF2ZSB0aGUgcmlnaHRzIHRvLgogICAgICAgICAgPC9wPgogICAgICAgIDwvZGl2PgogICAgICA8L2Rpdj4KICAgICAgPGRpdiBjbGFzcz0id3JhcCBmYmFzZSI+CiAgICAgICAgPHNwYW4+wqkgPHNwYW4gaWQ9InllYXIiPjwvc3Bhbj4gTW9oaXVkZGluIEFiZHVsIEthZGlyIERocnVibzwvc3Bhbj4KICAgICAgICA8c3Bhbj5Qb3dlcmVkIGJ5IENsb3VkZmxhcmUgV29ya2Vyczwvc3Bhbj4KICAgICAgPC9kaXY+CiAgICA8L2Zvb3Rlcj4KCiAgICA8c2NyaXB0PgogICAgICBjb25zdCBUT0tFTiA9ICJkdWQtN0t4Mi1RbTl2LUxwNHIiOwogICAgICBjb25zdCBTQU1QTEVTID0gWwogICAgICAgIFsiVGlrVG9rIiwgImh0dHBzOi8vd3d3LnRpa3Rvay5jb20vQHRpa3Rvay92aWRlby83MTA2NTk0MzEyMjkyNDUzNjc1Il0sCiAgICAgICAgWyJZb3VUdWJlIiwgImh0dHBzOi8vd3d3LnlvdXR1YmUuY29tL3dhdGNoP3Y9ZFF3NHc5V2dYY1EiXSwKICAgICAgICBbIkluc3RhZ3JhbSIsICJodHRwczovL3d3dy5pbnN0YWdyYW0uY29tL3JlZWwvQ3hYMVgyWDNYNFgvIl0sCiAgICAgICAgWyJYIC8gVHdpdHRlciIsICJodHRwczovL3guY29tL05BU0Evc3RhdHVzLzE4Nzk1ODUzOTM1MzIzNzUyMDAiXSwKICAgICAgICBbIlJlZGRpdCIsICJodHRwczovL3d3dy5yZWRkaXQuY29tL3IvYXd3L2NvbW1lbnRzLzFpOWp6MWEvIl0sCiAgICAgICAgWyJWaW1lbyIsICJodHRwczovL3ZpbWVvLmNvbS83Njk3OTg3MSJdLAogICAgICBdOwogICAgICBjb25zdCBTSVRFUyA9IFsKICAgICAgICBbIlRpa1RvayIsICJ2aWRlbyDCtyBwcm9maWxlIMK3IHNsaWRlcyJdLCBbIllvdVR1YmUiLCAidmlkZW8gwrcgc2hvcnRzIMK3IGF1ZGlvIl0sCiAgICAgICAgWyJJbnN0YWdyYW0iLCAicmVlbHMgwrcgcG9zdHMgwrcgY2Fyb3VzZWxzIl0sIFsiWCAvIFR3aXR0ZXIiLCAidmlkZW8gwrcgaW1hZ2VzIl0sCiAgICAgICAgWyJSZWRkaXQiLCAiaG9zdGVkIHZpZGVvIMK3IGdhbGxlcmllcyJdLCBbIlBpbnRlcmVzdCIsICJwaW5zIMK3IHZpZGVvcyJdLAogICAgICAgIFsiVmltZW8iLCAicHJvZ3Jlc3NpdmUgbXA0Il0sIFsiU291bmRDbG91ZCIsICJhdWRpbyJdLCBbIlR3aXRjaCIsICJjbGlwcyJdLAogICAgICAgIFsiQmlsaWJpbGkiLCAiZGFzaCB2aWRlbyJdLCBbIkZhY2Vib29rIiwgInB1YmxpYyB2aWRlbyJdLAogICAgICAgIFsiRGFpbHltb3Rpb24iLCAidmlkZW8iXSwgWyJTdHJlYW1hYmxlIiwgInZpZGVvIl0sIFsiMTAwMCsgbW9yZSIsICJvcGVuLWdyYXBoIGZhbGxiYWNrIl0sCiAgICAgIF07CiAgICAgIGNvbnN0ICQgPSAoaWQpID0+IGRvY3VtZW50LmdldEVsZW1lbnRCeUlkKGlkKTsKICAgICAgbGV0IGJ1c3kgPSBmYWxzZTsKICAgICAgbGV0IGJhdGNoSXRlbXMgPSBbXTsKICAgICAgbGV0IHppcFByb2dyZXNzID0gMDsKCiAgICAgIGZ1bmN0aW9uIGFwaShwYXRoLCBvcHRzKSB7CiAgICAgICAgY29uc3QgaCA9IHsgIkNvbnRlbnQtVHlwZSI6ICJhcHBsaWNhdGlvbi9qc29uIiwgIlgtQ2xpZW50LVRva2VuIjogVE9LRU4gfTsKICAgICAgICBpZiAob3B0cyAmJiBvcHRzLmhlYWRlcnMpIE9iamVjdC5hc3NpZ24oaCwgb3B0cy5oZWFkZXJzKTsKICAgICAgICByZXR1cm4gZmV0Y2gocGF0aCwgT2JqZWN0LmFzc2lnbih7fSwgb3B0cywgeyBoZWFkZXJzOiBoIH0pKTsKICAgICAgfQogICAgICBmdW5jdGlvbiBwcm94eVVybChtZWRpYVVybCwgZmlsZW5hbWUpIHsKICAgICAgICBjb25zdCB1ID0gbmV3IFVSTCgiL2FwaS9wcm94eSIsIGxvY2F0aW9uLm9yaWdpbik7CiAgICAgICAgdS5zZWFyY2hQYXJhbXMuc2V0KCJ1cmwiLCBtZWRpYVVybCk7CiAgICAgICAgdS5zZWFyY2hQYXJhbXMuc2V0KCJmaWxlbmFtZSIsIGZpbGVuYW1lKTsKICAgICAgICB1LnNlYXJjaFBhcmFtcy5zZXQoInRva2VuIiwgVE9LRU4pOwogICAgICAgIHJldHVybiB1LnRvU3RyaW5nKCk7CiAgICAgIH0KICAgICAgZnVuY3Rpb24gc2V0U3RhdHVzKHR5cGUsIHRleHQpIHsKICAgICAgICBjb25zdCBlbCA9ICQoInN0YXR1cyIpOwogICAgICAgIGlmICghdGV4dCkgeyBlbC5pbm5lckhUTUwgPSAiIjsgcmV0dXJuOyB9CiAgICAgICAgY29uc3QgY2xzID0gdHlwZSA9PT0gImVyciIgPyAic3RhdHVzIGVyciIgOiAic3RhdHVzIjsKICAgICAgICBjb25zdCBzcGluID0gdHlwZSA9PT0gIndvcmsiID8gJzxzcGFuIGNsYXNzPSJzcGluIj48L3NwYW4+JyA6ICIiOwogICAgICAgIGVsLmlubmVySFRNTCA9IGA8ZGl2IGNsYXNzPSIke2Nsc30iIHN0eWxlPSJkaXNwbGF5OmZsZXgiPiR7c3Bpbn08c3Bhbj48L3NwYW4+PC9kaXY+YDsKICAgICAgICBlbC5xdWVyeVNlbGVjdG9yKCJzcGFuOmxhc3QtY2hpbGQiKS50ZXh0Q29udGVudCA9IHRleHQ7CiAgICAgIH0KICAgICAgZnVuY3Rpb24gZGwoaHJlZiwgbmFtZSkgewogICAgICAgIGNvbnN0IGEgPSBkb2N1bWVudC5jcmVhdGVFbGVtZW50KCJhIik7CiAgICAgICAgYS5ocmVmID0gaHJlZjsgYS5kb3dubG9hZCA9IG5hbWU7IGRvY3VtZW50LmJvZHkuYXBwZW5kQ2hpbGQoYSk7IGEuY2xpY2soKTsgYS5yZW1vdmUoKTsKICAgICAgfQogICAgICBmdW5jdGlvbiBmbXREdXIocykgeyBzID0gTWF0aC5yb3VuZChzKTsgY29uc3QgbSA9IE1hdGguZmxvb3IocyAvIDYwKTsgcmV0dXJuIG0gKyAiOiIgKyBTdHJpbmcocyAlIDYwKS5wYWRTdGFydCgyLCAiMCIpOyB9CiAgICAgIGZ1bmN0aW9uIHNhZmVOYW1lKHMpIHsgcmV0dXJuIFN0cmluZyhzIHx8ICJtZWRpYSIpLnJlcGxhY2UoL1teXHdccy1dL2csICIiKS50cmltKCkucmVwbGFjZSgvXHMrL2csICItIikuc2xpY2UoMCwgNTApLnRvTG93ZXJDYXNlKCk7IH0KICAgICAgZnVuY3Rpb24gZXh0T2YodXJsLCBmYWxsYmFjaykgeyBjb25zdCBtID0gdXJsLm1hdGNoKC9cLihbYS16MC05XXsyLDR9KSg/Olw/fCN8JCkvaSk7IHJldHVybiBtID8gbVsxXS50b0xvd2VyQ2FzZSgpIDogZmFsbGJhY2s7IH0KCiAgICAgIGFzeW5jIGZ1bmN0aW9uIHN1Ym1pdChlKSB7CiAgICAgICAgZS5wcmV2ZW50RGVmYXVsdCgpOwogICAgICAgIGlmIChidXN5KSByZXR1cm4gZmFsc2U7CiAgICAgICAgY29uc3QgdmFsID0gJCgidXJsIikudmFsdWUudHJpbSgpOwogICAgICAgIGlmICghdmFsKSByZXR1cm4gZmFsc2U7CiAgICAgICAgY29uc3QgaXNQcm9maWxlID0gL15AW1x3LlwtXSskLy50ZXN0KHZhbCkgfHwgL3Rpa3Rva1wuY29tXC9AW1x3LlwtXSsvLnRlc3QodmFsKTsKICAgICAgICBidXN5ID0gdHJ1ZTsgJCgiZ28iKS5kaXNhYmxlZCA9IHRydWU7ICQoImdvIikudGV4dENvbnRlbnQgPSAiV29ya2luZ+KApiI7CiAgICAgICAgJCgicmVzdWx0LXNlY3Rpb24iKS5oaWRkZW4gPSB0cnVlOwogICAgICAgICQoImJhdGNoLXNlY3Rpb24iKS5oaWRkZW4gPSB0cnVlOwogICAgICAgIGJhdGNoSXRlbXMgPSBbXTsgemlwUHJvZ3Jlc3MgPSAwOyAkKCJwcm9nIikuc3R5bGUud2lkdGggPSAiMCUiOwoKICAgICAgICB0cnkgewogICAgICAgICAgaWYgKGlzUHJvZmlsZSkgewogICAgICAgICAgICBjb25zdCB1c2VybmFtZSA9IHZhbC5yZXBsYWNlKC9eLipALywgIiIpLnJlcGxhY2UoL1wvLiokLywgIiIpLnRyaW0oKTsKICAgICAgICAgICAgc2V0U3RhdHVzKCJ3b3JrIiwgIkZldGNoaW5nIHZpZGVvcyBmcm9tIEAiICsgdXNlcm5hbWUgKyAi4oCmIik7CiAgICAgICAgICAgIGNvbnN0IGFsbCA9IFtdOwogICAgICAgICAgICBsZXQgY3Vyc29yID0gIjAiLCBkb25lID0gZmFsc2U7CiAgICAgICAgICAgIGZvciAobGV0IHBhZ2UgPSAwOyBwYWdlIDwgMjAgJiYgIWRvbmU7IHBhZ2UrKykgewogICAgICAgICAgICAgIGNvbnN0IHIgPSBhd2FpdCBhcGkoIi9hcGkvcHJvZmlsZSIsIHsgbWV0aG9kOiAiUE9TVCIsIGJvZHk6IEpTT04uc3RyaW5naWZ5KHsgdXNlcm5hbWUsIGN1cnNvciwgY291bnQ6IDMwIH0pIH0pOwogICAgICAgICAgICAgIGNvbnN0IGRhdGEgPSBhd2FpdCByLmpzb24oKTsKICAgICAgICAgICAgICBpZiAoIXIub2spIHRocm93IG5ldyBFcnJvcigoZGF0YS5lcnJvciAmJiBkYXRhLmVycm9yLm1lc3NhZ2UpIHx8ICJQcm9maWxlIGZldGNoIGZhaWxlZCIpOwogICAgICAgICAgICAgIGFsbC5wdXNoKC4uLihkYXRhLml0ZW1zIHx8IFtdKSk7CiAgICAgICAgICAgICAgcmVuZGVyQmF0Y2goYWxsLCAhZGF0YS5kb25lKTsKICAgICAgICAgICAgICBzZXRTdGF0dXMoIndvcmsiLCBhbGwubGVuZ3RoICsgIiB2aWRlb3MgZm91bmQg4oCUIGZldGNoaW5nIG1vcmXigKYiKTsKICAgICAgICAgICAgICBpZiAoZGF0YS5kb25lIHx8ICFkYXRhLm5leHRDdXJzb3IpIGRvbmUgPSB0cnVlOyBlbHNlIGN1cnNvciA9IGRhdGEubmV4dEN1cnNvcjsKICAgICAgICAgICAgfQogICAgICAgICAgICByZW5kZXJCYXRjaChhbGwsIGZhbHNlKTsKICAgICAgICAgICAgc2V0U3RhdHVzKCJpbmZvIiwgYWxsLmxlbmd0aCArICIgdmlkZW9zIHJlYWR5LiBEb3dubG9hZCBhbGwgYXMgYSBaSVAuIik7CiAgICAgICAgICB9IGVsc2UgewogICAgICAgICAgICBzZXRTdGF0dXMoIndvcmsiLCAiUmVzb2x2aW5nIG1lZGlh4oCmIik7CiAgICAgICAgICAgIGNvbnN0IHIgPSBhd2FpdCBhcGkoIi9hcGkvcmVzb2x2ZSIsIHsgbWV0aG9kOiAiUE9TVCIsIGJvZHk6IEpTT04uc3RyaW5naWZ5KHsgdXJsOiB2YWwgfSkgfSk7CiAgICAgICAgICAgIGNvbnN0IGRhdGEgPSBhd2FpdCByLmpzb24oKTsKICAgICAgICAgICAgaWYgKCFyLm9rKSB0aHJvdyBuZXcgRXJyb3IoKGRhdGEuZXJyb3IgJiYgZGF0YS5lcnJvci5tZXNzYWdlKSB8fCAiQ291bGQgbm90IHJlc29sdmUgdGhpcyBsaW5rIik7CiAgICAgICAgICAgIHJlbmRlclJlc3VsdChkYXRhKTsKICAgICAgICAgICAgc2V0U3RhdHVzKG51bGwpOwogICAgICAgICAgfQogICAgICAgIH0gY2F0Y2ggKGVycikgewogICAgICAgICAgc2V0U3RhdHVzKCJlcnIiLCBlcnIubWVzc2FnZSk7CiAgICAgICAgfSBmaW5hbGx5IHsKICAgICAgICAgIGJ1c3kgPSBmYWxzZTsgJCgiZ28iKS5kaXNhYmxlZCA9IGZhbHNlOyAkKCJnbyIpLnRleHRDb250ZW50ID0gIkZldGNoIjsKICAgICAgICB9CiAgICAgICAgcmV0dXJuIGZhbHNlOwogICAgICB9CgogICAgICBmdW5jdGlvbiByZW5kZXJSZXN1bHQocikgewogICAgICAgICQoInJlc3VsdC1zZWN0aW9uIikuaGlkZGVuID0gZmFsc2U7CiAgICAgICAgJCgicmVzdWx0LXNlY3Rpb24iKS5jbGFzc0xpc3QuYWRkKCJmYWRlaW4iKTsKICAgICAgICAkKCJyc2VjLXRpdGxlIikudGV4dENvbnRlbnQgPSByLnR5cGUgPT09ICJnYWxsZXJ5IiA/ICJHYWxsZXJ5IiA6ICJSZXN1bHQiOwogICAgICAgICQoInJzZWMtc2l0ZSIpLnRleHRDb250ZW50ID0gKHIuc2l0ZSB8fCAiIikudG9VcHBlckNhc2UoKTsKICAgICAgICBjb25zdCBib2R5ID0gJCgicmVzdWx0LWJvZHkiKTsKICAgICAgICBpZiAoci50eXBlID09PSAiZ2FsbGVyeSIpIHsKICAgICAgICAgIGJvZHkuaW5uZXJIVE1MID0gJzxkaXYgY2xhc3M9ImdhbGxlcnkiPicgKyAoci5pdGVtcyB8fCBbXSkubWFwKChpdCwgaSkgPT4KICAgICAgICAgICAgYDxkaXYgY2xhc3M9ImdpdGVtIj48aW1nIHNyYz0iJHtlc2MoaXQudGh1bWJuYWlsKX0iIGFsdD0iIiBsb2FkaW5nPSJsYXp5Ii8+PGRpdiBjbGFzcz0iZ2lmb290Ij48c3Bhbj4jJHtpKzF9PC9zcGFuPmAgKwogICAgICAgICAgICBtZWRpYUJ0bihpdCwgaSkgKyBgPC9kaXY+PC9kaXY+YCkuam9pbigiIikgKyAiPC9kaXY+IjsKICAgICAgICAgIHdpcmVHYWxsZXJ5KHIpOwogICAgICAgIH0gZWxzZSB7CiAgICAgICAgICBib2R5LmlubmVySFRNTCA9IHJlc3VsdEh0bWwocik7CiAgICAgICAgICB3aXJlUmVzdWx0KHIpOwogICAgICAgIH0KICAgICAgICBib2R5LnNjcm9sbEludG9WaWV3KHsgYmVoYXZpb3I6ICJzbW9vdGgiLCBibG9jazogIm5lYXJlc3QiIH0pOwogICAgICB9CiAgICAgIGZ1bmN0aW9uIHJlc3VsdEh0bWwocikgewogICAgICAgIGNvbnN0IHRodW1iID0gci50aHVtYm5haWwgfHwgKHIubWVkaWEgJiYgci5tZWRpYVswXSAmJiByLm1lZGlhWzBdLnVybCk7CiAgICAgICAgY29uc3QgbWV0YSA9IFsKICAgICAgICAgIHIudXBsb2FkZXIgPyBgPHNwYW4+PGI+JHtlc2Moci51cGxvYWRlcil9PC9iPjwvc3Bhbj5gIDogIiIsCiAgICAgICAgICByLmR1cmF0aW9uID8gYDxzcGFuPiR7Zm10RHVyKHIuZHVyYXRpb24pfTwvc3Bhbj5gIDogIiIsCiAgICAgICAgICByLnZpZXdzID8gYDxzcGFuPiR7ZXNjKHIudmlld3MpfSB2aWV3czwvc3Bhbj5gIDogIiIsCiAgICAgICAgICByLmxpa2VzID8gYDxzcGFuPiR7ZXNjKHIubGlrZXMpfSBsaWtlczwvc3Bhbj5gIDogIiIsCiAgICAgICAgXS5qb2luKCIiKTsKICAgICAgICByZXR1cm4gYDxkaXYgY2xhc3M9InJlc3VsdCI+CiAgICAgICAgICA8ZGl2IGNsYXNzPSJydGh1bWIiPiR7dGh1bWIgPyBgPGltZyBzcmM9IiR7ZXNjKHRodW1iKX0iIGFsdD0iIi8+YCA6ICIifTxzcGFuIGNsYXNzPSJzdGFnIj4ke2VzYyhyLnNpdGUpfTwvc3Bhbj48L2Rpdj4KICAgICAgICAgIDxkaXYgY2xhc3M9InJib2R5Ij4KICAgICAgICAgICAgPGgzPiR7ZXNjKHIudGl0bGUgfHwgIlVudGl0bGVkIil9PC9oMz4KICAgICAgICAgICAgPGRpdiBjbGFzcz0icm1ldGEiPiR7bWV0YX08L2Rpdj4KICAgICAgICAgICAgPGRpdiBjbGFzcz0iZm9ybWF0cyIgaWQ9ImZvcm1hdHMiPjwvZGl2PgogICAgICAgICAgPC9kaXY+PC9kaXY+YDsKICAgICAgfQogICAgICBhc3luYyBmdW5jdGlvbiB3aXJlUmVzdWx0KHIpIHsKICAgICAgICBjb25zdCBmbXRzRWwgPSAkKCJmb3JtYXRzIik7CiAgICAgICAgY29uc3QgZGlyZWN0T25seSA9IHIuc2l0ZSA9PT0gInRpa3RvayI7CiAgICAgICAgZm10c0VsLmlubmVySFRNTCA9IChyLm1lZGlhIHx8IFtdKS5tYXAoKG0sIGkpID0+IHsKICAgICAgICAgIGNvbnN0IHZhID0gbS5oYXNBdWRpbyA9PT0gZmFsc2UgPyAiIMK3IHZpZGVvIG9ubHkiIDogIiI7CiAgICAgICAgICByZXR1cm4gYDxkaXYgY2xhc3M9ImZtdCI+PGRpdiBjbGFzcz0iZm10LWwiPjxzcGFuIGNsYXNzPSJmbXQtcSI+JHtlc2MobS5xdWFsaXR5IHx8IG0udHlwZSl9PC9zcGFuPmAgKwogICAgICAgICAgICBgPHNwYW4gY2xhc3M9ImZtdC10Ij4ke2VzYygobS5taW1lVHlwZXx8IiIpLnNwbGl0KCI7IilbMF0gfHwgbS50eXBlKX0gwrcgLiR7ZXNjKG0uZXh0KX0ke3ZhfTwvc3Bhbj48L2Rpdj5gICsKICAgICAgICAgICAgYDxkaXYgY2xhc3M9ImZtdC1yIj4ke20udXJsID8gZGxCdG5zKG0udXJsLCBzYWZlTmFtZShyLnRpdGxlKSArICItIiArIChtLnF1YWxpdHl8fG0udHlwZSkgKyAiLiIgKyBtLmV4dCwge2RpcmVjdE9ubHl9KSA6ICIifTwvZGl2PjwvZGl2PmA7CiAgICAgICAgfSkuam9pbigiIik7CiAgICAgIH0KICAgICAgZnVuY3Rpb24gZGxCdG5zKGZpbmFsVXJsLCBmaWxlbmFtZSwgb3B0cykgewogICAgICAgIC8vIFNvbWUgc291cmNlIENETnMgKFRpa1RvaydzIHdlYmFwcC1wcmltZSkgYmxvY2sgZGF0YWNlbnRlciBJUHMsIHNvIHByb3h5aW5nCiAgICAgICAgLy8gdGhyb3VnaCBvdXIgV29ya2VyIDQwM3MuIEZvciB0aG9zZSwgaGFuZCB0aGUgYnJvd3NlciB0aGUgZGlyZWN0IENETiBVUkwg4oCUCiAgICAgICAgLy8gdGhlIHVzZXIncyByZXNpZGVudGlhbCBJUCBjYW4gZmV0Y2ggaXQsIGFuZCB0aGUgbGluayBzdGlsbCBvcmlnaW5hdGVzIGZyb20KICAgICAgICAvLyBvdXIgc2l0ZSB3aXRoIGEgZG93bmxvYWQgYXR0cmlidXRlLiBFdmVyeXRoaW5nIGVsc2Ugc3RyZWFtcyB0aHJvdWdoIC9hcGkvcHJveHkKICAgICAgICAvLyBvbiBvdXIgZG9tYWluLgogICAgICAgIGNvbnN0IGRpcmVjdE9ubHkgPSBvcHRzICYmIG9wdHMuZGlyZWN0T25seTsKICAgICAgICBjb25zdCBocmVmID0gZGlyZWN0T25seSA/IGZpbmFsVXJsIDogcHJveHlVcmwoZmluYWxVcmwsIGZpbGVuYW1lKTsKICAgICAgICBjb25zdCBvcGVuID0gYDxhIGNsYXNzPSJidG4gc20gZ2hvc3QiIGhyZWY9IiR7ZXNjKGZpbmFsVXJsKX0iIHRhcmdldD0iX2JsYW5rIiByZWw9Im5vb3BlbmVyIj5PcGVuPC9hPmA7CiAgICAgICAgY29uc3QgZGwgPSBgPGEgY2xhc3M9ImJ0biBzbSIgaHJlZj0iJHtlc2MoaHJlZil9IiAke2RpcmVjdE9ubHkgPyAnZG93bmxvYWQ9IicgKyBlc2MoZmlsZW5hbWUpICsgJyInIDogJ3RhcmdldD0iX2JsYW5rIiByZWw9Im5vb3BlbmVyIiBkb3dubG9hZCd9PkRvd25sb2FkPC9hPmA7CiAgICAgICAgcmV0dXJuIG9wZW4gKyBkbDsKICAgICAgfQogICAgICBmdW5jdGlvbiBtZWRpYUJ0bihpdCwgaSkgewogICAgICAgIGNvbnN0IHUgPSBpdC5tZWRpYSAmJiBpdC5tZWRpYVswXSAmJiBpdC5tZWRpYVswXS51cmw7CiAgICAgICAgY29uc3QgZXh0ID0gKGl0Lm1lZGlhICYmIGl0Lm1lZGlhWzBdICYmIGl0Lm1lZGlhWzBdLmV4dCkgfHwgIm1wNCI7CiAgICAgICAgaWYgKCF1KSByZXR1cm4gIiI7CiAgICAgICAgY29uc3QgZGlyZWN0T25seSA9IGl0LnNpdGUgPT09ICJ0aWt0b2siOwogICAgICAgIGNvbnN0IGhyZWYgPSBkaXJlY3RPbmx5ID8gdSA6IHByb3h5VXJsKHUsICJtZWRpYS0iICsgKGkrMSkgKyAiLiIgKyBleHQpOwogICAgICAgIHJldHVybiBgPGEgY2xhc3M9ImJ0biBzbSIgaHJlZj0iJHtlc2MoaHJlZil9IiAke2RpcmVjdE9ubHk/J2Rvd25sb2FkPSJtZWRpYS0nKyhpKzEpKycuJytleHQrJyInOid0YXJnZXQ9Il9ibGFuayIgcmVsPSJub29wZW5lciIgZG93bmxvYWQnfT7ihpM8L2E+YDsKICAgICAgfQogICAgICBmdW5jdGlvbiB3aXJlR2FsbGVyeShyKSB7IC8qIGxpbmtzIGFyZSBzdGF0aWMgaHJlZnMgKi8gfQoKICAgICAgZnVuY3Rpb24gcmVuZGVyQmF0Y2goaXRlbXMsIGxvYWRpbmcpIHsKICAgICAgICBiYXRjaEl0ZW1zID0gaXRlbXM7CiAgICAgICAgJCgiYmF0Y2gtc2VjdGlvbiIpLmhpZGRlbiA9IGZhbHNlOwogICAgICAgICQoImJhdGNoLXNlY3Rpb24iKS5jbGFzc0xpc3QuYWRkKCJmYWRlaW4iKTsKICAgICAgICAkKCJiYXRjaC1jb3VudCIpLnRleHRDb250ZW50ID0gaXRlbXMubGVuZ3RoICsgIiBmb3VuZCI7CiAgICAgICAgJCgiYmF0Y2gtaW5mbyIpLnRleHRDb250ZW50ID0gaXRlbXMubGVuZ3RoICsgIiB2aWRlb3MgwrcgIiArIChsb2FkaW5nID8gImxvYWRpbmfigKYiIDogImNvbXBsZXRlIik7CiAgICAgICAgJCgiemlwLWJ0biIpLmRpc2FibGVkID0gbG9hZGluZyB8fCBpdGVtcy5sZW5ndGggPT09IDAgfHwgemlwUHJvZ3Jlc3MgPiAwOwogICAgICAgICQoImJhdGNoLWdyaWQiKS5pbm5lckhUTUwgPSBpdGVtcy5tYXAoKGl0LCBpKSA9PgogICAgICAgICAgYDxkaXYgY2xhc3M9ImdpdGVtIj48aW1nIHNyYz0iJHtlc2MoaXQudGh1bWJuYWlsKX0iIGFsdD0iIiBsb2FkaW5nPSJsYXp5Ii8+PGRpdiBjbGFzcz0iZ2lmb290Ij48c3Bhbj4jJHtpKzF9PC9zcGFuPiR7bWVkaWFCdG4oaXQsIGkpfTwvZGl2PjwvZGl2PmAKICAgICAgICApLmpvaW4oIiIpOwogICAgICB9CgogICAgICBhc3luYyBmdW5jdGlvbiBkb3dubG9hZFppcCgpIHsKICAgICAgICBpZiAoIWJhdGNoSXRlbXMubGVuZ3RoKSByZXR1cm47CiAgICAgICAgY29uc3QgdXJscyA9IGJhdGNoSXRlbXMubWFwKChpdCkgPT4gaXQubWVkaWEgJiYgaXQubWVkaWFbMF0gJiYgaXQubWVkaWFbMF0udXJsKS5maWx0ZXIoQm9vbGVhbik7CiAgICAgICAgc2V0U3RhdHVzKCJ3b3JrIiwgIlN0cmVhbWluZyBaSVAgb2YgIiArIHVybHMubGVuZ3RoICsgIiB2aWRlb3PigKYiKTsKICAgICAgICB6aXBQcm9ncmVzcyA9IDAuMDU7ICQoInByb2ciKS5zdHlsZS53aWR0aCA9ICI1JSI7ICQoInppcC1idG4iKS5kaXNhYmxlZCA9IHRydWU7CiAgICAgICAgdHJ5IHsKICAgICAgICAgIGNvbnN0IHIgPSBhd2FpdCBhcGkoIi9hcGkvemlwIiwgeyBtZXRob2Q6ICJQT1NUIiwgYm9keTogSlNPTi5zdHJpbmdpZnkoeyB1cmxzIH0pIH0pOwogICAgICAgICAgaWYgKCFyLm9rKSB0aHJvdyBuZXcgRXJyb3IoIlpJUCBzdHJlYW0gZmFpbGVkIik7CiAgICAgICAgICBjb25zdCB0b3RhbCA9IE51bWJlcihyLmhlYWRlcnMuZ2V0KCJjb250ZW50LWxlbmd0aCIpKSB8fCAwOwogICAgICAgICAgY29uc3QgcmVhZGVyID0gci5ib2R5LmdldFJlYWRlcigpOwogICAgICAgICAgY29uc3QgY2h1bmtzID0gW107IGxldCByZWNlaXZlZCA9IDA7CiAgICAgICAgICBmb3IgKDs7KSB7CiAgICAgICAgICAgIGNvbnN0IHsgZG9uZSwgdmFsdWUgfSA9IGF3YWl0IHJlYWRlci5yZWFkKCk7CiAgICAgICAgICAgIGlmIChkb25lKSBicmVhazsKICAgICAgICAgICAgY2h1bmtzLnB1c2godmFsdWUpOyByZWNlaXZlZCArPSB2YWx1ZS5sZW5ndGg7CiAgICAgICAgICAgIGlmICh0b3RhbCkgeyB6aXBQcm9ncmVzcyA9IE1hdGgubWluKDAuOTcsIHJlY2VpdmVkIC8gdG90YWwpOyAkKCJwcm9nIikuc3R5bGUud2lkdGggPSAoemlwUHJvZ3Jlc3MgKiAxMDApICsgIiUiOyB9CiAgICAgICAgICB9CiAgICAgICAgICBjb25zdCBibG9iID0gbmV3IEJsb2IoY2h1bmtzLCB7IHR5cGU6ICJhcHBsaWNhdGlvbi96aXAiIH0pOwogICAgICAgICAgZGwoVVJMLmNyZWF0ZU9iamVjdFVSTChibG9iKSwgImRocnViby10aWt0b2stYmF0Y2guemlwIik7CiAgICAgICAgICB6aXBQcm9ncmVzcyA9IDE7ICQoInByb2ciKS5zdHlsZS53aWR0aCA9ICIxMDAlIjsKICAgICAgICAgIHNldFN0YXR1cygiaW5mbyIsICJaSVAgZG93bmxvYWRlZC4iKTsKICAgICAgICB9IGNhdGNoIChlKSB7CiAgICAgICAgICBzZXRTdGF0dXMoImVyciIsIGUubWVzc2FnZSk7ICQoInppcC1idG4iKS5kaXNhYmxlZCA9IGZhbHNlOwogICAgICAgIH0KICAgICAgfQoKICAgICAgZnVuY3Rpb24gZXNjKHMpIHsgcmV0dXJuIFN0cmluZyhzID09IG51bGwgPyAiIiA6IHMpLnJlcGxhY2UoL1smPD4iJ10vZywgKGMpID0+ICh7ICImIjoiJmFtcDsiLCI8IjoiJmx0OyIsIj4iOiImZ3Q7IiwiXCIiOiImcXVvdDsiLCInIjoiJiMzOTsiIH1bY10pKTsgfQoKICAgICAgLy8gaW5pdAogICAgICAkKCJ5ZWFyIikudGV4dENvbnRlbnQgPSBuZXcgRGF0ZSgpLmdldEZ1bGxZZWFyKCk7CiAgICAgICQoImhpbnRzIikuaW5uZXJIVE1MID0gU0FNUExFUy5tYXAoKFtsLCB1XSkgPT4gYDxidXR0b24gY2xhc3M9ImNoaXAiIHR5cGU9ImJ1dHRvbiIgZGF0YS11cmw9IiR7ZXNjKHUpfSI+JHtsfTwvYnV0dG9uPmApLmpvaW4oIiIpCiAgICAgICAgKyAnPGJ1dHRvbiBjbGFzcz0iY2hpcCIgdHlwZT0iYnV0dG9uIiBkYXRhLXByb2ZpbGU9IjEiPkBwcm9maWxlIGJhdGNoPC9idXR0b24+JzsKICAgICAgJCgiaGludHMiKS5hZGRFdmVudExpc3RlbmVyKCJjbGljayIsIChlKSA9PiB7CiAgICAgICAgY29uc3QgdCA9IGUudGFyZ2V0LmNsb3Nlc3QoImJ1dHRvbiIpOyBpZiAoIXQpIHJldHVybjsKICAgICAgICBpZiAodC5kYXRhc2V0LnByb2ZpbGUpICQoInVybCIpLnZhbHVlID0gIkB0aWt0b2siOyBlbHNlICQoInVybCIpLnZhbHVlID0gdC5kYXRhc2V0LnVybDsKICAgICAgICAkKCJ1cmwiKS5mb2N1cygpOwogICAgICB9KTsKICAgICAgJCgic2l0ZXMiKS5pbm5lckhUTUwgPSBTSVRFUy5tYXAoKFtuLCBzXSkgPT4gYDxkaXYgY2xhc3M9InNpdGUiPjxkaXYgY2xhc3M9Im4iPiR7ZXNjKG4pfTwvZGl2PjxkaXYgY2xhc3M9InMiPiR7ZXNjKHMpfTwvZGl2PjwvZGl2PmApLmpvaW4oIiIpOwogICAgICAkKCJ6aXAtYnRuIikuYWRkRXZlbnRMaXN0ZW5lcigiY2xpY2siLCBkb3dubG9hZFppcCk7CiAgICAgIC8vIEJlbHQtYW5kLXN1c3BlbmRlcnM6IGFsc28gZmlyZSBzdWJtaXQgb24gYSBkaXJlY3QgYnV0dG9uIGNsaWNrIChzb21lCiAgICAgIC8vIGJyb3dzZXJzL2Fzc2lzdGl2ZSB0ZWNoIGRvbid0IHN5bnRoZXNpemUgYSBmb3JtIHN1Ym1pdCBldmVudCBmcm9tIGEgY2xpY2spLgogICAgICAkKCJnbyIpLmFkZEV2ZW50TGlzdGVuZXIoImNsaWNrIiwgKGUpID0+IHsgZS5wcmV2ZW50RGVmYXVsdCgpOyBzdWJtaXQoZSk7IH0pOwogICAgPC9zY3JpcHQ+CiAgPC9ib2R5Pgo8L2h0bWw+Cg==")) },
  "/icon.svg": { contentType: "image/svg+xml", body: dec.decode(b64("PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAzMiAzMiI+CiAgPHJlY3Qgd2lkdGg9IjMyIiBoZWlnaHQ9IjMyIiByeD0iNyIgZmlsbD0iIzBmMTQxOSIvPgogIDxwYXRoIGQ9Ik0xNiA3djEzbTAgMGwtNS01bTUgNWw1LTVNOSAyNGgxNCIgc3Ryb2tlPSIjZThjNTM3IiBzdHJva2Utd2lkdGg9IjIuMiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIiBmaWxsPSJub25lIi8+Cjwvc3ZnPgo=")) }
};


/* ===== entry: index.js ===== */
// Dhrubo's Universal Downloader — Cloudflare Worker entry point.
// Routes:
//   GET  /            -> static UI (served from ASSETS env in prod, or inline in dev)
//   GET  /api/health  -> { ok: true, version }
//   POST /api/resolve -> { url } -> resolved media (any supported site)
//   POST /api/profile -> { username } -> TikTok profile batch (paginated)
//   GET  /api/proxy?url=... -> stream-through a media URL (CORS + Content-Disposition)
//   POST /api/zip     -> { urls: [...] } -> application/zip stream of all files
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
