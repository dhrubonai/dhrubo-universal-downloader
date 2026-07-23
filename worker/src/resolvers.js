// Per-site resolvers for Dhrubo's Universal Downloader.
// Each resolver returns:
//   { type: 'video'|'image'|'audio'|'gallery', title, uploader, thumbnail,
//     duration, media: [{ url, ext, quality, type, size?, mimeType? }], site, source }
// or a gallery: { type: 'gallery', items: [ <video result>, ... ] } (TikTok profile / playlists)

import {
  headers,
  desktopHeaders,
  fetchText,
  fetchJson,
  extractScriptJson,
  parseMeta,
  metaGet,
  humanCount,
  decodeEntities,
  balancedBraceSlice,
} from "./utils.js";

const TIKWM = "https://www.tikwm.com/api";

export function detectSite(url) {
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
export async function resolveTiktok(url) {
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
export async function resolveTiktokProfile(username, cursor = "0", count = 30) {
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
export async function resolveYoutube(url) {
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
export async function resolveInstagram(url) {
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
export async function resolveTwitter(url) {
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
export async function resolveReddit(url) {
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
export async function resolvePinterest(url) {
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
export async function resolveVimeo(url) {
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
export async function resolveSoundcloud(url) {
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
export async function resolveTwitch(url) {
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
export async function resolveBilibili(url) {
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
export async function resolveFacebook(url) {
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
export async function resolveDailymotion(url) {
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
export async function resolveStreamable(url) {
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
export async function resolveGeneric(url) {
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

export const RESOLVERS = {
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
