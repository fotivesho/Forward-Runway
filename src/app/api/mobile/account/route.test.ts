import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

describe("mobile delete account", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("needs a signed-in app", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://x.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "public-anon");
    const { DELETE } = await import("./route");
    const res = await DELETE(new Request("https://site/api/mobile/account", { method: "DELETE" }));
    expect(res.status).toBe(401);
  });

  it("needs the typed confirmation", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://x.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "public-anon");
    const { DELETE } = await import("./route");
    const res = await DELETE(new Request("https://site/api/mobile/account", { method: "DELETE", headers: { authorization: "Bearer t" }, body: JSON.stringify({ confirm: "yes" }) }));
    expect(res.status).toBe(400);
  });
});
