// Server-to-server API-key guard: compares the x-api-key header with an env secret in constant time.
import { createHash, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

// Hash both sides so the comparison is constant time regardless of key length.
function sameKey(provided: string, expected: string): boolean {
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/**
 * Reject with 401 unless `x-api-key` equals `process.env[envVar]`. An unset secret
 * rejects every request (fails closed). Must run before any other work on the request.
 */
export function requirePartnerApiKey(envVar: string) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const expected = process.env[envVar] ?? "";
    const provided = req.headers["x-api-key"];
    if (!expected || typeof provided !== "string" || !sameKey(provided, expected)) {
      res.status(401).json({ error: "Not authenticated" });
      return;
    }
    next();
  };
}
