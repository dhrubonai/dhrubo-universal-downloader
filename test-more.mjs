// Broader resolver test against real public URLs.
import { resolveTwitter, resolveReddit, resolveVimeo, resolveSoundcloud, resolveTwitch, resolveDailymotion, resolveGeneric } from "./worker/src/resolvers.js";

globalThis.Response = class Response {
  constructor(body, init = {}) { this.body = body; this.status = init.status || 200; this.headers = new Map(Object.entries(init.headers || {})); }
  get ok() { return this.status >= 200 && this.status < 300; }
  async json() { return typeof this.body === "string" ? JSON.parse(this.body) : this.body; }
  async text() { return typeof this.body === "string" ? this.body : String(this.body); }
};

const tests = [
  // X/Twitter — use a known stable popular tweet with video
  { name: "Twitter video", fn: () => resolveTwitter("https://twitter.com/elonmusk/status/1585783234564825088") },
  { name: "Reddit hosted video", fn: () => resolveReddit("https://www.reddit.com/r/funny/comments/1g3xq0/") },
  { name: "Vimeo", fn: () => resolveVimeo("https://vimeo.com/76979871") },
  { name: "SoundCloud", fn: () => resolveSoundcloud("https://soundcloud.com/fkjp/fkj-california-rue-loft-session") },
  { name: "Dailymotion", fn: () => resolveDailymotion("https://www.dailymotion.com/video/x8d1j5w") },
  { name: "Generic (og:image)", fn: () => resolveGeneric("https://example.com") },
];

for (const t of tests) {
  console.log(`\n=== ${t.name} ===`);
  try {
    const r = await t.fn();
    if (r.type === "gallery") {
      console.log(`  gallery: ${r.items?.length} items, site=${r.site}`);
    } else {
      console.log(`  type=${r.type} site=${r.site} title="${r.title?.slice(0,50)}" media=${r.media?.length}`);
      r.media?.slice(0,2).forEach((m,i) => console.log(`   [${i}] ${m.quality} ${m.ext} url=${String(m.url).slice(0,75)}…`));
    }
  } catch (e) {
    console.log(`  ERROR: ${e.message}`);
  }
}
