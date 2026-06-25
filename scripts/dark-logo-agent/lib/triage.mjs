// Transform-aware triage.
//
// A logo only needs the agent's attention if it's STILL illegible after the live
// API's built-in dark transform runs. The API (src/lib/logo-render.ts) auto-recolors
// single-color, all-dark logos to white at serve time — so those are already fine and
// must NOT be re-fixed. We replicate that exact transform here, then only flag logos
// the transform can't rescue (colors hidden in <defs>, multi-tone, multi-color,
// currentColor, etc.). This is what keeps the agent strictly complementary to the
// existing auto-flip instead of duplicating it (which produced the rev_ai false positive).

const DARK_MODE_COLOR = "#ffffff";
const COLOR_VALUE = `#[0-9a-f]{3,8}|rgb\\(\\s*[\\d.\\s%,]+\\)|rgba\\(\\s*[\\d.\\s%,]+\\)|black|white`;
const REF = new RegExp(`(fill|stroke)(\\s*=\\s*["']|\\s*:\\s*)(${COLOR_VALUE})\\b`, "gi");
const STYLE = new RegExp(`(fill|stroke)(\\s*:\\s*)(${COLOR_VALUE})(\\s*!important)?`, "gi");

function parseSvgColor(color) {
  const c = color.trim().toLowerCase();
  if (c === "black") return { r: 0, g: 0, b: 0 };
  if (c === "white") return { r: 255, g: 255, b: 255 };
  if (c.startsWith("#")) {
    const hex = c.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const [r, g, b] = hex.slice(0, 3).split("").map((v) => v + v);
      return { r: parseInt(r, 16), g: parseInt(g, 16), b: parseInt(b, 16) };
    }
    if (hex.length === 6 || hex.length === 8)
      return { r: parseInt(hex.slice(0, 2), 16), g: parseInt(hex.slice(2, 4), 16), b: parseInt(hex.slice(4, 6), 16) };
  }
  const m = c.match(/rgba?\(([^)]+)\)/i);
  if (!m) return null;
  const [r, g, b] = m[1].split(",").slice(0, 3).map((p) => {
    const v = p.trim();
    return v.endsWith("%") ? Math.round((parseFloat(v) / 100) * 255) : parseFloat(v);
  });
  if ([r, g, b].some(Number.isNaN)) return null;
  return { r, g, b };
}
function isDarkColor(color) {
  const rgb = parseSvgColor(color);
  if (!rgb) return false;
  const lin = (c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4); };
  return 0.2126 * lin(rgb.r) + 0.7152 * lin(rgb.g) + 0.0722 * lin(rgb.b) < 0.1;
}
const stripDefs = (svg) => svg.replace(/<defs[\s\S]*?<\/defs>/gi, "");

// Faithful port of the live API's transformSvgForDarkTheme. Returns the recolored SVG
// (white) when the auto-flip applies, or null when it doesn't (so the raw asset is served).
export function darkTransform(svgContent) {
  if (/<(linearGradient|radialGradient)\b/i.test(svgContent)) return null;
  const visible = stripDefs(svgContent);
  const attr = [...visible.matchAll(REF)].map((m) => m[3].toLowerCase());
  const style = [...visible.matchAll(STYLE)].map((m) => m[3].toLowerCase());
  const all = [...attr, ...style];
  if (!all.length) return null;
  const key = (c) => { const rgb = parseSvgColor(c); return rgb ? `${rgb.r},${rgb.g},${rgb.b}` : c; };
  const unique = new Set(all.map(key));
  if (!all.every(isDarkColor) || unique.size > 1) return null;
  let out = svgContent.replace(REF, (m, a, sep, color) => (isDarkColor(color) ? `${a}${sep}${DARK_MODE_COLOR}` : m));
  out = out.replace(STYLE, (m, a, sep, color, imp) => (isDarkColor(color) ? `${a}${sep}${DARK_MODE_COLOR}${imp || ""}` : m));
  return out;
}

// Does this logo need a real dark variant? Only if the live transform can't already
// make it legible. Judges the SERVED output, not the raw file.
export function isBrokenOnDark(svg) {
  if (darkTransform(svg) !== null) return false; // auto-flip already whitens it -> fine

  // Transform doesn't apply -> the raw asset is what gets served. Is it dark/illegible?
  if (/<(linear|radial)gradient/i.test(svg)) return false; // colorful gradient
  const usesCurrent = /currentcolor/i.test(svg);
  const colors = [];
  for (const m of svg.matchAll(/(?:fill|stroke)\s*=\s*["']([^"']+)["']/gi)) colors.push(m[1]);
  for (const m of svg.matchAll(/(?:fill|stroke)\s*:\s*([^;}"']+)/gi)) colors.push(m[1]);
  const rgbs = colors.map((c) => parseSvgColor(c.trim().toLowerCase())).filter(Boolean);
  if (!rgbs.length && !usesCurrent) return true; // no detectable color -> suspicious
  if (usesCurrent && !rgbs.length) return true;  // currentColor -> renders dark by default

  // Visibility on a near-black background tracks the BRIGHTEST CHANNEL, not weighted
  // luminance. Saturated blue/purple/red are vivid on dark even though their relative
  // luminance is low (luminance weights blue at only 7%). So a color is "visible on dark"
  // if any RGB channel is bright enough — regardless of saturation. A logo is broken only
  // when NO color clears that bar (i.e., everything is near-black / dark grey).
  const VISIBLE_CHANNEL = 110;
  const hasVisibleColor = rgbs.some((c) => Math.max(c.r, c.g, c.b) >= VISIBLE_CHANNEL);
  return !hasVisibleColor;
}
