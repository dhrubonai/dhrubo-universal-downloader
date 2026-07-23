/* YouTube signature decipherer — runs in the browser (full JS engine).
   Fetches base.js, extracts the sig + n transform functions, runs them via
   new Function(). Survives YouTube player rotations without a redeploy. */
const YT = (() => {
  let cache = null;
  const parseQ = (qs) => {
    const o = {};
    for (const p of qs.split("&")) {
      const i = p.indexOf("=");
      if (i !== -1) o[decodeURIComponent(p.slice(0, i))] = decodeURIComponent(p.slice(i + 1));
    }
    return o;
  };
  const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const balanced = (s, start) => {
    if (s[start] !== "{") return null;
    let d = 0, inS = false, esc = false;
    for (let i = start; i < s.length; i++) {
      const c = s[i];
      if (inS) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inS = false; }
      else { if (c === '"') inS = true; else if (c === "{") d++; else if (c === "}") { d--; if (d === 0) return s.slice(start, i + 1); } }
    }
    return null;
  };
  async function getPlayer(url) {
    if (cache && cache.url === url) return cache;
    const res = await fetch(url, { credentials: "omit" });
    const js = await res.text();
    cache = { url, js, ...extractPlayer(js) };
    return cache;
  }
  function extractPlayer(js) {
    const sigRefs = [
      /\b(?:[a-zA-Z0-9_$]+)&&\((?:[a-zA-Z0-9_$]+)=([a-zA-Z0-9_$]{2,})\(decodeURIComponent\(/,
      /\bm=([a-zA-Z0-9_$]{2,})\(decodeURIComponent\(h\.s\)\)/,
      /\bc&&\(c=([a-zA-Z0-9_$]{2,})\(decodeURIComponent\(c\.s\)\)/,
      /"signature",([a-zA-Z0-9_$]{2,})\(/,
    ];
    let sigName = null;
    for (const re of sigRefs) { const m = js.match(re); if (m) { sigName = m[1]; break; } }
    let helperObj = "", helperName = null;
    if (sigName) {
      const sb = js.match(new RegExp(escRe(sigName) + "=function\\(a\\)\\{a=a\\.split\\(\"\"\\);[\\s\\S]*?return a\\.join\\(\"\"\\)\\}"));
      if (sb) {
        const calls = [...sb[0].matchAll(/([a-zA-Z0-9_$]+)\.([a-zA-Z0-9_$]+)\(/g)];
        if (calls.length) helperName = calls[0][1];
      }
      if (helperName) {
        const ho = js.match(new RegExp("var " + escRe(helperName) + "=\\{[\\s\\S]*?\\};"));
        if (ho) helperObj = ho[0];
      }
    }
    const nsigRefs = [
      /\b&&\([a-zA-Z0-9_$]+=([a-zA-Z0-9_$]{2,})\([a-zA-Z0-9_$]+\),[a-zA-Z0-9_$]+\.set\("n"/,
      /\b[c]\s*&&\s*\(c=([a-zA-Z0-9_$]{2,})\(c\)\)/,
      /"nsig",\s*([a-zA-Z0-9_$]{2,})\(/,
    ];
    let nsigName = null;
    for (const re of nsigRefs) { const m = js.match(re); if (m) { nsigName = m[1]; break; } }
    let nsigInline = null;
    if (!nsigName) {
      const arr = js.match(/var\s+([a-zA-Z0-9_$]+)=\[(function\(a\)\{[\s\S]{200,1600}?return [a-z]+\.join\(""\)\}))\];/);
      if (arr) { nsigName = "__inline_nsig"; nsigInline = arr[2]; }
    }
    return { sigName, helperObj, nsigName, nsigInline };
  }
  function makeRunner(player, kind) {
    const name = kind === "sig" ? player.sigName : player.nsigName;
    if (!name) return null;
    let fnSrc;
    if (kind === "nsig" && player.nsigInline) fnSrc = player.nsigInline;
    else {
      const re = new RegExp(escRe(name) + "=function\\(a\\)\\{[\\s\\S]*?return [a-zA-Z0-9_$]+\\.join\\(\"\"\\)\\}");
      const m = player.js.match(re);
      if (!m) return null;
      fnSrc = m[0];
    }
    const pre = kind === "sig" ? player.helperObj + "\n" : "";
    const callName = kind === "nsig" && player.nsigInline ? "__inline_nsig" : name;
    const code = `${pre}var ${fnSrc}; return ${callName}(input);`;
    try { return new Function("input", code); } catch { return null; }
  }
  async function decipher(fmt, playerJsUrl) {
    if (fmt.url && !/[?&]n=([a-zA-Z0-9_-]{10,})/.test(fmt.url)) return fmt.url;
    const player = await getPlayer(playerJsUrl);
    let base = fmt.url;
    if (!base && fmt.signatureCipher) {
      const p = parseQ(fmt.signatureCipher);
      const sigRun = makeRunner(player, "sig");
      if (!sigRun) throw new Error("could not build signature decipher");
      const sig = sigRun(p.s);
      base = `${p.url}&${p.sp || "sig"}=${encodeURIComponent(sig)}`;
    }
    if (!base) throw new Error("no URL to decipher");
    if (/[?&]n=([a-zA-Z0-9_-]{10,})/.test(base)) {
      const u = new URL(base);
      const n = u.searchParams.get("n");
      const nRun = makeRunner(player, "nsig");
      if (nRun && n) { try { u.searchParams.set("n", nRun(n)); base = u.toString(); } catch {} }
    }
    return base;
  }
  return { decipher, needsCipher: (r) => !!(r.youtube && r.youtube.needsCipher) };
})();
