// Client-side YouTube signature decipherer.
// YouTube ciphers stream URLs with a "signature" (s -> transformed via a function
// extracted from base.js) and an "n" throttling parameter (also a base.js function).
// We fetch base.js, extract both functions, re-emit them as standalone JS, and run
// them with new Function(). The browser's full JS engine is the right place for this
// (Workers can't eval/Function). This survives player rotations without a redeploy.

let _playerCache = null; // { url, js, sigName, nsigName, helperObj, globalArr }

function parseQuery(qs) {
  const out = {};
  for (const part of qs.split("&")) {
    const i = part.indexOf("=");
    if (i === -1) continue;
    out[decodeURIComponent(part.slice(0, i))] = decodeURIComponent(part.slice(i + 1));
  }
  return out;
}

async function getPlayer(url) {
  if (_playerCache && _playerCache.url === url) return _playerCache;
  const res = await fetch(url, { credentials: "omit" });
  const js = await res.text();
  const player = extractPlayer(js);
  _playerCache = { url, js, ...player };
  return _playerCache;
}

// Extract the signature decipher function and the n-transform function from base.js.
function extractPlayer(js) {
  // --- signature (s) function ---
  // Matches: var X={...}; ... <sigName>=function(a){a=a.split("");...;return a.join("")};
  // The sig function name is referenced in patterns like:
  //   &&(X=sigName(decodeURIComponent(c.s)))
  //   m=sigName(decodeURIComponent(h.s))
  const sigRefPatterns = [
    /\b(?:[a-zA-Z0-9_$]+)&&\((?:[a-zA-Z0-9_$]+)=([a-zA-Z0-9_$]{2,})\(decodeURIComponent\(/,
    /\bm=([a-zA-Z0-9_$]{2,})\(decodeURIComponent\(h\.s\)\)/,
    /\bc&&\(c=([a-zA-Z0-9_$]{2,})\(decodeURIComponent\(c\.s\)\)/,
    /"signature",([a-zA-Z0-9_$]{2,})\(/,
  ];
  let sigName = null;
  for (const re of sigRefPatterns) {
    const m = js.match(re);
    if (m) {
      sigName = m[1];
      break;
    }
  }

  // Helper object the sig function calls (e.g. var qa={reverse:function(){...}, ...};)
  let helperObj = "";
  let helperName = null;
  if (sigName) {
    // The sig function body: <sigName>=function(a){...}
    const sigBodyRe = new RegExp(
      sigName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") +
        "=function\\(a\\)\\{a=a\\.split\\(\"\"\\);[\\s\\S]*?return a\\.join\\(\"\"\\)\\}"
    );
    const sb = js.match(sigBodyRe);
    if (sb) {
      // Find helper object calls like qa.mb(38) inside the body.
      const helperCalls = [...sb[0].matchAll(/([a-zA-Z0-9_$]+)\.([a-zA-Z0-9_$]+)\(/g)];
      if (helperCalls.length) {
        helperName = helperCalls[0][1];
      }
    }
    if (helperName) {
      const hoRe = new RegExp(
        "var " + helperName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "=\\{[\\s\\S]*?\\};"
      );
      const ho = js.match(hoRe);
      if (ho) helperObj = ho[0];
    }
  }

  // --- n transform function ---
  // Pattern: var b=[function(a){...}];  referenced via b[0](n) in the player.
  // NewPipe patterns: &&(b=a.get("n"))&&(b=nsigName(b))  -> but obfuscated as Q-arrays.
  // Robust: find `function(a){var b=a.split("")...return b.join("")}` referenced in a
  // single-element dispatch array. We approximate with the common 2025/2026 patterns.
  const nsigRefPatterns = [
    /\b&&\([a-zA-Z0-9_$]+=([a-zA-Z0-9_$]{2,})\(([a-zA-Z0-9_$]+)\),[a-zA-Z0-9_$]+\.set\("n",[a-zA-Z0-9_$]+\)\)/,
    /\b[c]\s*&&\s*\(c=([a-zA-Z0-9_$]{2,})\(c\)\)/,
    /"nsig",\s*([a-zA-Z0-9_$]{2,})\(/,
  ];
  let nsigName = null;
  for (const re of nsigRefPatterns) {
    const m = js.match(re);
    if (m) {
      nsigName = m[1];
      break;
    }
  }
  // Fallback: find the dispatch-array pattern `var XYZ=[FN];` where FN is a long function.
  if (!nsigName) {
    const arrMatch = js.match(/var\s+([a-zA-Z0-9_$]+)=\[(function\(a\)\{[\s\S]{200,1600}?return [a-z]+\.join\(""\)\}))\];/);
    if (arrMatch) {
      nsigName = "__inline_nsig";
      return {
        sigName,
        helperObj,
        nsigName,
        nsigInline: arrMatch[2],
      };
    }
  }

  return { sigName, helperObj, nsigName };
}

function makeSigRunner(player) {
  if (!player.sigName) return null;
  const body = player.helperObj + "\n";
  // Find the sig function source in the cached js.
  const re = new RegExp(
    player.sigName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") +
      "=function\\(a\\)\\{[\\s\\S]*?return a\\.join\\(\"\"\\)\\}"
  );
  const m = player.js.match(re);
  if (!m) return null;
  const fnSrc = m[0];
  const code = `${body}var ${fnSrc}; return ${player.sigName}(input);`;
  try {
    return new Function("input", code);
  } catch {
    return null;
  }
}

function makeNsigRunner(player) {
  let fnSrc;
  if (player.nsigInline) {
    fnSrc = player.nsigInline;
  } else if (player.nsigName) {
    const re = new RegExp(
      player.nsigName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") +
        "=function\\(a\\)\\{[\\s\\S]*?return [a-zA-Z0-9_$]+\\.join\\(\"\"\\)\\}"
    );
    const m = player.js.match(re);
    if (!m) return null;
    fnSrc = m[0];
  } else {
    return null;
  }
  const code = `var ${fnSrc}; return ${player.nsigInline ? "__inline_nsig" : player.nsigName}(input);`;
  try {
    return new Function("input", code);
  } catch {
    return null;
  }
}

// Decipher a single format's url/signatureCipher + n param.
export async function decipherFormat(fmt, playerJsUrl) {
  if (fmt.url && !needsNDecipher(fmt.url)) return fmt.url;
  const player = await getPlayer(playerJsUrl);
  let base = fmt.url;
  if (!base && fmt.signatureCipher) {
    const p = parseQuery(fmt.signatureCipher);
    const sigRunner = makeSigRunner(player);
    if (!sigRunner) throw new Error("Could not build signature decipher");
    const sig = sigRunner(p.s);
    base = `${p.url}&${p.sp || "sig"}=${encodeURIComponent(sig)}`;
  }
  if (!base) throw new Error("No URL to decipher");
  // n param transform
  if (needsNDecipher(base)) {
    const u = new URL(base);
    const n = u.searchParams.get("n");
    const nsigRunner = makeNsigRunner(player);
    if (nsigRunner && n) {
      try {
        const nn = nsigRunner(n);
        u.searchParams.set("n", nn);
        base = u.toString();
      } catch {
        // leave n as-is; URL may still work but throttled
      }
    }
  }
  return base;
}

function needsNDecipher(url) {
  return /[?&]n=([a-zA-Z0-9_-]{10,})/.test(url);
}

// Test helper used by the UI to know if YouTube formats need deciphering.
export function youtubeNeedsCipher(result) {
  return !!(result.youtube && result.youtube.needsCipher);
}
