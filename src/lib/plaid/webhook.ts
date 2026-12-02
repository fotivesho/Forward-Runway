import "server-only";
import { createHash, createPublicKey, verify } from "node:crypto";
import { bankApi } from "./client";

const b64url = (s: string) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64");

/**
 * Checks a webhook really came from Plaid: the Plaid-Verification header is a signed token (ES256)
 * whose key comes from Plaid, issued in the last 5 minutes, carrying the SHA-256 of this exact body.
 */
export async function verifyPlaidWebhook(token: string | null, body: string): Promise<boolean> {
  if (!token) return false;
  const [h, p, sig] = token.split(".");
  if (!h || !p || !sig) return false;
  let header: { alg?: string; kid?: string };
  let payload: { iat?: number; request_body_sha256?: string };
  try {
    header = JSON.parse(b64url(h).toString("utf8"));
    payload = JSON.parse(b64url(p).toString("utf8"));
  } catch {
    return false;
  }
  if (header.alg !== "ES256" || !header.kid) return false;
  if (!payload.iat || Math.abs(Date.now() / 1000 - payload.iat) > 5 * 60) return false;
  const jwk = await bankApi()?.webhookKey?.(header.kid);
  if (!jwk) return false;
  try {
    const key = createPublicKey({ key: jwk as never, format: "jwk" });
    const ok = verify("sha256", Buffer.from(`${h}.${p}`), { key, dsaEncoding: "ieee-p1363" }, b64url(sig));
    if (!ok) return false;
  } catch {
    return false;
  }
  return createHash("sha256").update(body).digest("hex") === payload.request_body_sha256;
}
