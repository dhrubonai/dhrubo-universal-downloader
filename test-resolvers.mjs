// Local test harness — runs the real resolvers against real URLs using Node's fetch.
// Skips Worker-only pieces (ASSETS, Response). We monkey-patch minimal shims.
import { resolveTiktok, resolveYoutube, resolveTwitter, resolveTiktokProfile, detectSite } from "./worker/src/resolvers.js";

const shim = () => {};
globalThis.Response = class Response {
  constructor(body, init = {}) {
    this.body = body;
    this.status = init.status || 200;
    this.headers = new Map(Object.entries(init.headers || {}));
  }
  get ok() { return this.status >= 200 && this.status < 300; }
  async json() { return typeof this.body === "string" ? JSON.parse(this.body) : this.body; }
  async text() { return typeof this.body === "string" ? this.body : String(this.body); }
};

const tests = [
  { name: "TikTok single", fn: () => resolveTiktok("https://www.tiktok.com/@tiktok/video/7106594312292453675") },
  { name: "YouTube single", fn: () => resolveYoutube("https://www.youtube.com/watch?v=dQw4w9WgXcQ") },
  { name: "TikTok profile @tiktok", fn: () => resolveTiktokProfile("tiktok", "0", 5) },
];

for (const t of tests) {
  process.stdout.write(`\n=== ${t.name} ===\n`);
  try {
    const r = await t.fn();
    if (r.type === "profile") {
      console.log(`  type: profile, items: ${r.items.length}, done: ${r.done}, nextCursor: ${r.nextCursor}`);
      if (r.items[0]) console.log(`  sample item: title="${r.items[0].title?.slice(0,40)}", media[0].url=${String(r.items[0].media?.[0]?.url).slice(0,70)}…`);
    } else {
      console.log(`  type: ${r.type}, site: ${r.site}, title: "${r.title?.slice(0,50)}", uploader: ${r.uploader}`);
      console.log(`  media count: ${r.media?.length}`);
      r.media?.forEach((m, i) => console.log(`   [${i}] ${m.quality} ${m.ext} ${m.type} url=${String(m.url).slice(0,80)}…`));
    }
  } catch (e) {
    console.log(`  ERROR: ${e.message}`);
  }
}
