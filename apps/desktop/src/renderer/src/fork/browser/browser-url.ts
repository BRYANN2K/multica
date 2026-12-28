/** Hosts served without a certificate: this machine and private addresses. */
const LOCAL_HOST = /^(localhost|[\w-]+\.localhost|127(\.\d+){3}|0\.0\.0\.0|10(\.\d+){3}|192\.168(\.\d+){2}|172\.(1[6-9]|2\d|3[01])(\.\d+){2}|\[[\da-f:]+\]|[\w-]+\.local)$/i;

export const isLocalHost = (host: string): boolean => LOCAL_HOST.test(host);

/** What someone types in an address bar, as a web address. Null when it is not one. */
export function parseAddress(raw: string): string | null {
  const text = raw.trim();
  if (!text || /\s/.test(text)) return null;
  // A bare port is the dev server on it.
  const port = text.match(/^:?(\d{2,5})(\/.*)?$/);
  if (port) return parseAddress(`localhost:${port[1]}${port[2] ?? ""}`);

  if (/^https?:\/\//i.test(text)) return toUrl(text);
  if (/^[a-z][a-z\d+.-]*:(?!\d)/i.test(text)) return null;
  const host = text.match(/^(\[[^\]]+\]|[^/:?#]+)/)?.[1] ?? "";
  if (LOCAL_HOST.test(host)) return toUrl(`http://${text}`);
  return host.includes(".") ? toUrl(`https://${text}`) : null;
}

function toUrl(text: string): string | null {
  try {
    const url = new URL(text);
    if (url.hostname === "0.0.0.0") url.hostname = "localhost";
    return url.hostname ? url.href : null;
  } catch {
    return null;
  }
}

/** An address as shown when it is not being edited. */
export function shortAddress(url: string): string {
  return url.replace(/^https?:\/\//, "").replace(/\/$/, "");
}
