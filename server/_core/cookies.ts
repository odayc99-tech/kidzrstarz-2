import type { CookieOptions, Request } from "express";

function isSecureRequest(req: Request) {
  if (req.protocol === "https") return true;

  // Preview terminates TLS upstream while Express may receive plain HTTP.
  // The ingress must supply/overwrite these headers; NODE_ENV is irrelevant.
  const forwardedProto = req.headers["x-forwarded-proto"];
  const firstProto = (Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto)
    ?.split(",")[0]?.trim().toLowerCase();
  if (firstProto === "https") return true;
  if (firstProto === "http") return false;

  const forwarded = req.headers.forwarded;
  const firstForwarded = (Array.isArray(forwarded) ? forwarded[0] : forwarded)
    ?.split(",")[0];
  const proto = firstForwarded?.match(/(?:^|;)\s*proto="?(https?)"?(?:\s*;|\s*$)/i)?.[1];
  return proto?.toLowerCase() === "https";
}

export function getSessionCookieOptions(
  req: Request
): Pick<CookieOptions, "domain" | "httpOnly" | "path" | "sameSite" | "secure"> {
  const secure = isSecureRequest(req);
  return {
    // Host-only cookie: do not share this isolated test session with other apps.
    httpOnly: true,
    path: "/",
    // SameSite=None requires Secure. Use Lax for actual plain-HTTP local access.
    sameSite: secure ? "none" : "lax",
    secure,
  };
}
