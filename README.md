# Dhrubo's Universal Downloader

A clean, edge-native media downloader. Paste a link from **TikTok, YouTube, Instagram, X/Twitter, Reddit, Pinterest, Vimeo, SoundCloud, Twitch, Bilibili, Facebook, Dailymotion, Streamable**, and **1000+ more sites** via an OpenGraph fallback. No ads, no watermarks, no servers to warm.

Runs entirely on **Cloudflare Workers + Pages** — no external downloader binaries, no third-party paid APIs.

## Architecture

```
┌──────────────┐   paste URL    ┌──────────────┐  resolve    ┌─────────────────┐
│  Cloudflare  │ ─────────────▶ │  Cloudflare  │ ──────────▶ │  Source platform │
│    Pages     │                │   Worker     │             │  (TikTok/YT/…)   │
│  React UI    │ ◀───────────── │  API + ZIP   │ ◀────────── │  direct media    │
└──────────────┘  video / zip   └──────────────┘  bytes      └─────────────────┘
```

- **`/worker`** — a Cloudflare Worker that resolves media URLs natively per site and streams them back. Endpoints:
  - `POST /api/resolve` `{ url }` → resolved media for any supported site
  - `POST /api/profile` `{ username, cursor, count }` → TikTok profile batch (paginated)
  - `GET  /api/proxy?url=&filename=` → CORS-safe download stream with `Content-Disposition: attachment`
  - `POST /api/zip` `{ urls: [] }` → a streaming `.zip` of many files (used for profile batches)
  - `GET  /api/health`
- **`/pages`** — a Vite + React frontend. Editorial design (Fraunces + Space Grotesk), fully responsive, dark-mode aware.

The Worker has its **own resolver logic per site** (not a thin proxy to someone else's API), so the service is self-contained and won't break when a third-party downloader changes their auth.

## Supported sources

| Platform | What you get |
| --- | --- |
| TikTok | single videos, image slides, audio, **whole profiles as ZIP** |
| YouTube | up to 4K progressive + adaptive formats, audio-only |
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
| Any other site | OpenGraph `og:video` / `og:audio` / `og:image` fallback |

## Develop

```bash
# Worker
cd worker && npm install && npm run dev

# Pages
cd pages && npm install && npm run dev
```

## Deploy

```bash
# Worker (serves the API and the built Pages assets via the [assets] binding)
cd pages && npm run build
cd ../worker && npx wrangler deploy

# Or deploy Pages separately and point VITE_API_BASE at the Worker URL.
```

## Fair use

Downloads public media for personal, archival, or research use. You are responsible for respecting creator rights and each platform's terms. Don't redistribute content you don't have rights to.

---

Built and maintained by **Mohiuddin Abdul Kadir Dhrubo** · [dhrubobear@gmail.com](mailto:dhrubobear@gmail.com)
