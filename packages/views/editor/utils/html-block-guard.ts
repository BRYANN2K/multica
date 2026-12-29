/**
 * What a ```html block may load: nothing. Scripts and styles run when they are
 * written in the page, images and fonts when their bytes are in it. The
 * sandbox already keeps the page away from the app; this keeps it off the
 * network, so a page can neither fetch nor send anything.
 */
const POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' data: blob:",
  "worker-src blob:",
  "style-src 'unsafe-inline' data:",
  "img-src data: blob:",
  "media-src data: blob:",
  "font-src data:",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

/**
 * The policy, and a listener that swaps an image the policy refused for
 * `blockedImage`. One line, in front of the author's markup: see the bridge.
 */
export function htmlBlockGuard(blockedImage: string): string {
  const swap = [
    "(function(){",
    `var P=${JSON.stringify(blockedImage)};`,
    "window.addEventListener('error',function(e){var t=e.target;",
    "if(!t||t.tagName!=='IMG'||t.src===P)return;",
    "t.removeAttribute('srcset');t.src=P},true)",
    "})();",
  ].join("");
  return `<meta http-equiv="Content-Security-Policy" content="${POLICY}"><script>${swap}</script>`;
}
