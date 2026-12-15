/**
 * SVG sanitizer for uploaded logos (ТЗ FR-3: "SVG очищается от скриптов").
 * Removes script elements, event handler attributes, and javascript: URLs —
 * the three ways an SVG can execute code in a browser. The file is still
 * served from /public, so sanitizing at upload time is the only gate.
 */

// <script>…</script> including its content.
const SCRIPT_BLOCK = /<script[\s\S]*?<\/script\s*>/gi;
// Self-closing or empty <script/> tags.
const SCRIPT_SELF_CLOSING = /<script\b[^>]*\/?\s*>/gi;
// onload=, onclick=, … attributes (quoted or not).
const EVENT_ATTR = /\s+on[a-z]+\s*=\s*(".*?"|'.*?'|[^\s>]+)/gi;
// href="javascript:…", xlink:href="javascript:…", and src variants.
const JS_URL = /\s(xlink:href|href|src)\s*=\s*("|')\s*javascript:[^"']*\2/gi;

export function sanitizeSvg(svg: string): string {
  return svg.replace(SCRIPT_BLOCK, "").replace(SCRIPT_SELF_CLOSING, "").replace(EVENT_ATTR, "").replace(JS_URL, "");
}
