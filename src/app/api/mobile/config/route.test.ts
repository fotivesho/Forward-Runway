import { afterEach, describe, expect, it, vi } from "vitest";

describe("mobile config", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("gives the public Supabase address and key, nothing else secret", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://x.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "public-anon");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "secret-service");
    const { GET } = await import("./route");
    const res = GET();
    const body = await res.json();
    expect(body).toMatchObject({ supabaseUrl: "https://x.supabase.co", anonKey: "public-anon", schema: "app" });
    expect(JSON.stringify(body)).not.toContain("secret");
  });

  it("says so when sign-in isn't set up", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
    const { GET } = await import("./route");
    expect(GET().status).toBe(503);
  });
});
