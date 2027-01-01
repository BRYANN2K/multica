/**
 * Origin and route allow-list for a project's design canvas.
 *
 * Every request from the desktop main process to a design canvas goes through
 * these checks: HTTPS everywhere, HTTP allowed only on loopback hosts, and
 * strictly limited to the project's own canvas origin and the routes we use.
 */
import { normalizeCanvasUrl } from "./index";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

const ID_SEGMENT = /^[A-Za-z0-9_-]+$/;

/** True when `hostname` is a loopback address where plain HTTP is permitted. */
export function isLocalhostHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.toLowerCase());
}

/**
 * True when `value` is an http(s) URL whose origin is safe to embed and send
 * authenticated session requests to: HTTPS anywhere, or HTTP on localhost only.
 */
export function isAllowedCanvasOrigin(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  if (url.protocol === "https:") return true;
  if (url.protocol === "http:") return isLocalhostHost(url.hostname);
  return false;
}

/** The canonical origin of an allowed canvas URL (`origin/c/<id>`), else null. */
export function canvasOriginOf(value: string): string | null {
  const normalized = normalizeCanvasUrl(value);
  if (!normalized || !isAllowedCanvasOrigin(normalized)) return null;
  return new URL(normalized).origin;
}

/**
 * Routes the main-process canvas client is permitted to call. Anything else
 * (auth mutation endpoints, frame deletes, arbitrary paths, path traversal) is
 * refused before a network request is ever built.
 */
export function isCanvasAllowlistedRoute(method: string, pathname: string): boolean {
  const upper = method.toUpperCase();
  if (!pathname.startsWith("/") || pathname.includes("..") || pathname.includes("\\")) {
    return false;
  }
  const lower = pathname.toLowerCase();
  if (lower.includes("%2e") || lower.includes("%2f") || lower.includes("%5c") || pathname.includes("//")) {
    return false;
  }

  if (upper === "GET") {
    if (pathname === "/api/me" || pathname === "/api/canvases") return true;
    const canvasMatch = /^\/api\/canvases\/([A-Za-z0-9_-]+)$/.exec(pathname);
    if (canvasMatch && ID_SEGMENT.test(canvasMatch[1]!)) return true;
    const frameMatch = /^\/api\/frames\/([A-Za-z0-9_-]+)$/.exec(pathname);
    if (frameMatch && ID_SEGMENT.test(frameMatch[1]!)) return true;
    const imageMatch = /^\/i\/([A-Za-z0-9_-]+)\.(jpg|png)$/.exec(pathname);
    if (imageMatch && ID_SEGMENT.test(imageMatch[1]!)) return true;
    return false;
  }

  if (upper === "PUT") {
    const approvalMatch = /^\/api\/frames\/([A-Za-z0-9_-]+)\/approval$/.exec(pathname);
    return Boolean(approvalMatch && ID_SEGMENT.test(approvalMatch[1]!));
  }

  return false;
}

export type CanvasRequestValidation =
  | { ok: true; url: string; origin: string }
  | { ok: false; reason: "invalid-canvas-url" | "insecure-origin" | "wrong-origin" | "route-not-allowed" };

/**
 * Validates that a request stays strictly on the project's canvas origin, uses
 * an allowed scheme (HTTPS outside localhost), and targets an allow-listed route.
 */
export function validateCanvasRequestUrl(
  projectCanvasUrl: string,
  method: string,
  requestTarget: string,
): CanvasRequestValidation {
  const normalized = normalizeCanvasUrl(projectCanvasUrl);
  if (!normalized) return { ok: false, reason: "invalid-canvas-url" };
  if (!isAllowedCanvasOrigin(normalized)) return { ok: false, reason: "insecure-origin" };
  const origin = new URL(normalized).origin;

  const trimmed = requestTarget.trim();
  // Reject protocol-relative targets like `//other.example.com/api/me`.
  if (trimmed.startsWith("//")) return { ok: false, reason: "wrong-origin" };

  let resolved: URL;
  try {
    resolved = new URL(trimmed, origin);
  } catch {
    return { ok: false, reason: "route-not-allowed" };
  }
  if (resolved.origin !== origin) return { ok: false, reason: "wrong-origin" };
  if (resolved.username || resolved.password) return { ok: false, reason: "wrong-origin" };
  if (!isCanvasAllowlistedRoute(method, resolved.pathname)) {
    return { ok: false, reason: "route-not-allowed" };
  }
  return { ok: true, url: resolved.toString(), origin };
}
