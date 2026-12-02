import { describe, expect, it, vi } from "vitest";
import { createHash, generateKeyPairSync, sign } from "node:crypto";

vi.mock("server-only", () => ({}));
const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const jwk = publicKey.export({ format: "jwk" });
vi.mock("./client", () => ({ bankApi: () => ({ webhookKey: async (kid: string) => (kid === "k1" ? jwk : null) }) }));

const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function token(body: string, opts: { kid?: string; iat?: number; bodyHash?: string } = {}) {
  const h = b64(JSON.stringify({ alg: "ES256", kid: opts.kid ?? "k1", typ: "JWT" }));
  const p = b64(JSON.stringify({ iat: opts.iat ?? Math.floor(Date.now() / 1000), request_body_sha256: opts.bodyHash ?? createHash("sha256").update(body).digest("hex") }));
  const s = sign("sha256", Buffer.from(`${h}.${p}`), { key: privateKey, dsaEncoding: "ieee-p1363" });
  return `${h}.${p}.${b64(s)}`;
}

describe("Plaid webhook check", async () => {
  const { verifyPlaidWebhook } = await import("./webhook");
  const body = JSON.stringify({ webhook_type: "TRANSACTIONS", webhook_code: "SYNC_UPDATES_AVAILABLE", item_id: "item-1" });
  it("accepts a real one", async () => expect(await verifyPlaidWebhook(token(body), body)).toBe(true));
  it("refuses a changed body", async () => expect(await verifyPlaidWebhook(token(body), body.replace("item-1", "item-2"))).toBe(false));
  it("refuses an old one", async () => expect(await verifyPlaidWebhook(token(body, { iat: Math.floor(Date.now() / 1000) - 3600 }), body)).toBe(false));
  it("refuses an unknown key", async () => expect(await verifyPlaidWebhook(token(body, { kid: "nope" }), body)).toBe(false));
  it("refuses no signature", async () => expect(await verifyPlaidWebhook(null, body)).toBe(false));
});
