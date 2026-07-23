# Dhrubo's Universal Downloader

A clean, edge-native media downloader. Paste a link from **TikTok, YouTube, Instagram, X/Twitter, Reddit, Pinterest, Vimeo, SoundCloud, Twitch, Bilibili, Facebook, Dailymotion, Streamable**, and **1000+ more sites** via an OpenGraph fallback. No ads, no watermarks, **no third-party resolver APIs — all extraction logic is our own**, running on Cloudflare Workers.

🔗 **Live:** https://dhrubo-universal-downloader.dhrubomohiuddinabdulkadir.workers.dev
📦 **Source:** https://github.com/dhrubonai/dhrubo-universal-downloader

## How it works (all our own code)

```
┌──────────────┐   paste URL    ┌──────────────┐  resolve (our code)  ┌──────────────┐
│  Browser UI  │ ─────────────▶ │  Cloudflare  │ ────────────────────▶│  Source site │
│  (served by  │                │   Worker     │                      │  TikTok/YT/… │
│   the Worker)│ ◀───────────── │  + /api/proxy│ ◀────────────────────│  direct media│
└──────────────┘  video / zip   └──────────────┘  bytes (our domain)  └──────────────┘
```

- **YouTube** — our own innertube client. We call YouTube's `/youtubei/v1/player` endpoint with the **ANDROID** client, which returns **direct, pre-signed googlevideo.com URLs** (no `signatureCipher`, no signature deciphering needed, and no 429 throttling because we don't scrape the watch page). Fallbacks: `ANDROID_VR`, then `IOS` clients. All downloads stream through `/api/proxy` on our domain.
- **TikTok** — our own native resolver. We fetch the video page and parse the `__UNIVERSAL_DATA_FOR_REHYDRATION__` JSON blob to get the no-watermark `playAddr`, title, author, thumbnail, and stats. No tikwm, no quota. (tikwm kept as a fallback only.) TikTok's CDN blocks datacenter IPs, so TikTok download links point the browser directly at the CDN URL — the user's residential IP fetches it, but the link originates from our site.
- **Instagram, X/Twitter, Reddit, Pinterest, Vimeo, SoundCloud, Twitch, Bilibili, Facebook, Dailymotion, Streamable** — native per-site resolvers (syndication APIs, oEmbed, player configs, GraphQL where needed).
- **Any other site** — OpenGraph `og:video` / `og:audio` / `og:image` fallback for 1000+ sites.
- **Streaming ZIP** — built in-Worker (store method + real CRC32) for batch/profile downloads. No disk, no buffering.

## Endpoints (Worker API)

| Method | Path | Body | Returns |
| --- | --- | --- | --- |
| `POST` | `/api/resolve` | `{ url }` | resolved media for any supported site |
| `POST` | `/api/profile` | `{ username, cursor, count }` | TikTok profile batch (paginated) |
| `GET` | `/api/proxy?url=&filename=` | — | CORS-safe download stream (`Content-Disposition: attachment`) |
| `POST` | `/api/zip` | `{ urls: [] }` | streaming `.zip` of many files |
| `GET` | `/api/health` | — | `{ ok: true }` |

All API routes are gated by a client token (`X-Client-Token`). The UI is served by the same Worker (self-contained, no separate Pages deploy needed).

## Develop

```bash
# Worker (ES modules in worker/src/)
cd worker && npm install && npm run dev

# Regenerate inlined static assets after editing worker/public/:
python3 scripts/gen-static.py

# Bundle into a single worker.js for API upload:
python3 scripts/bundle.py
```

## Deploy

The Worker is deployed as a single ES module via the Cloudflare Workers Scripts API (multipart form-data, `main_module` metadata). See `scripts/bundle.py`. Or with Wrangler:

```bash
cd worker && npx wrangler deploy
```

## Supported sources

| Platform | What you get |
| --- | --- |
| TikTok | single videos (no watermark), image slides, audio |
| YouTube | up to 4K (direct googlevideo URLs), audio-only |
| Instagram | reels, posts, carousels (public) |
| X / Twitter | videos, images, multi-media tweets |
| Reddit | hosted video, image posts, galleries |
| Pinterest | pins, pin videos |
| Vimeo | progressive mp4 (non-DRM) |
| SoundCloud | audio |
| Twitch | clips |
| Bilibili | DASH video/audio |
| Facebook | public videos |
| Dailymotion | all qualities |
| Streamable | mp4 |
| Any other site | OpenGraph fallback |

## Fair use

Downloads public media for personal, archival, or research use. You are responsible for respecting creator rights and each platform's terms. Don't redistribute content you don't have rights to.

---

Built and maintained by **Mohiuddin Abdul Kadir Dhrubo** · [dhrubobear@gmail.com](mailto:dhrubobear@gmail.com) · [Facebook](https://www.facebook.com/share/1LLhAmRUp2/) · [Instagram](https://www.instagram.com/dhrubo_morse?igsh=aHNsazZyOTY4dWN2)
