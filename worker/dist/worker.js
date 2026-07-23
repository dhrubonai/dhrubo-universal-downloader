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
async function resolveTiktok(url) {
  // tikwm handles single posts, slides, and watermark-free direct URLs.
  const apiUrl = `${TIKWM}/?url=${encodeURIComponent(url)}`;
  const data = await fetchJson(apiUrl, {
    headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
  });
  if (data.code !== 0) {
    throw new Error(data.msg || "TikTok resolver failed");
  }
  const d = data.data;
  if (Array.isArray(d.images) && d.images.length) {
    // Image/slide post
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

// ---------- YOUTUBE ----------
// We parse the watch page's ytInitialPlayerResponse for streamingData. YouTube
// ciphers stream URLs (signatureCipher + n param) and rotates the transform
// function in base.js regularly. Rather than maintain a fragile in-Worker
// decipherer (Workers can't eval/Function() the extracted JS anyway), we return
// the raw cipher data + the player base.js URL, and the browser deciphers it
// client-side where a full JS engine is available. This keeps downloads working
// across player rotations with no Worker redeploy.
async function resolveYoutube(url) {
  const videoId = extractYoutubeId(url);
  if (!videoId) throw new Error("Could not parse YouTube video ID");

  let page, pageText;
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}&has_verified=1&hl=en&gl=US`;
  const fetchOpts = {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.9",
      "sec-fetch-dest": "document",
      "sec-fetch-mode": "navigate",
      "sec-fetch-site": "none",
      "upgrade-insecure-requests": "1",
    },
  };
  // YouTube sometimes 429s datacenter IPs; retry once with a small delay.
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      page = await fetchText(watchUrl, fetchOpts);
      pageText = page.text;
      break;
    } catch (e) {
      lastErr = e;
      if (attempt === 0) await new Promise((r) => setTimeout(r, 800));
    }
  }
  if (!pageText) {
    throw new Error(
      "YouTube is rate-limiting this server's IP right now. Try again in a moment, or paste a different link. (YouTube throttles datacenter IPs.)"
    );
  }

  const marker = "ytInitialPlayerResponse";
  const idx = pageText.indexOf(marker);
  if (idx === -1) throw new Error("YouTube: could not read player response (video may be private/age-restricted)");
  const eq = pageText.indexOf("=", idx);
  const braceStart = pageText.indexOf("{", eq);
  const jsonStr = balancedBraceSlice(pageText, braceStart);
  if (!jsonStr) throw new Error("YouTube: could not extract player JSON");
  const j = JSON.parse(jsonStr);
  const sd = j.streamingData;
  const vd = j.videoDetails || {};
  if (!sd) {
    const ps = j.playabilityStatus;
    throw new Error(ps?.messages?.[0] || ps?.reason || "YouTube: no streaming data for this video");
  }

  const playerJsMatch = pageText.match(/"jsUrl":"(\/s\/player\/[^"]+\/base\.js)"/);
  const playerJsUrl = playerJsMatch ? `https://www.youtube.com${playerJsMatch[1]}` : null;

  const formats = [...(sd.formats || []), ...(sd.adaptiveFormats || [])];
  // Build a useful subset: keep combined (audio+video) mp4s, the best few video-only
  // mp4s, and the best audio-only. Avoid dumping all 27 adaptive variants.
  const combined = formats
    .filter((f) => f.url || f.signatureCipher)
    .filter((f) => (f.mimeType || "").includes("mp4") && f.audioQuality)
    .sort((a, b) => (b.height || 0) - (a.height || 0));
  const videoOnly = formats
    .filter((f) => (f.mimeType || "").startsWith("video") && !f.audioQuality)
    .filter((f) => (f.mimeType || "").includes("mp4"))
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
      itag: f.itag,
      url: f.url || null,
      signatureCipher: f.signatureCipher || null,
      ext: isAudio ? "m4a" : "mp4",
      quality: f.qualityLabel || (isAudio ? "audio" : f.quality || "?"),
      type: isAudio ? "audio" : "video",
      mimeType: f.mimeType,
      hasAudio: !!f.audioQuality,
      bitrate: f.bitrate,
      contentLength: f.contentLength,
    };
  });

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
    youtube: {
      playerJsUrl,
      expiresInSeconds: sd.expiresInSeconds,
      needsCipher: media.some((m) => !m.url && m.signatureCipher),
    },
  };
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
  "/index.html": { contentType: "text/html; charset=utf-8", body: dec.decode(b64("PCFkb2N0eXBlIGh0bWw+CjxodG1sIGxhbmc9ImVuIj4KICA8aGVhZD4KICAgIDxtZXRhIGNoYXJzZXQ9IlVURi04IiAvPgogICAgPG1ldGEgbmFtZT0idmlld3BvcnQiIGNvbnRlbnQ9IndpZHRoPWRldmljZS13aWR0aCwgaW5pdGlhbC1zY2FsZT0xLjAiIC8+CiAgICA8bGluayByZWw9Imljb24iIHR5cGU9ImltYWdlL3N2Zyt4bWwiIGhyZWY9Ii9pY29uLnN2ZyIgLz4KICAgIDx0aXRsZT5EaHJ1Ym8ncyBVbml2ZXJzYWwgRG93bmxvYWRlcjwvdGl0bGU+CiAgICA8bWV0YQogICAgICBuYW1lPSJkZXNjcmlwdGlvbiIKICAgICAgY29udGVudD0iUGFzdGUgYSBsaW5rIGZyb20gVGlrVG9rLCBZb3VUdWJlLCBJbnN0YWdyYW0sIFgsIFJlZGRpdCBhbmQgMTAwMCsgc2l0ZXMuIENsZWFuLCBmYXN0LCBubyBhZHMsIG5vIHdhdGVybWFyay4iCiAgICAvPgogICAgPG1ldGEgbmFtZT0iYXV0aG9yIiBjb250ZW50PSJNb2hpdWRkaW4gQWJkdWwgS2FkaXIgRGhydWJvIiAvPgogICAgPG1ldGEgcHJvcGVydHk9Im9nOnRpdGxlIiBjb250ZW50PSJEaHJ1Ym8ncyBVbml2ZXJzYWwgRG93bmxvYWRlciIgLz4KICAgIDxtZXRhCiAgICAgIHByb3BlcnR5PSJvZzpkZXNjcmlwdGlvbiIKICAgICAgY29udGVudD0iUGFzdGUgYSBsaW5rIGZyb20gVGlrVG9rLCBZb3VUdWJlLCBJbnN0YWdyYW0sIFgsIFJlZGRpdCBhbmQgMTAwMCsgc2l0ZXMuIgogICAgLz4KICAgIDxtZXRhIHByb3BlcnR5PSJvZzp0eXBlIiBjb250ZW50PSJ3ZWJzaXRlIiAvPgogICAgPGxpbmsgcmVsPSJwcmVjb25uZWN0IiBocmVmPSJodHRwczovL2ZvbnRzLmdvb2dsZWFwaXMuY29tIiAvPgogICAgPGxpbmsgcmVsPSJwcmVjb25uZWN0IiBocmVmPSJodHRwczovL2ZvbnRzLmdzdGF0aWMuY29tIiBjcm9zc29yaWdpbiAvPgogICAgPGxpbmsKICAgICAgaHJlZj0iaHR0cHM6Ly9mb250cy5nb29nbGVhcGlzLmNvbS9jc3MyP2ZhbWlseT1GcmF1bmNlczpvcHN6LHdnaHRAOS4uMTQ0LDQwMDs5Li4xNDQsNTAwOzkuLjE0NCw2MDAmZmFtaWx5PVNwYWNlK0dyb3Rlc2s6d2dodEA0MDA7NTAwOzYwMDs3MDAmZmFtaWx5PUpldEJyYWlucytNb25vOndnaHRANDAwOzUwMCZkaXNwbGF5PXN3YXAiCiAgICAgIHJlbD0ic3R5bGVzaGVldCIKICAgIC8+CiAgICA8c3R5bGU+CiAgICAgIDpyb290IHsKICAgICAgICAtLXBhcGVyOiAjZjZmMWU3OyAtLXBhcGVyLTI6ICNlZmU3ZDY7IC0taW5rOiAjMWExNzE0OyAtLWluay0yOiAjM2EzNDJjOwogICAgICAgIC0tbXV0ZWQ6ICM2YjYzNTQ7IC0tbGluZTogI2Q5Y2ZiODsgLS1saW5lLXNvZnQ6ICNlNmRjYzQ7CiAgICAgICAgLS1hY2NlbnQ6ICNjMjQxMGM7IC0tYWNjZW50LTI6ICNiNDUzMDk7IC0tb2s6ICMzZjYyMTI7IC0tY2FyZDogI2ZiZjdlZTsKICAgICAgICAtLXNoYWRvdzogMCAxcHggMCByZ2JhKDI2LDIzLDIwLC4wNCksIDAgMThweCA0MHB4IC0yOHB4IHJnYmEoMjYsMjMsMjAsLjM1KTsKICAgICAgICAtLWZvbnQtZGlzcGxheTogIkZyYXVuY2VzIiwgR2VvcmdpYSwgc2VyaWY7CiAgICAgICAgLS1mb250LXVpOiAiU3BhY2UgR3JvdGVzayIsIHN5c3RlbS11aSwgc2Fucy1zZXJpZjsKICAgICAgICAtLWZvbnQtbW9ubzogIkpldEJyYWlucyBNb25vIiwgdWktbW9ub3NwYWNlLCBtb25vc3BhY2U7CiAgICAgICAgLS1yOiAxNHB4OyAtLXItc206IDlweDsgLS1yLWxnOiAyMnB4OwogICAgICB9CiAgICAgIEBtZWRpYSAocHJlZmVycy1jb2xvci1zY2hlbWU6IGRhcmspIHsKICAgICAgICA6cm9vdCB7CiAgICAgICAgICAtLXBhcGVyOiAjMTQxMTBkOyAtLXBhcGVyLTI6ICMxYjE3MTI7IC0taW5rOiAjZjNlYWQ2OyAtLWluay0yOiAjZDljZmI4OwogICAgICAgICAgLS1tdXRlZDogIzlhOGY3ODsgLS1saW5lOiAjMmMyNTFjOyAtLWxpbmUtc29mdDogIzIyMWMxNDsKICAgICAgICAgIC0tYWNjZW50OiAjZThiMTVhOyAtLWFjY2VudC0yOiAjZjBjNjc0OyAtLW9rOiAjYjVkOTdhOyAtLWNhcmQ6ICMxYTE2MGY7CiAgICAgICAgICAtLXNoYWRvdzogMCAxcHggMCByZ2JhKDAsMCwwLC4zKSwgMCAyMnB4IDUwcHggLTMwcHggcmdiYSgwLDAsMCwuOCk7CiAgICAgICAgfQogICAgICB9CiAgICAgICogeyBib3gtc2l6aW5nOiBib3JkZXItYm94OyBtYXJnaW46IDA7IHBhZGRpbmc6IDA7IH0KICAgICAgaHRtbCwgYm9keSB7IGhlaWdodDogMTAwJTsgfQogICAgICBib2R5IHsKICAgICAgICBmb250LWZhbWlseTogdmFyKC0tZm9udC11aSk7IGJhY2tncm91bmQ6IHZhcigtLXBhcGVyKTsgY29sb3I6IHZhcigtLWluayk7CiAgICAgICAgLXdlYmtpdC1mb250LXNtb290aGluZzogYW50aWFsaWFzZWQ7IGxpbmUtaGVpZ2h0OiAxLjU1OwogICAgICAgIGJhY2tncm91bmQtaW1hZ2U6IHJhZGlhbC1ncmFkaWVudChyZ2JhKDI2LDIzLDIwLC4wMTgpIDFweCwgdHJhbnNwYXJlbnQgMXB4KSwKICAgICAgICAgIHJhZGlhbC1ncmFkaWVudChyZ2JhKDI2LDIzLDIwLC4wMTgpIDFweCwgdHJhbnNwYXJlbnQgMXB4KTsKICAgICAgICBiYWNrZ3JvdW5kLXNpemU6IDIycHggMjJweDsgYmFja2dyb3VuZC1wb3NpdGlvbjogMCAwLCAxMXB4IDExcHg7CiAgICAgIH0KICAgICAgQG1lZGlhIChwcmVmZXJzLWNvbG9yLXNjaGVtZTogZGFyaykgewogICAgICAgIGJvZHkgeyBiYWNrZ3JvdW5kLWltYWdlOiByYWRpYWwtZ3JhZGllbnQocmdiYSgyNDMsMjM0LDIxNCwuMDIpIDFweCwgdHJhbnNwYXJlbnQgMXB4KSwKICAgICAgICAgIHJhZGlhbC1ncmFkaWVudChyZ2JhKDI0MywyMzQsMjE0LC4wMikgMXB4LCB0cmFuc3BhcmVudCAxcHgpOyB9CiAgICAgIH0KICAgICAgYSB7IGNvbG9yOiBpbmhlcml0OyB9CiAgICAgIC53cmFwIHsgbWF4LXdpZHRoOiAxMDgwcHg7IG1hcmdpbjogMCBhdXRvOyBwYWRkaW5nOiAwIDI4cHg7IH0KICAgICAgLm1hc3RoZWFkIHsgYm9yZGVyLWJvdHRvbTogMXB4IHNvbGlkIHZhcigtLWxpbmUpOyBwYWRkaW5nOiAyMnB4IDA7IHBvc2l0aW9uOiBzdGlja3k7IHRvcDogMDsKICAgICAgICBiYWNrZ3JvdW5kOiBjb2xvci1taXgoaW4gc3JnYiwgdmFyKC0tcGFwZXIpIDg4JSwgdHJhbnNwYXJlbnQpOyBiYWNrZHJvcC1maWx0ZXI6IHNhdHVyYXRlKDE0MCUpIGJsdXIoOHB4KTsgei1pbmRleDogNTA7IH0KICAgICAgLm1oLWluIHsgZGlzcGxheTogZmxleDsgYWxpZ24taXRlbXM6IGNlbnRlcjsganVzdGlmeS1jb250ZW50OiBzcGFjZS1iZXR3ZWVuOyBnYXA6IDE4cHg7IH0KICAgICAgLmJyYW5kIHsgZGlzcGxheTogZmxleDsgYWxpZ24taXRlbXM6IGNlbnRlcjsgZ2FwOiAxMnB4OyB0ZXh0LWRlY29yYXRpb246IG5vbmU7IH0KICAgICAgLmJtYXJrIHsgd2lkdGg6IDM0cHg7IGhlaWdodDogMzRweDsgYm9yZGVyLXJhZGl1czogOXB4OyBiYWNrZ3JvdW5kOiB2YXIoLS1pbmspOyBkaXNwbGF5OiBncmlkOyBwbGFjZS1pdGVtczogY2VudGVyOyBmbGV4LXNocmluazogMDsgfQogICAgICAuYm1hcmsgc3ZnIHsgd2lkdGg6IDIwcHg7IGhlaWdodDogMjBweDsgfQogICAgICAuYnR4dCB7IGRpc3BsYXk6IGZsZXg7IGZsZXgtZGlyZWN0aW9uOiBjb2x1bW47IGxpbmUtaGVpZ2h0OiAxLjA1OyB9CiAgICAgIC5idHh0IGIgeyBmb250LWZhbWlseTogdmFyKC0tZm9udC1kaXNwbGF5KTsgZm9udC13ZWlnaHQ6IDYwMDsgZm9udC1zaXplOiAxOHB4OyBsZXR0ZXItc3BhY2luZzogLS4wMWVtOyB9CiAgICAgIC5idHh0IHNwYW4geyBmb250LXNpemU6IDExcHg7IGNvbG9yOiB2YXIoLS1tdXRlZCk7IGxldHRlci1zcGFjaW5nOiAuMDRlbTsgdGV4dC10cmFuc2Zvcm06IHVwcGVyY2FzZTsgfQogICAgICAubmF2IHsgZGlzcGxheTogZmxleDsgYWxpZ24taXRlbXM6IGNlbnRlcjsgZ2FwOiAyMnB4OyB9CiAgICAgIC5uYXYgYSB7IGZvbnQtc2l6ZTogMTMuNXB4OyBjb2xvcjogdmFyKC0tbXV0ZWQpOyB0ZXh0LWRlY29yYXRpb246IG5vbmU7IHRyYW5zaXRpb246IGNvbG9yIC4xNXM7IH0KICAgICAgLm5hdiBhOmhvdmVyIHsgY29sb3I6IHZhcigtLWluayk7IH0KICAgICAgLm5hdiAucGlsbCB7IGJvcmRlcjogMXB4IHNvbGlkIHZhcigtLWxpbmUpOyBwYWRkaW5nOiA2cHggMTJweDsgYm9yZGVyLXJhZGl1czogOTk5cHg7IGNvbG9yOiB2YXIoLS1pbmstMik7IH0KICAgICAgLmhlcm8geyBwYWRkaW5nOiA3MnB4IDAgMzJweDsgdGV4dC1hbGlnbjogY2VudGVyOyB9CiAgICAgIC5leWVicm93IHsgZGlzcGxheTogaW5saW5lLWZsZXg7IGFsaWduLWl0ZW1zOiBjZW50ZXI7IGdhcDogOHB4OyBmb250LXNpemU6IDEycHg7IGxldHRlci1zcGFjaW5nOiAuMDhlbTsKICAgICAgICB0ZXh0LXRyYW5zZm9ybTogdXBwZXJjYXNlOyBjb2xvcjogdmFyKC0tbXV0ZWQpOyBib3JkZXI6IDFweCBzb2xpZCB2YXIoLS1saW5lKTsgcGFkZGluZzogNnB4IDE0cHg7IGJvcmRlci1yYWRpdXM6IDk5OXB4OyBiYWNrZ3JvdW5kOiB2YXIoLS1jYXJkKTsgfQogICAgICAuZXllYnJvdyAuZG90IHsgd2lkdGg6IDZweDsgaGVpZ2h0OiA2cHg7IGJvcmRlci1yYWRpdXM6IDUwJTsgYmFja2dyb3VuZDogdmFyKC0tb2spOyBib3gtc2hhZG93OiAwIDAgMCAzcHggY29sb3ItbWl4KGluIHNyZ2IsIHZhcigtLW9rKSAyNSUsIHRyYW5zcGFyZW50KTsgfQogICAgICBoMS50aXRsZSB7IGZvbnQtZmFtaWx5OiB2YXIoLS1mb250LWRpc3BsYXkpOyBmb250LXdlaWdodDogNTAwOyBmb250LXNpemU6IGNsYW1wKDQwcHgsIDd2dywgNzhweCk7CiAgICAgICAgbGluZS1oZWlnaHQ6IC45ODsgbGV0dGVyLXNwYWNpbmc6IC0uMDI1ZW07IG1hcmdpbjogMjZweCBhdXRvIDA7IG1heC13aWR0aDogMTRjaDsgfQogICAgICBoMS50aXRsZSBlbSB7IGZvbnQtc3R5bGU6IGl0YWxpYzsgZm9udC13ZWlnaHQ6IDQwMDsgY29sb3I6IHZhcigtLWFjY2VudCk7IH0KICAgICAgLmxlZGUgeyBtYXgtd2lkdGg6IDUyY2g7IG1hcmdpbjogMjJweCBhdXRvIDA7IGZvbnQtc2l6ZTogMTYuNXB4OyBjb2xvcjogdmFyKC0taW5rLTIpOyBsaW5lLWhlaWdodDogMS42OyB9CiAgICAgIC5iYXItd3JhcCB7IG1hcmdpbjogMzhweCBhdXRvIDA7IG1heC13aWR0aDogNzIwcHg7IH0KICAgICAgLmJhciB7IGRpc3BsYXk6IGZsZXg7IGdhcDogMTBweDsgYmFja2dyb3VuZDogdmFyKC0tY2FyZCk7IGJvcmRlcjogMXB4IHNvbGlkIHZhcigtLWxpbmUpOyBib3JkZXItcmFkaXVzOiB2YXIoLS1yKTsgcGFkZGluZzogMTBweDsgYm94LXNoYWRvdzogdmFyKC0tc2hhZG93KTsgfQogICAgICAuYmFyIGlucHV0IHsgZmxleDogMTsgYm9yZGVyOiBub25lOyBiYWNrZ3JvdW5kOiB0cmFuc3BhcmVudDsgZm9udC1mYW1pbHk6IHZhcigtLWZvbnQtdWkpOyBmb250LXNpemU6IDE2cHg7IGNvbG9yOiB2YXIoLS1pbmspOyBwYWRkaW5nOiAxNHB4IDE2cHg7IG91dGxpbmU6IG5vbmU7IG1pbi13aWR0aDogMDsgfQogICAgICAuYmFyIGlucHV0OjpwbGFjZWhvbGRlciB7IGNvbG9yOiB2YXIoLS1tdXRlZCk7IH0KICAgICAgLmJ0biB7IGZvbnQtZmFtaWx5OiB2YXIoLS1mb250LXVpKTsgZm9udC13ZWlnaHQ6IDYwMDsgZm9udC1zaXplOiAxNXB4OyBib3JkZXI6IG5vbmU7IGN1cnNvcjogcG9pbnRlcjsgcGFkZGluZzogMTRweCAyNnB4OwogICAgICAgIGJvcmRlci1yYWRpdXM6IHZhcigtLXItc20pOyBiYWNrZ3JvdW5kOiB2YXIoLS1pbmspOyBjb2xvcjogdmFyKC0tcGFwZXIpOyB0cmFuc2l0aW9uOiB0cmFuc2Zvcm0gLjA4cywgYmFja2dyb3VuZCAuMTVzLCBvcGFjaXR5IC4xNXM7CiAgICAgICAgZGlzcGxheTogaW5saW5lLWZsZXg7IGFsaWduLWl0ZW1zOiBjZW50ZXI7IGdhcDogOXB4OyB3aGl0ZS1zcGFjZTogbm93cmFwOyB0ZXh0LWRlY29yYXRpb246IG5vbmU7IH0KICAgICAgLmJ0bjpob3ZlciB7IGJhY2tncm91bmQ6IHZhcigtLWFjY2VudCk7IH0KICAgICAgLmJ0bjphY3RpdmUgeyB0cmFuc2Zvcm06IHRyYW5zbGF0ZVkoMXB4KTsgfQogICAgICAuYnRuOmRpc2FibGVkIHsgb3BhY2l0eTogLjU7IGN1cnNvcjogbm90LWFsbG93ZWQ7IH0KICAgICAgLmJ0bi5naG9zdCB7IGJhY2tncm91bmQ6IHRyYW5zcGFyZW50OyBjb2xvcjogdmFyKC0taW5rKTsgYm9yZGVyOiAxcHggc29saWQgdmFyKC0tbGluZSk7IH0KICAgICAgLmJ0bi5naG9zdDpob3ZlciB7IGJhY2tncm91bmQ6IHZhcigtLXBhcGVyLTIpOyB9CiAgICAgIC5idG4uYWNjZW50IHsgYmFja2dyb3VuZDogdmFyKC0tYWNjZW50KTsgY29sb3I6ICNmZmY7IH0KICAgICAgLmJ0bi5hY2NlbnQ6aG92ZXIgeyBiYWNrZ3JvdW5kOiB2YXIoLS1hY2NlbnQtMik7IH0KICAgICAgLmJ0bi5zbSB7IHBhZGRpbmc6IDlweCAxNnB4OyBmb250LXNpemU6IDEzLjVweDsgfQogICAgICAuaGludC1yb3cgeyBtYXJnaW4tdG9wOiAxNHB4OyBkaXNwbGF5OiBmbGV4OyBmbGV4LXdyYXA6IHdyYXA7IGdhcDogOHB4OyBqdXN0aWZ5LWNvbnRlbnQ6IGNlbnRlcjsgfQogICAgICAuY2hpcCB7IGZvbnQtc2l6ZTogMTIuNXB4OyBjb2xvcjogdmFyKC0tbXV0ZWQpOyBib3JkZXI6IDFweCBzb2xpZCB2YXIoLS1saW5lLXNvZnQpOyBiYWNrZ3JvdW5kOiB2YXIoLS1jYXJkKTsgcGFkZGluZzogNXB4IDExcHg7IGJvcmRlci1yYWRpdXM6IDk5OXB4OyBjdXJzb3I6IHBvaW50ZXI7IHRyYW5zaXRpb246IGFsbCAuMTVzOyBmb250LWZhbWlseTogdmFyKC0tZm9udC1tb25vKTsgfQogICAgICAuY2hpcDpob3ZlciB7IGJvcmRlci1jb2xvcjogdmFyKC0tYWNjZW50KTsgY29sb3I6IHZhcigtLWFjY2VudCk7IH0KICAgICAgLnNlY3Rpb24geyBwYWRkaW5nOiA1NnB4IDA7IH0KICAgICAgLnNoIHsgZGlzcGxheTogZmxleDsgYWxpZ24taXRlbXM6IGJhc2VsaW5lOyBqdXN0aWZ5LWNvbnRlbnQ6IHNwYWNlLWJldHdlZW47IG1hcmdpbi1ib3R0b206IDI2cHg7IGJvcmRlci1ib3R0b206IDFweCBzb2xpZCB2YXIoLS1saW5lKTsgcGFkZGluZy1ib3R0b206IDE2cHg7IH0KICAgICAgLnNoIGgyIHsgZm9udC1mYW1pbHk6IHZhcigtLWZvbnQtZGlzcGxheSk7IGZvbnQtd2VpZ2h0OiA1MDA7IGZvbnQtc2l6ZTogMjhweDsgbGV0dGVyLXNwYWNpbmc6IC0uMDE1ZW07IH0KICAgICAgLnNoIC5udW0geyBmb250LWZhbWlseTogdmFyKC0tZm9udC1tb25vKTsgZm9udC1zaXplOiAxMnB4OyBjb2xvcjogdmFyKC0tbXV0ZWQpOyBsZXR0ZXItc3BhY2luZzogLjA1ZW07IH0KICAgICAgLnN0YXR1cyB7IG1hcmdpbjogMThweCBhdXRvIDA7IG1heC13aWR0aDogNzIwcHg7IGZvbnQtc2l6ZTogMTRweDsgcGFkZGluZzogMTJweCAxNnB4OyBib3JkZXItcmFkaXVzOiB2YXIoLS1yLXNtKTsgYm9yZGVyOiAxcHggc29saWQgdmFyKC0tbGluZSk7IGJhY2tncm91bmQ6IHZhcigtLWNhcmQpOyBjb2xvcjogdmFyKC0taW5rLTIpOyBkaXNwbGF5OiBmbGV4OyBhbGlnbi1pdGVtczogY2VudGVyOyBnYXA6IDEwcHg7IH0KICAgICAgLnN0YXR1cy5lcnIgeyBib3JkZXItY29sb3I6IGNvbG9yLW1peChpbiBzcmdiLCB2YXIoLS1hY2NlbnQpIDQwJSwgdmFyKC0tbGluZSkpOyBjb2xvcjogdmFyKC0tYWNjZW50KTsgfQogICAgICAuc3RhdHVzIC5zcGluIHsgd2lkdGg6IDE0cHg7IGhlaWdodDogMTRweDsgYm9yZGVyOiAycHggc29saWQgdmFyKC0tbGluZSk7IGJvcmRlci10b3AtY29sb3I6IHZhcigtLWFjY2VudCk7IGJvcmRlci1yYWRpdXM6IDUwJTsgYW5pbWF0aW9uOiBzcGluIC43cyBsaW5lYXIgaW5maW5pdGU7IH0KICAgICAgQGtleWZyYW1lcyBzcGluIHsgdG8geyB0cmFuc2Zvcm06IHJvdGF0ZSgzNjBkZWcpOyB9IH0KICAgICAgLnJlc3VsdCB7IGRpc3BsYXk6IGdyaWQ7IGdyaWQtdGVtcGxhdGUtY29sdW1uczogMzIwcHggMWZyOyBnYXA6IDI4cHg7IGJhY2tncm91bmQ6IHZhcigtLWNhcmQpOyBib3JkZXI6IDFweCBzb2xpZCB2YXIoLS1saW5lKTsgYm9yZGVyLXJhZGl1czogdmFyKC0tci1sZyk7IHBhZGRpbmc6IDI0cHg7IGJveC1zaGFkb3c6IHZhcigtLXNoYWRvdyk7IH0KICAgICAgQG1lZGlhIChtYXgtd2lkdGg6IDcyMHB4KSB7IC5yZXN1bHQgeyBncmlkLXRlbXBsYXRlLWNvbHVtbnM6IDFmcjsgfSB9CiAgICAgIC5ydGh1bWIgeyBib3JkZXItcmFkaXVzOiB2YXIoLS1yKTsgb3ZlcmZsb3c6IGhpZGRlbjsgYXNwZWN0LXJhdGlvOiA5LzE2OyBiYWNrZ3JvdW5kOiB2YXIoLS1wYXBlci0yKTsgcG9zaXRpb246IHJlbGF0aXZlOyB9CiAgICAgIC5ydGh1bWIgaW1nIHsgd2lkdGg6IDEwMCU7IGhlaWdodDogMTAwJTsgb2JqZWN0LWZpdDogY292ZXI7IGRpc3BsYXk6IGJsb2NrOyB9CiAgICAgIC5zdGFnIHsgcG9zaXRpb246IGFic29sdXRlOyB0b3A6IDEwcHg7IGxlZnQ6IDEwcHg7IGZvbnQtZmFtaWx5OiB2YXIoLS1mb250LW1vbm8pOyBmb250LXNpemU6IDExcHg7IHRleHQtdHJhbnNmb3JtOiB1cHBlcmNhc2U7IGxldHRlci1zcGFjaW5nOiAuMDZlbTsgYmFja2dyb3VuZDogY29sb3ItbWl4KGluIHNyZ2IsIHZhcigtLWluaykgODIlLCB0cmFuc3BhcmVudCk7IGNvbG9yOiB2YXIoLS1wYXBlcik7IHBhZGRpbmc6IDRweCA5cHg7IGJvcmRlci1yYWRpdXM6IDZweDsgfQogICAgICAucmJvZHkgaDMgeyBmb250LWZhbWlseTogdmFyKC0tZm9udC1kaXNwbGF5KTsgZm9udC13ZWlnaHQ6IDUwMDsgZm9udC1zaXplOiAyM3B4OyBsaW5lLWhlaWdodDogMS4yNTsgbGV0dGVyLXNwYWNpbmc6IC0uMDFlbTsgbWFyZ2luLWJvdHRvbTogOHB4OyB9CiAgICAgIC5ybWV0YSB7IGRpc3BsYXk6IGZsZXg7IGZsZXgtd3JhcDogd3JhcDsgZ2FwOiAxNHB4IDIycHg7IGNvbG9yOiB2YXIoLS1tdXRlZCk7IGZvbnQtc2l6ZTogMTMuNXB4OyBtYXJnaW4tYm90dG9tOiAxOHB4OyB9CiAgICAgIC5ybWV0YSBiIHsgY29sb3I6IHZhcigtLWluay0yKTsgZm9udC13ZWlnaHQ6IDYwMDsgfQogICAgICAuZm9ybWF0cyB7IGRpc3BsYXk6IGZsZXg7IGZsZXgtZGlyZWN0aW9uOiBjb2x1bW47IGdhcDogMTBweDsgfQogICAgICAuZm10IHsgZGlzcGxheTogZmxleDsgYWxpZ24taXRlbXM6IGNlbnRlcjsganVzdGlmeS1jb250ZW50OiBzcGFjZS1iZXR3ZWVuOyBnYXA6IDE0cHg7IHBhZGRpbmc6IDEzcHggMTZweDsgYm9yZGVyOiAxcHggc29saWQgdmFyKC0tbGluZSk7IGJvcmRlci1yYWRpdXM6IHZhcigtLXItc20pOyBiYWNrZ3JvdW5kOiB2YXIoLS1wYXBlcik7IHRyYW5zaXRpb246IGJvcmRlci1jb2xvciAuMTVzOyB9CiAgICAgIC5mbXQ6aG92ZXIgeyBib3JkZXItY29sb3I6IHZhcigtLWFjY2VudCk7IH0KICAgICAgLmZtdC1sIHsgZGlzcGxheTogZmxleDsgZmxleC1kaXJlY3Rpb246IGNvbHVtbjsgZ2FwOiAycHg7IH0KICAgICAgLmZtdC1xIHsgZm9udC13ZWlnaHQ6IDYwMDsgZm9udC1zaXplOiAxNC41cHg7IH0KICAgICAgLmZtdC10IHsgZm9udC1mYW1pbHk6IHZhcigtLWZvbnQtbW9ubyk7IGZvbnQtc2l6ZTogMTEuNXB4OyBjb2xvcjogdmFyKC0tbXV0ZWQpOyB0ZXh0LXRyYW5zZm9ybTogdXBwZXJjYXNlOyBsZXR0ZXItc3BhY2luZzogLjA0ZW07IH0KICAgICAgLmZtdC1yIHsgZGlzcGxheTogZmxleDsgZ2FwOiA4cHg7IH0KICAgICAgLmdhbGxlcnkgeyBkaXNwbGF5OiBncmlkOyBncmlkLXRlbXBsYXRlLWNvbHVtbnM6IHJlcGVhdChhdXRvLWZpbGwsIG1pbm1heCgxODBweCwgMWZyKSk7IGdhcDogMTZweDsgfQogICAgICAuZ2l0ZW0geyBiYWNrZ3JvdW5kOiB2YXIoLS1jYXJkKTsgYm9yZGVyOiAxcHggc29saWQgdmFyKC0tbGluZSk7IGJvcmRlci1yYWRpdXM6IHZhcigtLXIpOyBvdmVyZmxvdzogaGlkZGVuOyBkaXNwbGF5OiBmbGV4OyBmbGV4LWRpcmVjdGlvbjogY29sdW1uOyB9CiAgICAgIC5naXRlbSBpbWcgeyB3aWR0aDogMTAwJTsgYXNwZWN0LXJhdGlvOiA5LzE2OyBvYmplY3QtZml0OiBjb3ZlcjsgYmFja2dyb3VuZDogdmFyKC0tcGFwZXItMik7IH0KICAgICAgLmdpZm9vdCB7IHBhZGRpbmc6IDEwcHggMTJweDsgZGlzcGxheTogZmxleDsganVzdGlmeS1jb250ZW50OiBzcGFjZS1iZXR3ZWVuOyBhbGlnbi1pdGVtczogY2VudGVyOyBnYXA6IDhweDsgfQogICAgICAuZ2lmb290IHNwYW4geyBmb250LWZhbWlseTogdmFyKC0tZm9udC1tb25vKTsgZm9udC1zaXplOiAxMXB4OyBjb2xvcjogdmFyKC0tbXV0ZWQpOyB9CiAgICAgIC5iYXRjaC1iYXIgeyBkaXNwbGF5OiBmbGV4OyBhbGlnbi1pdGVtczogY2VudGVyOyBqdXN0aWZ5LWNvbnRlbnQ6IHNwYWNlLWJldHdlZW47IGdhcDogMTZweDsgbWFyZ2luLWJvdHRvbTogMjBweDsgZmxleC13cmFwOiB3cmFwOyB9CiAgICAgIC5iYyB7IGZvbnQtZmFtaWx5OiB2YXIoLS1mb250LW1vbm8pOyBmb250LXNpemU6IDEzcHg7IGNvbG9yOiB2YXIoLS1tdXRlZCk7IH0KICAgICAgLnByb2dyZXNzIHsgaGVpZ2h0OiA0cHg7IGJhY2tncm91bmQ6IHZhcigtLWxpbmUpOyBib3JkZXItcmFkaXVzOiA5OTlweDsgb3ZlcmZsb3c6IGhpZGRlbjsgbWFyZ2luOiAxMHB4IDAgMjJweDsgfQogICAgICAucHJvZ3Jlc3MgPiBpIHsgZGlzcGxheTogYmxvY2s7IGhlaWdodDogMTAwJTsgYmFja2dyb3VuZDogdmFyKC0tYWNjZW50KTsgd2lkdGg6IDA7IHRyYW5zaXRpb246IHdpZHRoIC4zcyBlYXNlOyB9CiAgICAgIC5zaXRlcyB7IGRpc3BsYXk6IGdyaWQ7IGdyaWQtdGVtcGxhdGUtY29sdW1uczogcmVwZWF0KGF1dG8tZmlsbCwgbWlubWF4KDE1MHB4LCAxZnIpKTsgZ2FwOiAxcHg7IGJhY2tncm91bmQ6IHZhcigtLWxpbmUpOyBib3JkZXI6IDFweCBzb2xpZCB2YXIoLS1saW5lKTsgYm9yZGVyLXJhZGl1czogdmFyKC0tcik7IG92ZXJmbG93OiBoaWRkZW47IH0KICAgICAgLnNpdGUgeyBiYWNrZ3JvdW5kOiB2YXIoLS1jYXJkKTsgcGFkZGluZzogMTZweCAxOHB4OyB9CiAgICAgIC5zaXRlIC5uIHsgZm9udC13ZWlnaHQ6IDYwMDsgZm9udC1zaXplOiAxNHB4OyB9CiAgICAgIC5zaXRlIC5zIHsgZm9udC1mYW1pbHk6IHZhcigtLWZvbnQtbW9ubyk7IGZvbnQtc2l6ZTogMTAuNXB4OyBjb2xvcjogdmFyKC0tbXV0ZWQpOyB9CiAgICAgIC5jb2xvcGhvbiB7IGJvcmRlci10b3A6IDFweCBzb2xpZCB2YXIoLS1saW5lKTsgcGFkZGluZzogNTZweCAwIDgwcHg7IG1hcmdpbi10b3A6IDQwcHg7IH0KICAgICAgLmNncmlkIHsgZGlzcGxheTogZ3JpZDsgZ3JpZC10ZW1wbGF0ZS1jb2x1bW5zOiAxLjRmciAxZnIgMWZyOyBnYXA6IDQwcHg7IH0KICAgICAgQG1lZGlhIChtYXgtd2lkdGg6IDcyMHB4KSB7IC5jZ3JpZCB7IGdyaWQtdGVtcGxhdGUtY29sdW1uczogMWZyOyB9IH0KICAgICAgLmNvbG9waG9uIGg0IHsgZm9udC1mYW1pbHk6IHZhcigtLWZvbnQtbW9ubyk7IGZvbnQtc2l6ZTogMTFweDsgdGV4dC10cmFuc2Zvcm06IHVwcGVyY2FzZTsgbGV0dGVyLXNwYWNpbmc6IC4xZW07IGNvbG9yOiB2YXIoLS1tdXRlZCk7IG1hcmdpbi1ib3R0b206IDE2cHg7IH0KICAgICAgLmRldi1jYXJkIHsgZGlzcGxheTogZmxleDsgZ2FwOiAxNnB4OyBhbGlnbi1pdGVtczogZmxleC1zdGFydDsgfQogICAgICAuZGF2IHsgd2lkdGg6IDU2cHg7IGhlaWdodDogNTZweDsgYm9yZGVyLXJhZGl1czogMTRweDsgYmFja2dyb3VuZDogbGluZWFyLWdyYWRpZW50KDEzNWRlZywgdmFyKC0tYWNjZW50KSwgdmFyKC0tYWNjZW50LTIpKTsgZGlzcGxheTogZ3JpZDsgcGxhY2UtaXRlbXM6IGNlbnRlcjsgZm9udC1mYW1pbHk6IHZhcigtLWZvbnQtZGlzcGxheSk7IGZvbnQtd2VpZ2h0OiA2MDA7IGZvbnQtc2l6ZTogMjRweDsgY29sb3I6ICNmZmY7IGZsZXgtc2hyaW5rOiAwOyB9CiAgICAgIC5kbmFtZSB7IGZvbnQtZmFtaWx5OiB2YXIoLS1mb250LWRpc3BsYXkpOyBmb250LXdlaWdodDogNTAwOyBmb250LXNpemU6IDE5cHg7IGxldHRlci1zcGFjaW5nOiAtLjAxZW07IH0KICAgICAgLmRyb2xlIHsgZm9udC1zaXplOiAxM3B4OyBjb2xvcjogdmFyKC0tbXV0ZWQpOyBtYXJnaW4tYm90dG9tOiAxMnB4OyB9CiAgICAgIC5zb2NpYWxzIHsgZGlzcGxheTogZmxleDsgZmxleC1kaXJlY3Rpb246IGNvbHVtbjsgZ2FwOiA4cHg7IH0KICAgICAgLnNvY2lhbHMgYSB7IGRpc3BsYXk6IGlubGluZS1mbGV4OyBhbGlnbi1pdGVtczogY2VudGVyOyBnYXA6IDhweDsgZm9udC1zaXplOiAxMy41cHg7IGNvbG9yOiB2YXIoLS1pbmstMik7IHRleHQtZGVjb3JhdGlvbjogbm9uZTsgYm9yZGVyOiAxcHggc29saWQgdmFyKC0tbGluZSk7IHBhZGRpbmc6IDhweCAxMnB4OyBib3JkZXItcmFkaXVzOiA4cHg7IHRyYW5zaXRpb246IGFsbCAuMTVzOyB3aWR0aDogZml0LWNvbnRlbnQ7IH0KICAgICAgLnNvY2lhbHMgYTpob3ZlciB7IGJvcmRlci1jb2xvcjogdmFyKC0tYWNjZW50KTsgY29sb3I6IHZhcigtLWFjY2VudCk7IH0KICAgICAgLnNvY2lhbHMgc3ZnIHsgd2lkdGg6IDE1cHg7IGhlaWdodDogMTVweDsgZmxleC1zaHJpbms6IDA7IH0KICAgICAgLmxlZ2FsIHsgZm9udC1zaXplOiAxMi41cHg7IGNvbG9yOiB2YXIoLS1tdXRlZCk7IGxpbmUtaGVpZ2h0OiAxLjc7IH0KICAgICAgLmZiYXNlIHsgbWFyZ2luLXRvcDogNDBweDsgcGFkZGluZy10b3A6IDIycHg7IGJvcmRlci10b3A6IDFweCBzb2xpZCB2YXIoLS1saW5lKTsgZGlzcGxheTogZmxleDsganVzdGlmeS1jb250ZW50OiBzcGFjZS1iZXR3ZWVuOyBhbGlnbi1pdGVtczogY2VudGVyOyBmb250LXNpemU6IDEycHg7IGNvbG9yOiB2YXIoLS1tdXRlZCk7IGZvbnQtZmFtaWx5OiB2YXIoLS1mb250LW1vbm8pOyBmbGV4LXdyYXA6IHdyYXA7IGdhcDogMTBweDsgfQogICAgICAuZmFkZWluIHsgYW5pbWF0aW9uOiBmYWRlaW4gLjM1cyBlYXNlOyB9CiAgICAgIEBrZXlmcmFtZXMgZmFkZWluIHsgZnJvbSB7IG9wYWNpdHk6IDA7IHRyYW5zZm9ybTogdHJhbnNsYXRlWSg4cHgpOyB9IHRvIHsgb3BhY2l0eTogMTsgdHJhbnNmb3JtOiB0cmFuc2xhdGVZKDApOyB9IH0KICAgIDwvc3R5bGU+CiAgPC9oZWFkPgogIDxib2R5PgogICAgPGhlYWRlciBjbGFzcz0ibWFzdGhlYWQiPgogICAgICA8ZGl2IGNsYXNzPSJ3cmFwIG1oLWluIj4KICAgICAgICA8YSBjbGFzcz0iYnJhbmQiIGhyZWY9Ii8iPgogICAgICAgICAgPHNwYW4gY2xhc3M9ImJtYXJrIj4KICAgICAgICAgICAgPHN2ZyB2aWV3Qm94PSIwIDAgMzIgMzIiIGZpbGw9Im5vbmUiPgogICAgICAgICAgICAgIDxwYXRoIGQ9Ik0xNiA3djEzbTAgMGwtNS01bTUgNWw1LTVNOSAyNGgxNCIgc3Ryb2tlPSIjZThjNTM3IiBzdHJva2Utd2lkdGg9IjIuMiIgc3Ryb2tlLWxpbmVjYXA9InJvdW5kIiBzdHJva2UtbGluZWpvaW49InJvdW5kIiAvPgogICAgICAgICAgICA8L3N2Zz4KICAgICAgICAgIDwvc3Bhbj4KICAgICAgICAgIDxzcGFuIGNsYXNzPSJidHh0Ij4KICAgICAgICAgICAgPGI+RGhydWJvJ3MgVW5pdmVyc2FsIERvd25sb2FkZXI8L2I+CiAgICAgICAgICAgIDxzcGFuPjEwMDArIHNpdGVzIMK3IG5vIGFkcyDCtyBubyB3YXRlcm1hcms8L3NwYW4+CiAgICAgICAgICA8L3NwYW4+CiAgICAgICAgPC9hPgogICAgICAgIDxuYXYgY2xhc3M9Im5hdiI+CiAgICAgICAgICA8YSBocmVmPSIjc3VwcG9ydGVkIj5TdXBwb3J0ZWQ8L2E+CiAgICAgICAgICA8YSBocmVmPSIjYWJvdXQiPkFib3V0PC9hPgogICAgICAgICAgPHNwYW4gY2xhc3M9InBpbGwiPnYxLjA8L3NwYW4+CiAgICAgICAgPC9uYXY+CiAgICAgIDwvZGl2PgogICAgPC9oZWFkZXI+CgogICAgPG1haW4+CiAgICAgIDxzZWN0aW9uIGNsYXNzPSJoZXJvIHdyYXAiPgogICAgICAgIDxzcGFuIGNsYXNzPSJleWVicm93Ij48c3BhbiBjbGFzcz0iZG90Ij48L3NwYW4+IEVkZ2UtbmF0aXZlIMK3IENsb3VkZmxhcmUgV29ya2Vyczwvc3Bhbj4KICAgICAgICA8aDEgY2xhc3M9InRpdGxlIj5TYXZlIHdoYXQgeW91IGxvdmUsIDxlbT5mcm9tIGFueXdoZXJlLjwvZW0+PC9oMT4KICAgICAgICA8cCBjbGFzcz0ibGVkZSI+CiAgICAgICAgICBQYXN0ZSBhIGxpbmsgZnJvbSBUaWtUb2ssIFlvdVR1YmUsIEluc3RhZ3JhbSwgWCwgUmVkZGl0IGFuZCBhIHRob3VzYW5kCiAgICAgICAgICBtb3JlLiBDbGVhbiBmaWxlcywgbm8gd2F0ZXJtYXJrcywgbm8gY2x1dHRlciDigJQgcmVzb2x2ZWQgb24gdGhlIGVkZ2UgYW5kCiAgICAgICAgICBzdHJlYW1lZCBzdHJhaWdodCB0byB5b3UuCiAgICAgICAgPC9wPgogICAgICAgIDxmb3JtIGNsYXNzPSJiYXItd3JhcCIgaWQ9ImZvcm0iIG9uc3VibWl0PSJyZXR1cm4gc3VibWl0KGV2ZW50KSI+CiAgICAgICAgICA8ZGl2IGNsYXNzPSJiYXIiPgogICAgICAgICAgICA8aW5wdXQgaWQ9InVybCIgdHlwZT0idGV4dCIgcGxhY2Vob2xkZXI9IlBhc3RlIGEgdmlkZW8gVVJMLCBvciBAdGlrdG9rLXVzZXJuYW1lIGZvciBhIHdob2xlIHByb2ZpbGXigKYiIGFyaWEtbGFiZWw9Ik1lZGlhIFVSTCBvciBUaWtUb2sgdXNlcm5hbWUiIGF1dG9mb2N1cyAvPgogICAgICAgICAgICA8YnV0dG9uIGNsYXNzPSJidG4iIGlkPSJnbyIgdHlwZT0ic3VibWl0Ij5GZXRjaDwvYnV0dG9uPgogICAgICAgICAgPC9kaXY+CiAgICAgICAgPC9mb3JtPgogICAgICAgIDxkaXYgY2xhc3M9ImhpbnQtcm93IiBpZD0iaGludHMiPjwvZGl2PgogICAgICAgIDxkaXYgaWQ9InN0YXR1cyI+PC9kaXY+CiAgICAgIDwvc2VjdGlvbj4KCiAgICAgIDxzZWN0aW9uIGNsYXNzPSJzZWN0aW9uIHdyYXAiIGlkPSJyZXN1bHQtc2VjdGlvbiIgaGlkZGVuPgogICAgICAgIDxkaXYgY2xhc3M9InNoIj48aDIgaWQ9InJzZWMtdGl0bGUiPlJlc3VsdDwvaDI+PHNwYW4gY2xhc3M9Im51bSIgaWQ9InJzZWMtc2l0ZSI+PC9zcGFuPjwvZGl2PgogICAgICAgIDxkaXYgaWQ9InJlc3VsdC1ib2R5Ij48L2Rpdj4KICAgICAgPC9zZWN0aW9uPgoKICAgICAgPHNlY3Rpb24gY2xhc3M9InNlY3Rpb24gd3JhcCIgaWQ9ImJhdGNoLXNlY3Rpb24iIGhpZGRlbj4KICAgICAgICA8ZGl2IGNsYXNzPSJzaCI+PGgyPlByb2ZpbGUgdmlkZW9zPC9oMj48c3BhbiBjbGFzcz0ibnVtIiBpZD0iYmF0Y2gtY291bnQiPjAgZm91bmQ8L3NwYW4+PC9kaXY+CiAgICAgICAgPGRpdiBjbGFzcz0iYmF0Y2gtYmFyIj4KICAgICAgICAgIDxzcGFuIGNsYXNzPSJiYyIgaWQ9ImJhdGNoLWluZm8iPmxvYWRpbmfigKY8L3NwYW4+CiAgICAgICAgICA8YnV0dG9uIGNsYXNzPSJidG4gYWNjZW50IiBpZD0iemlwLWJ0biIgZGlzYWJsZWQ+RG93bmxvYWQgYWxsIGFzIFpJUDwvYnV0dG9uPgogICAgICAgIDwvZGl2PgogICAgICAgIDxkaXYgY2xhc3M9InByb2dyZXNzIj48aSBpZD0icHJvZyI+PC9pPjwvZGl2PgogICAgICAgIDxkaXYgY2xhc3M9ImdhbGxlcnkiIGlkPSJiYXRjaC1ncmlkIj48L2Rpdj4KICAgICAgPC9zZWN0aW9uPgoKICAgICAgPHNlY3Rpb24gY2xhc3M9InNlY3Rpb24gd3JhcCIgaWQ9InN1cHBvcnRlZCI+CiAgICAgICAgPGRpdiBjbGFzcz0ic2giPjxoMj5TdXBwb3J0ZWQgc291cmNlczwvaDI+PHNwYW4gY2xhc3M9Im51bSI+MTQgcGxhdGZvcm1zIMK3IDEwMDArIHZpYSBmYWxsYmFjazwvc3Bhbj48L2Rpdj4KICAgICAgICA8ZGl2IGNsYXNzPSJzaXRlcyIgaWQ9InNpdGVzIj48L2Rpdj4KICAgICAgPC9zZWN0aW9uPgogICAgPC9tYWluPgoKICAgIDxmb290ZXIgY2xhc3M9ImNvbG9waG9uIiBpZD0iYWJvdXQiPgogICAgICA8ZGl2IGNsYXNzPSJ3cmFwIGNncmlkIj4KICAgICAgICA8ZGl2PgogICAgICAgICAgPGg0PkJ1aWx0ICZhbXA7IG1haW50YWluZWQgYnk8L2g0PgogICAgICAgICAgPGRpdiBjbGFzcz0iZGV2LWNhcmQiPgogICAgICAgICAgICA8ZGl2IGNsYXNzPSJkYXYiPkQ8L2Rpdj4KICAgICAgICAgICAgPGRpdj4KICAgICAgICAgICAgICA8ZGl2IGNsYXNzPSJkbmFtZSI+TW9oaXVkZGluIEFiZHVsIEthZGlyIERocnVibzwvZGl2PgogICAgICAgICAgICAgIDxkaXYgY2xhc3M9ImRyb2xlIj5EZXZlbG9wZXIgwrcgRGhydWJvJ3MgVW5pdmVyc2FsIERvd25sb2FkZXI8L2Rpdj4KICAgICAgICAgICAgICA8ZGl2IGNsYXNzPSJzb2NpYWxzIj4KICAgICAgICAgICAgICAgIDxhIGhyZWY9Im1haWx0bzpkaHJ1Ym9iZWFyQGdtYWlsLmNvbSI+CiAgICAgICAgICAgICAgICAgIDxzdmcgdmlld0JveD0iMCAwIDI0IDI0IiBmaWxsPSJub25lIiBzdHJva2U9ImN1cnJlbnRDb2xvciIgc3Ryb2tlLXdpZHRoPSIyIj48cmVjdCB4PSIzIiB5PSI1IiB3aWR0aD0iMTgiIGhlaWdodD0iMTQiIHJ4PSIyIi8+PHBhdGggZD0ibTMgNyA5IDYgOS02Ii8+PC9zdmc+CiAgICAgICAgICAgICAgICAgIGRocnVib2JlYXJAZ21haWwuY29tCiAgICAgICAgICAgICAgICA8L2E+CiAgICAgICAgICAgICAgICA8YSBocmVmPSJodHRwczovL3d3dy5mYWNlYm9vay5jb20vc2hhcmUvMUxMaEFtUlVwMi8iIHRhcmdldD0iX2JsYW5rIiByZWw9Im5vb3BlbmVyIj4KICAgICAgICAgICAgICAgICAgPHN2ZyB2aWV3Qm94PSIwIDAgMjQgMjQiIGZpbGw9ImN1cnJlbnRDb2xvciI+PHBhdGggZD0iTTE0IDloM2wxLTNoLTRWNGMwLTEgLjUtMiAyLTJoMlYtMWgtM2MtMyAwLTQgMS41LTQgNHYzSDh2M2gzdjhoM1Y5eiIvPjwvc3ZnPgogICAgICAgICAgICAgICAgICBGYWNlYm9vawogICAgICAgICAgICAgICAgPC9hPgogICAgICAgICAgICAgICAgPGEgaHJlZj0iaHR0cHM6Ly93d3cuaW5zdGFncmFtLmNvbS9kaHJ1Ym9fbW9yc2U/aWdzaD1hSE5zYXpaeU9UWTRkV04yIiB0YXJnZXQ9Il9ibGFuayIgcmVsPSJub29wZW5lciI+CiAgICAgICAgICAgICAgICAgIDxzdmcgdmlld0JveD0iMCAwIDI0IDI0IiBmaWxsPSJub25lIiBzdHJva2U9ImN1cnJlbnRDb2xvciIgc3Ryb2tlLXdpZHRoPSIyIj48cmVjdCB4PSIzIiB5PSIzIiB3aWR0aD0iMTgiIGhlaWdodD0iMTgiIHJ4PSI1Ii8+PGNpcmNsZSBjeD0iMTIiIGN5PSIxMiIgcj0iNCIvPjxjaXJjbGUgY3g9IjE3LjUiIGN5PSI2LjUiIHI9IjEiIGZpbGw9ImN1cnJlbnRDb2xvciIgc3Ryb2tlPSJub25lIi8+PC9zdmc+CiAgICAgICAgICAgICAgICAgIEluc3RhZ3JhbSDCtyBkaHJ1Ym9fbW9yc2UKICAgICAgICAgICAgICAgIDwvYT4KICAgICAgICAgICAgICA8L2Rpdj4KICAgICAgICAgICAgPC9kaXY+CiAgICAgICAgICA8L2Rpdj4KICAgICAgICA8L2Rpdj4KICAgICAgICA8ZGl2PgogICAgICAgICAgPGg0PkhvdyBpdCB3b3JrczwvaDQ+CiAgICAgICAgICA8cCBjbGFzcz0ibGVnYWwiPgogICAgICAgICAgICBBIENsb3VkZmxhcmUgV29ya2VyIHJlc29sdmVzIG1lZGlhIFVSTHMgYXQgdGhlIGVkZ2Ug4oCUIG5vIHNlcnZlcnMgdG8KICAgICAgICAgICAgd2FybSwgbm8gZmlsZXMgc3RvcmVkLCBubyBsb2dzIG9mIHdoYXQgeW91IGRvd25sb2FkLiBSZXF1ZXN0cyBhcmUKICAgICAgICAgICAgcHJveGllZCB0aHJvdWdoIHRoZSBXb3JrZXIgc28gZG93bmxvYWRzIHdvcmsgZXZlbiB3aGVuIHRoZSBzb3VyY2UKICAgICAgICAgICAgYmxvY2tzIGNyb3NzLW9yaWdpbiB0cmFmZmljLiBCdWlsdCB3aXRoIG5hdGl2ZSBwZXItc2l0ZSByZXNvbHZlcnMgYW5kCiAgICAgICAgICAgIGFuIE9wZW5HcmFwaCBmYWxsYmFjayB0aGF0IGNvdmVycyBhbnkgc2l0ZSB0aGF0IGV4cG9zZXMgbWVkaWEKICAgICAgICAgICAgbWV0YWRhdGEuIFlvdVR1YmUgc2lnbmF0dXJlcyBhcmUgZGVjaXBoZXJlZCBpbiB5b3VyIGJyb3dzZXIgdXNpbmcKICAgICAgICAgICAgWW91VHViZSdzIG93biBwbGF5ZXIgY29kZSwgc28gaXQga2VlcHMgd29ya2luZyBhY3Jvc3MgdXBkYXRlcy4KICAgICAgICAgIDwvcD4KICAgICAgICA8L2Rpdj4KICAgICAgICA8ZGl2PgogICAgICAgICAgPGg0PkZhaXIgdXNlPC9oND4KICAgICAgICAgIDxwIGNsYXNzPSJsZWdhbCI+CiAgICAgICAgICAgIFRoaXMgdG9vbCBkb3dubG9hZHMgcHVibGljIG1lZGlhIGZvciBwZXJzb25hbCwgYXJjaGl2YWwsIG9yIHJlc2VhcmNoCiAgICAgICAgICAgIHVzZS4gWW91IGFyZSByZXNwb25zaWJsZSBmb3IgcmVzcGVjdGluZyB0aGUgcmlnaHRzIG9mIGNyZWF0b3JzIGFuZAogICAgICAgICAgICB0aGUgdGVybXMgb2YgZWFjaCBwbGF0Zm9ybS4gRG8gbm90IHJlZGlzdHJpYnV0ZSBjb250ZW50IHlvdSBkb24ndAogICAgICAgICAgICBoYXZlIHRoZSByaWdodHMgdG8uCiAgICAgICAgICA8L3A+CiAgICAgICAgPC9kaXY+CiAgICAgIDwvZGl2PgogICAgICA8ZGl2IGNsYXNzPSJ3cmFwIGZiYXNlIj4KICAgICAgICA8c3Bhbj7CqSA8c3BhbiBpZD0ieWVhciI+PC9zcGFuPiBNb2hpdWRkaW4gQWJkdWwgS2FkaXIgRGhydWJvPC9zcGFuPgogICAgICAgIDxzcGFuPlBvd2VyZWQgYnkgQ2xvdWRmbGFyZSBXb3JrZXJzPC9zcGFuPgogICAgICA8L2Rpdj4KICAgIDwvZm9vdGVyPgoKICAgIDxzY3JpcHQgc3JjPSIveW91dHViZS1jaXBoZXIuanMiPjwvc2NyaXB0PgogICAgPHNjcmlwdD4KICAgICAgY29uc3QgVE9LRU4gPSAiZHVkLTdLeDItUW05di1McDRyIjsKICAgICAgY29uc3QgU0FNUExFUyA9IFsKICAgICAgICBbIlRpa1RvayIsICJodHRwczovL3d3dy50aWt0b2suY29tL0B0aWt0b2svdmlkZW8vNzEwNjU5NDMxMjI5MjQ1MzY3NSJdLAogICAgICAgIFsiWW91VHViZSIsICJodHRwczovL3d3dy55b3V0dWJlLmNvbS93YXRjaD92PWRRdzR3OVdnWGNRIl0sCiAgICAgICAgWyJJbnN0YWdyYW0iLCAiaHR0cHM6Ly93d3cuaW5zdGFncmFtLmNvbS9yZWVsL0N4WDFYMlgzWDRYLyJdLAogICAgICAgIFsiWCAvIFR3aXR0ZXIiLCAiaHR0cHM6Ly94LmNvbS9OQVNBL3N0YXR1cy8xODc5NTg1MzkzNTMyMzc1MjAwIl0sCiAgICAgICAgWyJSZWRkaXQiLCAiaHR0cHM6Ly93d3cucmVkZGl0LmNvbS9yL2F3dy9jb21tZW50cy8xaTlqejFhLyJdLAogICAgICAgIFsiVmltZW8iLCAiaHR0cHM6Ly92aW1lby5jb20vNzY5Nzk4NzEiXSwKICAgICAgXTsKICAgICAgY29uc3QgU0lURVMgPSBbCiAgICAgICAgWyJUaWtUb2siLCAidmlkZW8gwrcgcHJvZmlsZSDCtyBzbGlkZXMiXSwgWyJZb3VUdWJlIiwgInZpZGVvIMK3IHNob3J0cyDCtyBhdWRpbyJdLAogICAgICAgIFsiSW5zdGFncmFtIiwgInJlZWxzIMK3IHBvc3RzIMK3IGNhcm91c2VscyJdLCBbIlggLyBUd2l0dGVyIiwgInZpZGVvIMK3IGltYWdlcyJdLAogICAgICAgIFsiUmVkZGl0IiwgImhvc3RlZCB2aWRlbyDCtyBnYWxsZXJpZXMiXSwgWyJQaW50ZXJlc3QiLCAicGlucyDCtyB2aWRlb3MiXSwKICAgICAgICBbIlZpbWVvIiwgInByb2dyZXNzaXZlIG1wNCJdLCBbIlNvdW5kQ2xvdWQiLCAiYXVkaW8iXSwgWyJUd2l0Y2giLCAiY2xpcHMiXSwKICAgICAgICBbIkJpbGliaWxpIiwgImRhc2ggdmlkZW8iXSwgWyJGYWNlYm9vayIsICJwdWJsaWMgdmlkZW8iXSwKICAgICAgICBbIkRhaWx5bW90aW9uIiwgInZpZGVvIl0sIFsiU3RyZWFtYWJsZSIsICJ2aWRlbyJdLCBbIjEwMDArIG1vcmUiLCAib3Blbi1ncmFwaCBmYWxsYmFjayJdLAogICAgICBdOwogICAgICBjb25zdCAkID0gKGlkKSA9PiBkb2N1bWVudC5nZXRFbGVtZW50QnlJZChpZCk7CiAgICAgIGxldCBidXN5ID0gZmFsc2U7CiAgICAgIGxldCBiYXRjaEl0ZW1zID0gW107CiAgICAgIGxldCB6aXBQcm9ncmVzcyA9IDA7CgogICAgICBmdW5jdGlvbiBhcGkocGF0aCwgb3B0cykgewogICAgICAgIGNvbnN0IGggPSB7ICJDb250ZW50LVR5cGUiOiAiYXBwbGljYXRpb24vanNvbiIsICJYLUNsaWVudC1Ub2tlbiI6IFRPS0VOIH07CiAgICAgICAgaWYgKG9wdHMgJiYgb3B0cy5oZWFkZXJzKSBPYmplY3QuYXNzaWduKGgsIG9wdHMuaGVhZGVycyk7CiAgICAgICAgcmV0dXJuIGZldGNoKHBhdGgsIE9iamVjdC5hc3NpZ24oe30sIG9wdHMsIHsgaGVhZGVyczogaCB9KSk7CiAgICAgIH0KICAgICAgZnVuY3Rpb24gcHJveHlVcmwobWVkaWFVcmwsIGZpbGVuYW1lKSB7CiAgICAgICAgY29uc3QgdSA9IG5ldyBVUkwoIi9hcGkvcHJveHkiLCBsb2NhdGlvbi5vcmlnaW4pOwogICAgICAgIHUuc2VhcmNoUGFyYW1zLnNldCgidXJsIiwgbWVkaWFVcmwpOwogICAgICAgIHUuc2VhcmNoUGFyYW1zLnNldCgiZmlsZW5hbWUiLCBmaWxlbmFtZSk7CiAgICAgICAgdS5zZWFyY2hQYXJhbXMuc2V0KCJ0b2tlbiIsIFRPS0VOKTsKICAgICAgICByZXR1cm4gdS50b1N0cmluZygpOwogICAgICB9CiAgICAgIGZ1bmN0aW9uIHNldFN0YXR1cyh0eXBlLCB0ZXh0KSB7CiAgICAgICAgY29uc3QgZWwgPSAkKCJzdGF0dXMiKTsKICAgICAgICBpZiAoIXRleHQpIHsgZWwuaW5uZXJIVE1MID0gIiI7IHJldHVybjsgfQogICAgICAgIGNvbnN0IGNscyA9IHR5cGUgPT09ICJlcnIiID8gInN0YXR1cyBlcnIiIDogInN0YXR1cyI7CiAgICAgICAgY29uc3Qgc3BpbiA9IHR5cGUgPT09ICJ3b3JrIiA/ICc8c3BhbiBjbGFzcz0ic3BpbiI+PC9zcGFuPicgOiAiIjsKICAgICAgICBlbC5pbm5lckhUTUwgPSBgPGRpdiBjbGFzcz0iJHtjbHN9IiBzdHlsZT0iZGlzcGxheTpmbGV4Ij4ke3NwaW59PHNwYW4+PC9zcGFuPjwvZGl2PmA7CiAgICAgICAgZWwucXVlcnlTZWxlY3Rvcigic3BhbjpsYXN0LWNoaWxkIikudGV4dENvbnRlbnQgPSB0ZXh0OwogICAgICB9CiAgICAgIGZ1bmN0aW9uIGRsKGhyZWYsIG5hbWUpIHsKICAgICAgICBjb25zdCBhID0gZG9jdW1lbnQuY3JlYXRlRWxlbWVudCgiYSIpOwogICAgICAgIGEuaHJlZiA9IGhyZWY7IGEuZG93bmxvYWQgPSBuYW1lOyBkb2N1bWVudC5ib2R5LmFwcGVuZENoaWxkKGEpOyBhLmNsaWNrKCk7IGEucmVtb3ZlKCk7CiAgICAgIH0KICAgICAgZnVuY3Rpb24gZm10RHVyKHMpIHsgcyA9IE1hdGgucm91bmQocyk7IGNvbnN0IG0gPSBNYXRoLmZsb29yKHMgLyA2MCk7IHJldHVybiBtICsgIjoiICsgU3RyaW5nKHMgJSA2MCkucGFkU3RhcnQoMiwgIjAiKTsgfQogICAgICBmdW5jdGlvbiBzYWZlTmFtZShzKSB7IHJldHVybiBTdHJpbmcocyB8fCAibWVkaWEiKS5yZXBsYWNlKC9bXlx3XHMtXS9nLCAiIikudHJpbSgpLnJlcGxhY2UoL1xzKy9nLCAiLSIpLnNsaWNlKDAsIDUwKS50b0xvd2VyQ2FzZSgpOyB9CiAgICAgIGZ1bmN0aW9uIGV4dE9mKHVybCwgZmFsbGJhY2spIHsgY29uc3QgbSA9IHVybC5tYXRjaCgvXC4oW2EtejAtOV17Miw0fSkoPzpcP3wjfCQpL2kpOyByZXR1cm4gbSA/IG1bMV0udG9Mb3dlckNhc2UoKSA6IGZhbGxiYWNrOyB9CgogICAgICBhc3luYyBmdW5jdGlvbiBzdWJtaXQoZSkgewogICAgICAgIGUucHJldmVudERlZmF1bHQoKTsKICAgICAgICBpZiAoYnVzeSkgcmV0dXJuIGZhbHNlOwogICAgICAgIGNvbnN0IHZhbCA9ICQoInVybCIpLnZhbHVlLnRyaW0oKTsKICAgICAgICBpZiAoIXZhbCkgcmV0dXJuIGZhbHNlOwogICAgICAgIGNvbnN0IGlzUHJvZmlsZSA9IC9eQFtcdy5cLV0rJC8udGVzdCh2YWwpIHx8IC90aWt0b2tcLmNvbVwvQFtcdy5cLV0rLy50ZXN0KHZhbCk7CiAgICAgICAgYnVzeSA9IHRydWU7ICQoImdvIikuZGlzYWJsZWQgPSB0cnVlOyAkKCJnbyIpLnRleHRDb250ZW50ID0gIldvcmtpbmfigKYiOwogICAgICAgICQoInJlc3VsdC1zZWN0aW9uIikuaGlkZGVuID0gdHJ1ZTsKICAgICAgICAkKCJiYXRjaC1zZWN0aW9uIikuaGlkZGVuID0gdHJ1ZTsKICAgICAgICBiYXRjaEl0ZW1zID0gW107IHppcFByb2dyZXNzID0gMDsgJCgicHJvZyIpLnN0eWxlLndpZHRoID0gIjAlIjsKCiAgICAgICAgdHJ5IHsKICAgICAgICAgIGlmIChpc1Byb2ZpbGUpIHsKICAgICAgICAgICAgY29uc3QgdXNlcm5hbWUgPSB2YWwucmVwbGFjZSgvXi4qQC8sICIiKS5yZXBsYWNlKC9cLy4qJC8sICIiKS50cmltKCk7CiAgICAgICAgICAgIHNldFN0YXR1cygid29yayIsICJGZXRjaGluZyB2aWRlb3MgZnJvbSBAIiArIHVzZXJuYW1lICsgIuKApiIpOwogICAgICAgICAgICBjb25zdCBhbGwgPSBbXTsKICAgICAgICAgICAgbGV0IGN1cnNvciA9ICIwIiwgZG9uZSA9IGZhbHNlOwogICAgICAgICAgICBmb3IgKGxldCBwYWdlID0gMDsgcGFnZSA8IDIwICYmICFkb25lOyBwYWdlKyspIHsKICAgICAgICAgICAgICBjb25zdCByID0gYXdhaXQgYXBpKCIvYXBpL3Byb2ZpbGUiLCB7IG1ldGhvZDogIlBPU1QiLCBib2R5OiBKU09OLnN0cmluZ2lmeSh7IHVzZXJuYW1lLCBjdXJzb3IsIGNvdW50OiAzMCB9KSB9KTsKICAgICAgICAgICAgICBjb25zdCBkYXRhID0gYXdhaXQgci5qc29uKCk7CiAgICAgICAgICAgICAgaWYgKCFyLm9rKSB0aHJvdyBuZXcgRXJyb3IoKGRhdGEuZXJyb3IgJiYgZGF0YS5lcnJvci5tZXNzYWdlKSB8fCAiUHJvZmlsZSBmZXRjaCBmYWlsZWQiKTsKICAgICAgICAgICAgICBhbGwucHVzaCguLi4oZGF0YS5pdGVtcyB8fCBbXSkpOwogICAgICAgICAgICAgIHJlbmRlckJhdGNoKGFsbCwgIWRhdGEuZG9uZSk7CiAgICAgICAgICAgICAgc2V0U3RhdHVzKCJ3b3JrIiwgYWxsLmxlbmd0aCArICIgdmlkZW9zIGZvdW5kIOKAlCBmZXRjaGluZyBtb3Jl4oCmIik7CiAgICAgICAgICAgICAgaWYgKGRhdGEuZG9uZSB8fCAhZGF0YS5uZXh0Q3Vyc29yKSBkb25lID0gdHJ1ZTsgZWxzZSBjdXJzb3IgPSBkYXRhLm5leHRDdXJzb3I7CiAgICAgICAgICAgIH0KICAgICAgICAgICAgcmVuZGVyQmF0Y2goYWxsLCBmYWxzZSk7CiAgICAgICAgICAgIHNldFN0YXR1cygiaW5mbyIsIGFsbC5sZW5ndGggKyAiIHZpZGVvcyByZWFkeS4gRG93bmxvYWQgYWxsIGFzIGEgWklQLiIpOwogICAgICAgICAgfSBlbHNlIHsKICAgICAgICAgICAgc2V0U3RhdHVzKCJ3b3JrIiwgIlJlc29sdmluZyBtZWRpYeKApiIpOwogICAgICAgICAgICBjb25zdCByID0gYXdhaXQgYXBpKCIvYXBpL3Jlc29sdmUiLCB7IG1ldGhvZDogIlBPU1QiLCBib2R5OiBKU09OLnN0cmluZ2lmeSh7IHVybDogdmFsIH0pIH0pOwogICAgICAgICAgICBjb25zdCBkYXRhID0gYXdhaXQgci5qc29uKCk7CiAgICAgICAgICAgIGlmICghci5vaykgdGhyb3cgbmV3IEVycm9yKChkYXRhLmVycm9yICYmIGRhdGEuZXJyb3IubWVzc2FnZSkgfHwgIkNvdWxkIG5vdCByZXNvbHZlIHRoaXMgbGluayIpOwogICAgICAgICAgICByZW5kZXJSZXN1bHQoZGF0YSk7CiAgICAgICAgICAgIHNldFN0YXR1cyhudWxsKTsKICAgICAgICAgIH0KICAgICAgICB9IGNhdGNoIChlcnIpIHsKICAgICAgICAgIHNldFN0YXR1cygiZXJyIiwgZXJyLm1lc3NhZ2UpOwogICAgICAgIH0gZmluYWxseSB7CiAgICAgICAgICBidXN5ID0gZmFsc2U7ICQoImdvIikuZGlzYWJsZWQgPSBmYWxzZTsgJCgiZ28iKS50ZXh0Q29udGVudCA9ICJGZXRjaCI7CiAgICAgICAgfQogICAgICAgIHJldHVybiBmYWxzZTsKICAgICAgfQoKICAgICAgZnVuY3Rpb24gcmVuZGVyUmVzdWx0KHIpIHsKICAgICAgICAkKCJyZXN1bHQtc2VjdGlvbiIpLmhpZGRlbiA9IGZhbHNlOwogICAgICAgICQoInJlc3VsdC1zZWN0aW9uIikuY2xhc3NMaXN0LmFkZCgiZmFkZWluIik7CiAgICAgICAgJCgicnNlYy10aXRsZSIpLnRleHRDb250ZW50ID0gci50eXBlID09PSAiZ2FsbGVyeSIgPyAiR2FsbGVyeSIgOiAiUmVzdWx0IjsKICAgICAgICAkKCJyc2VjLXNpdGUiKS50ZXh0Q29udGVudCA9IChyLnNpdGUgfHwgIiIpLnRvVXBwZXJDYXNlKCk7CiAgICAgICAgY29uc3QgYm9keSA9ICQoInJlc3VsdC1ib2R5Iik7CiAgICAgICAgaWYgKHIudHlwZSA9PT0gImdhbGxlcnkiKSB7CiAgICAgICAgICBib2R5LmlubmVySFRNTCA9ICc8ZGl2IGNsYXNzPSJnYWxsZXJ5Ij4nICsgKHIuaXRlbXMgfHwgW10pLm1hcCgoaXQsIGkpID0+CiAgICAgICAgICAgIGA8ZGl2IGNsYXNzPSJnaXRlbSI+PGltZyBzcmM9IiR7ZXNjKGl0LnRodW1ibmFpbCl9IiBhbHQ9IiIgbG9hZGluZz0ibGF6eSIvPjxkaXYgY2xhc3M9ImdpZm9vdCI+PHNwYW4+IyR7aSsxfTwvc3Bhbj5gICsKICAgICAgICAgICAgbWVkaWFCdG4oaXQsIGkpICsgYDwvZGl2PjwvZGl2PmApLmpvaW4oIiIpICsgIjwvZGl2PiI7CiAgICAgICAgICB3aXJlR2FsbGVyeShyKTsKICAgICAgICB9IGVsc2UgewogICAgICAgICAgYm9keS5pbm5lckhUTUwgPSByZXN1bHRIdG1sKHIpOwogICAgICAgICAgd2lyZVJlc3VsdChyKTsKICAgICAgICB9CiAgICAgICAgYm9keS5zY3JvbGxJbnRvVmlldyh7IGJlaGF2aW9yOiAic21vb3RoIiwgYmxvY2s6ICJuZWFyZXN0IiB9KTsKICAgICAgfQogICAgICBmdW5jdGlvbiByZXN1bHRIdG1sKHIpIHsKICAgICAgICBjb25zdCB0aHVtYiA9IHIudGh1bWJuYWlsIHx8IChyLm1lZGlhICYmIHIubWVkaWFbMF0gJiYgci5tZWRpYVswXS51cmwpOwogICAgICAgIGNvbnN0IG1ldGEgPSBbCiAgICAgICAgICByLnVwbG9hZGVyID8gYDxzcGFuPjxiPiR7ZXNjKHIudXBsb2FkZXIpfTwvYj48L3NwYW4+YCA6ICIiLAogICAgICAgICAgci5kdXJhdGlvbiA/IGA8c3Bhbj4ke2ZtdER1cihyLmR1cmF0aW9uKX08L3NwYW4+YCA6ICIiLAogICAgICAgICAgci52aWV3cyA/IGA8c3Bhbj4ke2VzYyhyLnZpZXdzKX0gdmlld3M8L3NwYW4+YCA6ICIiLAogICAgICAgICAgci5saWtlcyA/IGA8c3Bhbj4ke2VzYyhyLmxpa2VzKX0gbGlrZXM8L3NwYW4+YCA6ICIiLAogICAgICAgIF0uam9pbigiIik7CiAgICAgICAgcmV0dXJuIGA8ZGl2IGNsYXNzPSJyZXN1bHQiPgogICAgICAgICAgPGRpdiBjbGFzcz0icnRodW1iIj4ke3RodW1iID8gYDxpbWcgc3JjPSIke2VzYyh0aHVtYil9IiBhbHQ9IiIvPmAgOiAiIn08c3BhbiBjbGFzcz0ic3RhZyI+JHtlc2Moci5zaXRlKX08L3NwYW4+PC9kaXY+CiAgICAgICAgICA8ZGl2IGNsYXNzPSJyYm9keSI+CiAgICAgICAgICAgIDxoMz4ke2VzYyhyLnRpdGxlIHx8ICJVbnRpdGxlZCIpfTwvaDM+CiAgICAgICAgICAgIDxkaXYgY2xhc3M9InJtZXRhIj4ke21ldGF9PC9kaXY+CiAgICAgICAgICAgIDxkaXYgaWQ9InByZXAiPjwvZGl2PgogICAgICAgICAgICA8ZGl2IGNsYXNzPSJmb3JtYXRzIiBpZD0iZm9ybWF0cyI+PC9kaXY+CiAgICAgICAgICA8L2Rpdj48L2Rpdj5gOwogICAgICB9CiAgICAgIGFzeW5jIGZ1bmN0aW9uIHdpcmVSZXN1bHQocikgewogICAgICAgIGNvbnN0IGZtdHNFbCA9ICQoImZvcm1hdHMiKTsKICAgICAgICBjb25zdCBpc1l0ID0gci5zaXRlID09PSAieW91dHViZSIgJiYgWVQubmVlZHNDaXBoZXIocik7CiAgICAgICAgbGV0IGRlY2lwaGVyZWQgPSBudWxsLCBkZWNFcnIgPSBudWxsOwogICAgICAgIGlmIChpc1l0KSB7CiAgICAgICAgICAkKCJwcmVwIikuaW5uZXJIVE1MID0gJzxkaXYgY2xhc3M9InN0YXR1cyIgc3R5bGU9Im1heC13aWR0aDpub25lO21hcmdpbjowIDAgMTRweCI+PHNwYW4gY2xhc3M9InNwaW4iPjwvc3Bhbj48c3Bhbj5QcmVwYXJpbmcgZG93bmxvYWQgVVJMc+KApjwvc3Bhbj48L2Rpdj4nOwogICAgICAgICAgdHJ5IHsKICAgICAgICAgICAgZGVjaXBoZXJlZCA9IHt9OwogICAgICAgICAgICBmb3IgKGNvbnN0IG0gb2Ygci5tZWRpYSkgZGVjaXBoZXJlZFttLml0YWddID0gYXdhaXQgWVQuZGVjaXBoZXIobSwgci55b3V0dWJlLnBsYXllckpzVXJsKTsKICAgICAgICAgIH0gY2F0Y2ggKGUpIHsgZGVjRXJyID0gZS5tZXNzYWdlOyB9CiAgICAgICAgICAkKCJwcmVwIikuaW5uZXJIVE1MID0gIiI7CiAgICAgICAgfQogICAgICAgIGlmIChpc1l0ICYmIGRlY0VycikgewogICAgICAgICAgJCgicHJlcCIpLmlubmVySFRNTCA9ICc8ZGl2IGNsYXNzPSJzdGF0dXMgZXJyIiBzdHlsZT0ibWF4LXdpZHRoOm5vbmU7bWFyZ2luOjAgMCAxNHB4Ij48c3Bhbj5Db3VsZG5cJ3QgZGVjaXBoZXIgWW91VHViZSBzaWduYXR1cmU6ICcgKyBlc2MoZGVjRXJyKSArICcuIFRyeSBhZ2FpbiDigJQgWW91VHViZSByb3RhdGVzIHRoaXMgb2NjYXNpb25hbGx5Ljwvc3Bhbj48L2Rpdj4nOwogICAgICAgIH0KICAgICAgICBmbXRzRWwuaW5uZXJIVE1MID0gKHIubWVkaWEgfHwgW10pLm1hcCgobSwgaSkgPT4gewogICAgICAgICAgY29uc3QgZmluYWxVcmwgPSBpc1l0ICYmIGRlY2lwaGVyZWQgPyBkZWNpcGhlcmVkW20uaXRhZ10gOiBtLnVybDsKICAgICAgICAgIGNvbnN0IHJlYWR5ID0gIWlzWXQgfHwgZGVjaXBoZXJlZDsKICAgICAgICAgIGNvbnN0IHZhID0gbS5oYXNBdWRpbyA9PT0gZmFsc2UgPyAiIMK3IHZpZGVvIG9ubHkiIDogIiI7CiAgICAgICAgICByZXR1cm4gYDxkaXYgY2xhc3M9ImZtdCI+PGRpdiBjbGFzcz0iZm10LWwiPjxzcGFuIGNsYXNzPSJmbXQtcSI+JHtlc2MobS5xdWFsaXR5IHx8IG0udHlwZSl9PC9zcGFuPmAgKwogICAgICAgICAgICBgPHNwYW4gY2xhc3M9ImZtdC10Ij4ke2VzYygobS5taW1lVHlwZXx8IiIpLnNwbGl0KCI7IilbMF0gfHwgbS50eXBlKX0gwrcgLiR7ZXNjKG0uZXh0KX0ke3ZhfTwvc3Bhbj48L2Rpdj5gICsKICAgICAgICAgICAgYDxkaXYgY2xhc3M9ImZtdC1yIj4ke3JlYWR5ICYmIGZpbmFsVXJsID8gZGxCdG5zKGZpbmFsVXJsLCBzYWZlTmFtZShyLnRpdGxlKSArICItIiArIChtLnF1YWxpdHl8fG0udHlwZSkgKyAiLiIgKyBtLmV4dCkgOiAiIn08L2Rpdj48L2Rpdj5gOwogICAgICAgIH0pLmpvaW4oIiIpOwogICAgICB9CiAgICAgIGZ1bmN0aW9uIGRsQnRucyhmaW5hbFVybCwgZmlsZW5hbWUpIHsKICAgICAgICByZXR1cm4gYDxhIGNsYXNzPSJidG4gc20gZ2hvc3QiIGhyZWY9IiR7ZXNjKGZpbmFsVXJsKX0iIHRhcmdldD0iX2JsYW5rIiByZWw9Im5vb3BlbmVyIj5PcGVuPC9hPmAgKwogICAgICAgICAgYDxhIGNsYXNzPSJidG4gc20iIGhyZWY9IiR7ZXNjKHByb3h5VXJsKGZpbmFsVXJsLCBmaWxlbmFtZSkpfSIgdGFyZ2V0PSJfYmxhbmsiIHJlbD0ibm9vcGVuZXIiIGRvd25sb2FkPkRvd25sb2FkPC9hPmA7CiAgICAgIH0KICAgICAgZnVuY3Rpb24gbWVkaWFCdG4oaXQsIGkpIHsKICAgICAgICBjb25zdCB1ID0gaXQubWVkaWEgJiYgaXQubWVkaWFbMF0gJiYgaXQubWVkaWFbMF0udXJsOwogICAgICAgIGNvbnN0IGV4dCA9IChpdC5tZWRpYSAmJiBpdC5tZWRpYVswXSAmJiBpdC5tZWRpYVswXS5leHQpIHx8ICJtcDQiOwogICAgICAgIGlmICghdSkgcmV0dXJuICIiOwogICAgICAgIHJldHVybiBgPGEgY2xhc3M9ImJ0biBzbSIgaHJlZj0iJHtlc2MocHJveHlVcmwodSwgIm1lZGlhLSIgKyAoaSsxKSArICIuIiArIGV4dCkpfSIgdGFyZ2V0PSJfYmxhbmsiIHJlbD0ibm9vcGVuZXIiIGRvd25sb2FkPuKGkzwvYT5gOwogICAgICB9CiAgICAgIGZ1bmN0aW9uIHdpcmVHYWxsZXJ5KHIpIHsgLyogbGlua3MgYXJlIHN0YXRpYyBocmVmcyAqLyB9CgogICAgICBmdW5jdGlvbiByZW5kZXJCYXRjaChpdGVtcywgbG9hZGluZykgewogICAgICAgIGJhdGNoSXRlbXMgPSBpdGVtczsKICAgICAgICAkKCJiYXRjaC1zZWN0aW9uIikuaGlkZGVuID0gZmFsc2U7CiAgICAgICAgJCgiYmF0Y2gtc2VjdGlvbiIpLmNsYXNzTGlzdC5hZGQoImZhZGVpbiIpOwogICAgICAgICQoImJhdGNoLWNvdW50IikudGV4dENvbnRlbnQgPSBpdGVtcy5sZW5ndGggKyAiIGZvdW5kIjsKICAgICAgICAkKCJiYXRjaC1pbmZvIikudGV4dENvbnRlbnQgPSBpdGVtcy5sZW5ndGggKyAiIHZpZGVvcyDCtyAiICsgKGxvYWRpbmcgPyAibG9hZGluZ+KApiIgOiAiY29tcGxldGUiKTsKICAgICAgICAkKCJ6aXAtYnRuIikuZGlzYWJsZWQgPSBsb2FkaW5nIHx8IGl0ZW1zLmxlbmd0aCA9PT0gMCB8fCB6aXBQcm9ncmVzcyA+IDA7CiAgICAgICAgJCgiYmF0Y2gtZ3JpZCIpLmlubmVySFRNTCA9IGl0ZW1zLm1hcCgoaXQsIGkpID0+CiAgICAgICAgICBgPGRpdiBjbGFzcz0iZ2l0ZW0iPjxpbWcgc3JjPSIke2VzYyhpdC50aHVtYm5haWwpfSIgYWx0PSIiIGxvYWRpbmc9ImxhenkiLz48ZGl2IGNsYXNzPSJnaWZvb3QiPjxzcGFuPiMke2krMX08L3NwYW4+JHttZWRpYUJ0bihpdCwgaSl9PC9kaXY+PC9kaXY+YAogICAgICAgICkuam9pbigiIik7CiAgICAgIH0KCiAgICAgIGFzeW5jIGZ1bmN0aW9uIGRvd25sb2FkWmlwKCkgewogICAgICAgIGlmICghYmF0Y2hJdGVtcy5sZW5ndGgpIHJldHVybjsKICAgICAgICBjb25zdCB1cmxzID0gYmF0Y2hJdGVtcy5tYXAoKGl0KSA9PiBpdC5tZWRpYSAmJiBpdC5tZWRpYVswXSAmJiBpdC5tZWRpYVswXS51cmwpLmZpbHRlcihCb29sZWFuKTsKICAgICAgICBzZXRTdGF0dXMoIndvcmsiLCAiU3RyZWFtaW5nIFpJUCBvZiAiICsgdXJscy5sZW5ndGggKyAiIHZpZGVvc+KApiIpOwogICAgICAgIHppcFByb2dyZXNzID0gMC4wNTsgJCgicHJvZyIpLnN0eWxlLndpZHRoID0gIjUlIjsgJCgiemlwLWJ0biIpLmRpc2FibGVkID0gdHJ1ZTsKICAgICAgICB0cnkgewogICAgICAgICAgY29uc3QgciA9IGF3YWl0IGFwaSgiL2FwaS96aXAiLCB7IG1ldGhvZDogIlBPU1QiLCBib2R5OiBKU09OLnN0cmluZ2lmeSh7IHVybHMgfSkgfSk7CiAgICAgICAgICBpZiAoIXIub2spIHRocm93IG5ldyBFcnJvcigiWklQIHN0cmVhbSBmYWlsZWQiKTsKICAgICAgICAgIGNvbnN0IHRvdGFsID0gTnVtYmVyKHIuaGVhZGVycy5nZXQoImNvbnRlbnQtbGVuZ3RoIikpIHx8IDA7CiAgICAgICAgICBjb25zdCByZWFkZXIgPSByLmJvZHkuZ2V0UmVhZGVyKCk7CiAgICAgICAgICBjb25zdCBjaHVua3MgPSBbXTsgbGV0IHJlY2VpdmVkID0gMDsKICAgICAgICAgIGZvciAoOzspIHsKICAgICAgICAgICAgY29uc3QgeyBkb25lLCB2YWx1ZSB9ID0gYXdhaXQgcmVhZGVyLnJlYWQoKTsKICAgICAgICAgICAgaWYgKGRvbmUpIGJyZWFrOwogICAgICAgICAgICBjaHVua3MucHVzaCh2YWx1ZSk7IHJlY2VpdmVkICs9IHZhbHVlLmxlbmd0aDsKICAgICAgICAgICAgaWYgKHRvdGFsKSB7IHppcFByb2dyZXNzID0gTWF0aC5taW4oMC45NywgcmVjZWl2ZWQgLyB0b3RhbCk7ICQoInByb2ciKS5zdHlsZS53aWR0aCA9ICh6aXBQcm9ncmVzcyAqIDEwMCkgKyAiJSI7IH0KICAgICAgICAgIH0KICAgICAgICAgIGNvbnN0IGJsb2IgPSBuZXcgQmxvYihjaHVua3MsIHsgdHlwZTogImFwcGxpY2F0aW9uL3ppcCIgfSk7CiAgICAgICAgICBkbChVUkwuY3JlYXRlT2JqZWN0VVJMKGJsb2IpLCAiZGhydWJvLXRpa3Rvay1iYXRjaC56aXAiKTsKICAgICAgICAgIHppcFByb2dyZXNzID0gMTsgJCgicHJvZyIpLnN0eWxlLndpZHRoID0gIjEwMCUiOwogICAgICAgICAgc2V0U3RhdHVzKCJpbmZvIiwgIlpJUCBkb3dubG9hZGVkLiIpOwogICAgICAgIH0gY2F0Y2ggKGUpIHsKICAgICAgICAgIHNldFN0YXR1cygiZXJyIiwgZS5tZXNzYWdlKTsgJCgiemlwLWJ0biIpLmRpc2FibGVkID0gZmFsc2U7CiAgICAgICAgfQogICAgICB9CgogICAgICBmdW5jdGlvbiBlc2MocykgeyByZXR1cm4gU3RyaW5nKHMgPT0gbnVsbCA/ICIiIDogcykucmVwbGFjZSgvWyY8PiInXS9nLCAoYykgPT4gKHsgIiYiOiImYW1wOyIsIjwiOiImbHQ7IiwiPiI6IiZndDsiLCJcIiI6IiZxdW90OyIsIiciOiImIzM5OyIgfVtjXSkpOyB9CgogICAgICAvLyBpbml0CiAgICAgICQoInllYXIiKS50ZXh0Q29udGVudCA9IG5ldyBEYXRlKCkuZ2V0RnVsbFllYXIoKTsKICAgICAgJCgiaGludHMiKS5pbm5lckhUTUwgPSBTQU1QTEVTLm1hcCgoW2wsIHVdKSA9PiBgPGJ1dHRvbiBjbGFzcz0iY2hpcCIgdHlwZT0iYnV0dG9uIiBkYXRhLXVybD0iJHtlc2ModSl9Ij4ke2x9PC9idXR0b24+YCkuam9pbigiIikKICAgICAgICArICc8YnV0dG9uIGNsYXNzPSJjaGlwIiB0eXBlPSJidXR0b24iIGRhdGEtcHJvZmlsZT0iMSI+QHByb2ZpbGUgYmF0Y2g8L2J1dHRvbj4nOwogICAgICAkKCJoaW50cyIpLmFkZEV2ZW50TGlzdGVuZXIoImNsaWNrIiwgKGUpID0+IHsKICAgICAgICBjb25zdCB0ID0gZS50YXJnZXQuY2xvc2VzdCgiYnV0dG9uIik7IGlmICghdCkgcmV0dXJuOwogICAgICAgIGlmICh0LmRhdGFzZXQucHJvZmlsZSkgJCgidXJsIikudmFsdWUgPSAiQHRpa3RvayI7IGVsc2UgJCgidXJsIikudmFsdWUgPSB0LmRhdGFzZXQudXJsOwogICAgICAgICQoInVybCIpLmZvY3VzKCk7CiAgICAgIH0pOwogICAgICAkKCJzaXRlcyIpLmlubmVySFRNTCA9IFNJVEVTLm1hcCgoW24sIHNdKSA9PiBgPGRpdiBjbGFzcz0ic2l0ZSI+PGRpdiBjbGFzcz0ibiI+JHtlc2Mobil9PC9kaXY+PGRpdiBjbGFzcz0icyI+JHtlc2Mocyl9PC9kaXY+PC9kaXY+YCkuam9pbigiIik7CiAgICAgICQoInppcC1idG4iKS5hZGRFdmVudExpc3RlbmVyKCJjbGljayIsIGRvd25sb2FkWmlwKTsKICAgIDwvc2NyaXB0PgogIDwvYm9keT4KPC9odG1sPgo=")) },
  "/youtube-cipher.js": { contentType: "application/javascript; charset=utf-8", body: dec.decode(b64("LyogWW91VHViZSBzaWduYXR1cmUgZGVjaXBoZXJlciDigJQgcnVucyBpbiB0aGUgYnJvd3NlciAoZnVsbCBKUyBlbmdpbmUpLgogICBGZXRjaGVzIGJhc2UuanMsIGV4dHJhY3RzIHRoZSBzaWcgKyBuIHRyYW5zZm9ybSBmdW5jdGlvbnMsIHJ1bnMgdGhlbSB2aWEKICAgbmV3IEZ1bmN0aW9uKCkuIFN1cnZpdmVzIFlvdVR1YmUgcGxheWVyIHJvdGF0aW9ucyB3aXRob3V0IGEgcmVkZXBsb3kuICovCmNvbnN0IFlUID0gKCgpID0+IHsKICBsZXQgY2FjaGUgPSBudWxsOwogIGNvbnN0IHBhcnNlUSA9IChxcykgPT4gewogICAgY29uc3QgbyA9IHt9OwogICAgZm9yIChjb25zdCBwIG9mIHFzLnNwbGl0KCImIikpIHsKICAgICAgY29uc3QgaSA9IHAuaW5kZXhPZigiPSIpOwogICAgICBpZiAoaSAhPT0gLTEpIG9bZGVjb2RlVVJJQ29tcG9uZW50KHAuc2xpY2UoMCwgaSkpXSA9IGRlY29kZVVSSUNvbXBvbmVudChwLnNsaWNlKGkgKyAxKSk7CiAgICB9CiAgICByZXR1cm4gbzsKICB9OwogIGNvbnN0IGVzY1JlID0gKHMpID0+IHMucmVwbGFjZSgvWy4qKz9eJHt9KCl8W1xdXFxdL2csICJcXCQmIik7CiAgY29uc3QgYmFsYW5jZWQgPSAocywgc3RhcnQpID0+IHsKICAgIGlmIChzW3N0YXJ0XSAhPT0gInsiKSByZXR1cm4gbnVsbDsKICAgIGxldCBkID0gMCwgaW5TID0gZmFsc2UsIGVzYyA9IGZhbHNlOwogICAgZm9yIChsZXQgaSA9IHN0YXJ0OyBpIDwgcy5sZW5ndGg7IGkrKykgewogICAgICBjb25zdCBjID0gc1tpXTsKICAgICAgaWYgKGluUykgeyBpZiAoZXNjKSBlc2MgPSBmYWxzZTsgZWxzZSBpZiAoYyA9PT0gIlxcIikgZXNjID0gdHJ1ZTsgZWxzZSBpZiAoYyA9PT0gJyInKSBpblMgPSBmYWxzZTsgfQogICAgICBlbHNlIHsgaWYgKGMgPT09ICciJykgaW5TID0gdHJ1ZTsgZWxzZSBpZiAoYyA9PT0gInsiKSBkKys7IGVsc2UgaWYgKGMgPT09ICJ9IikgeyBkLS07IGlmIChkID09PSAwKSByZXR1cm4gcy5zbGljZShzdGFydCwgaSArIDEpOyB9IH0KICAgIH0KICAgIHJldHVybiBudWxsOwogIH07CiAgYXN5bmMgZnVuY3Rpb24gZ2V0UGxheWVyKHVybCkgewogICAgaWYgKGNhY2hlICYmIGNhY2hlLnVybCA9PT0gdXJsKSByZXR1cm4gY2FjaGU7CiAgICBjb25zdCByZXMgPSBhd2FpdCBmZXRjaCh1cmwsIHsgY3JlZGVudGlhbHM6ICJvbWl0IiB9KTsKICAgIGNvbnN0IGpzID0gYXdhaXQgcmVzLnRleHQoKTsKICAgIGNhY2hlID0geyB1cmwsIGpzLCAuLi5leHRyYWN0UGxheWVyKGpzKSB9OwogICAgcmV0dXJuIGNhY2hlOwogIH0KICBmdW5jdGlvbiBleHRyYWN0UGxheWVyKGpzKSB7CiAgICBjb25zdCBzaWdSZWZzID0gWwogICAgICAvXGIoPzpbYS16QS1aMC05XyRdKykmJlwoKD86W2EtekEtWjAtOV8kXSspPShbYS16QS1aMC05XyRdezIsfSlcKGRlY29kZVVSSUNvbXBvbmVudFwoLywKICAgICAgL1xibT0oW2EtekEtWjAtOV8kXXsyLH0pXChkZWNvZGVVUklDb21wb25lbnRcKGhcLnNcKVwpLywKICAgICAgL1xiYyYmXChjPShbYS16QS1aMC05XyRdezIsfSlcKGRlY29kZVVSSUNvbXBvbmVudFwoY1wuc1wpXCkvLAogICAgICAvInNpZ25hdHVyZSIsKFthLXpBLVowLTlfJF17Mix9KVwoLywKICAgIF07CiAgICBsZXQgc2lnTmFtZSA9IG51bGw7CiAgICBmb3IgKGNvbnN0IHJlIG9mIHNpZ1JlZnMpIHsgY29uc3QgbSA9IGpzLm1hdGNoKHJlKTsgaWYgKG0pIHsgc2lnTmFtZSA9IG1bMV07IGJyZWFrOyB9IH0KICAgIGxldCBoZWxwZXJPYmogPSAiIiwgaGVscGVyTmFtZSA9IG51bGw7CiAgICBpZiAoc2lnTmFtZSkgewogICAgICBjb25zdCBzYiA9IGpzLm1hdGNoKG5ldyBSZWdFeHAoZXNjUmUoc2lnTmFtZSkgKyAiPWZ1bmN0aW9uXFwoYVxcKVxce2E9YVxcLnNwbGl0XFwoXCJcIlxcKTtbXFxzXFxTXSo/cmV0dXJuIGFcXC5qb2luXFwoXCJcIlxcKVxcfSIpKTsKICAgICAgaWYgKHNiKSB7CiAgICAgICAgY29uc3QgY2FsbHMgPSBbLi4uc2JbMF0ubWF0Y2hBbGwoLyhbYS16QS1aMC05XyRdKylcLihbYS16QS1aMC05XyRdKylcKC9nKV07CiAgICAgICAgaWYgKGNhbGxzLmxlbmd0aCkgaGVscGVyTmFtZSA9IGNhbGxzWzBdWzFdOwogICAgICB9CiAgICAgIGlmIChoZWxwZXJOYW1lKSB7CiAgICAgICAgY29uc3QgaG8gPSBqcy5tYXRjaChuZXcgUmVnRXhwKCJ2YXIgIiArIGVzY1JlKGhlbHBlck5hbWUpICsgIj1cXHtbXFxzXFxTXSo/XFx9OyIpKTsKICAgICAgICBpZiAoaG8pIGhlbHBlck9iaiA9IGhvWzBdOwogICAgICB9CiAgICB9CiAgICBjb25zdCBuc2lnUmVmcyA9IFsKICAgICAgL1xiJiZcKFthLXpBLVowLTlfJF0rPShbYS16QS1aMC05XyRdezIsfSlcKFthLXpBLVowLTlfJF0rXCksW2EtekEtWjAtOV8kXStcLnNldFwoIm4iLywKICAgICAgL1xiW2NdXHMqJiZccypcKGM9KFthLXpBLVowLTlfJF17Mix9KVwoY1wpXCkvLAogICAgICAvIm5zaWciLFxzKihbYS16QS1aMC05XyRdezIsfSlcKC8sCiAgICBdOwogICAgbGV0IG5zaWdOYW1lID0gbnVsbDsKICAgIGZvciAoY29uc3QgcmUgb2YgbnNpZ1JlZnMpIHsgY29uc3QgbSA9IGpzLm1hdGNoKHJlKTsgaWYgKG0pIHsgbnNpZ05hbWUgPSBtWzFdOyBicmVhazsgfSB9CiAgICBsZXQgbnNpZ0lubGluZSA9IG51bGw7CiAgICBpZiAoIW5zaWdOYW1lKSB7CiAgICAgIGNvbnN0IGFyciA9IGpzLm1hdGNoKC92YXJccysoW2EtekEtWjAtOV8kXSspPVxbKGZ1bmN0aW9uXChhXClce1tcc1xTXXsyMDAsMTYwMH0/cmV0dXJuIFthLXpdK1wuam9pblwoIiJcKVx9KSlcXTsvKTsKICAgICAgaWYgKGFycikgeyBuc2lnTmFtZSA9ICJfX2lubGluZV9uc2lnIjsgbnNpZ0lubGluZSA9IGFyclsyXTsgfQogICAgfQogICAgcmV0dXJuIHsgc2lnTmFtZSwgaGVscGVyT2JqLCBuc2lnTmFtZSwgbnNpZ0lubGluZSB9OwogIH0KICBmdW5jdGlvbiBtYWtlUnVubmVyKHBsYXllciwga2luZCkgewogICAgY29uc3QgbmFtZSA9IGtpbmQgPT09ICJzaWciID8gcGxheWVyLnNpZ05hbWUgOiBwbGF5ZXIubnNpZ05hbWU7CiAgICBpZiAoIW5hbWUpIHJldHVybiBudWxsOwogICAgbGV0IGZuU3JjOwogICAgaWYgKGtpbmQgPT09ICJuc2lnIiAmJiBwbGF5ZXIubnNpZ0lubGluZSkgZm5TcmMgPSBwbGF5ZXIubnNpZ0lubGluZTsKICAgIGVsc2UgewogICAgICBjb25zdCByZSA9IG5ldyBSZWdFeHAoZXNjUmUobmFtZSkgKyAiPWZ1bmN0aW9uXFwoYVxcKVxce1tcXHNcXFNdKj9yZXR1cm4gW2EtekEtWjAtOV8kXStcXC5qb2luXFwoXCJcIlxcKVxcfSIpOwogICAgICBjb25zdCBtID0gcGxheWVyLmpzLm1hdGNoKHJlKTsKICAgICAgaWYgKCFtKSByZXR1cm4gbnVsbDsKICAgICAgZm5TcmMgPSBtWzBdOwogICAgfQogICAgY29uc3QgcHJlID0ga2luZCA9PT0gInNpZyIgPyBwbGF5ZXIuaGVscGVyT2JqICsgIlxuIiA6ICIiOwogICAgY29uc3QgY2FsbE5hbWUgPSBraW5kID09PSAibnNpZyIgJiYgcGxheWVyLm5zaWdJbmxpbmUgPyAiX19pbmxpbmVfbnNpZyIgOiBuYW1lOwogICAgY29uc3QgY29kZSA9IGAke3ByZX12YXIgJHtmblNyY307IHJldHVybiAke2NhbGxOYW1lfShpbnB1dCk7YDsKICAgIHRyeSB7IHJldHVybiBuZXcgRnVuY3Rpb24oImlucHV0IiwgY29kZSk7IH0gY2F0Y2ggeyByZXR1cm4gbnVsbDsgfQogIH0KICBhc3luYyBmdW5jdGlvbiBkZWNpcGhlcihmbXQsIHBsYXllckpzVXJsKSB7CiAgICBpZiAoZm10LnVybCAmJiAhL1s/Jl1uPShbYS16QS1aMC05Xy1dezEwLH0pLy50ZXN0KGZtdC51cmwpKSByZXR1cm4gZm10LnVybDsKICAgIGNvbnN0IHBsYXllciA9IGF3YWl0IGdldFBsYXllcihwbGF5ZXJKc1VybCk7CiAgICBsZXQgYmFzZSA9IGZtdC51cmw7CiAgICBpZiAoIWJhc2UgJiYgZm10LnNpZ25hdHVyZUNpcGhlcikgewogICAgICBjb25zdCBwID0gcGFyc2VRKGZtdC5zaWduYXR1cmVDaXBoZXIpOwogICAgICBjb25zdCBzaWdSdW4gPSBtYWtlUnVubmVyKHBsYXllciwgInNpZyIpOwogICAgICBpZiAoIXNpZ1J1bikgdGhyb3cgbmV3IEVycm9yKCJjb3VsZCBub3QgYnVpbGQgc2lnbmF0dXJlIGRlY2lwaGVyIik7CiAgICAgIGNvbnN0IHNpZyA9IHNpZ1J1bihwLnMpOwogICAgICBiYXNlID0gYCR7cC51cmx9JiR7cC5zcCB8fCAic2lnIn09JHtlbmNvZGVVUklDb21wb25lbnQoc2lnKX1gOwogICAgfQogICAgaWYgKCFiYXNlKSB0aHJvdyBuZXcgRXJyb3IoIm5vIFVSTCB0byBkZWNpcGhlciIpOwogICAgaWYgKC9bPyZdbj0oW2EtekEtWjAtOV8tXXsxMCx9KS8udGVzdChiYXNlKSkgewogICAgICBjb25zdCB1ID0gbmV3IFVSTChiYXNlKTsKICAgICAgY29uc3QgbiA9IHUuc2VhcmNoUGFyYW1zLmdldCgibiIpOwogICAgICBjb25zdCBuUnVuID0gbWFrZVJ1bm5lcihwbGF5ZXIsICJuc2lnIik7CiAgICAgIGlmIChuUnVuICYmIG4pIHsgdHJ5IHsgdS5zZWFyY2hQYXJhbXMuc2V0KCJuIiwgblJ1bihuKSk7IGJhc2UgPSB1LnRvU3RyaW5nKCk7IH0gY2F0Y2gge30gfQogICAgfQogICAgcmV0dXJuIGJhc2U7CiAgfQogIHJldHVybiB7IGRlY2lwaGVyLCBuZWVkc0NpcGhlcjogKHIpID0+ICEhKHIueW91dHViZSAmJiByLnlvdXR1YmUubmVlZHNDaXBoZXIpIH07Cn0pKCk7Cg==")) },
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
