import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { tokenVerified, twoStep } from "./two-step";

const jwt = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;

describe("two-step sign-in", () => {
  it("reads the app token's level", () => {
    expect(tokenVerified(jwt({ aal: "aal2" }))).toBe(true);
    expect(tokenVerified(jwt({ aal: "aal1" }))).toBe(false);
    expect(tokenVerified(jwt({}))).toBe(false);
    expect(tokenVerified("not-a-token")).toBe(false);
  });

  it("is verified only once the code has been given", async () => {
    const client = (currentLevel: string, nextLevel: string) =>
      ({ auth: { mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel, nextLevel } }) } } }) as never;
    expect(await twoStep(client("aal1", "aal1"))).toEqual({ on: false, verified: false });
    expect(await twoStep(client("aal1", "aal2"))).toEqual({ on: true, verified: false });
    expect(await twoStep(client("aal2", "aal2"))).toEqual({ on: true, verified: true });
  });
});
