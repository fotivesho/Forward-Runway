import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

describe("reading every row", () => {
  it("keeps asking past the database's 1,000-row pages, up to the cap", async () => {
    const { paged } = await import("./load");
    const all = Array.from({ length: 2_345 }, (_, i) => ({ id: i }));
    // A database that hands out at most 1,000 rows, however many are asked for.
    const page = vi.fn(async (a: number, b: number) => ({ data: all.slice(a, Math.min(b + 1, a + 1000)), error: null }));
    expect((await paged(page)).data).toHaveLength(2_345);
    expect((await paged(page, 1_500)).data.map((r) => r.id)).toEqual(all.slice(0, 1_500).map((r) => r.id));
  });

  it("also copes with a database that hands out fewer rows than asked", async () => {
    const { paged } = await import("./load");
    const all = Array.from({ length: 1_200 }, (_, i) => ({ id: i }));
    const page = async (a: number) => ({ data: all.slice(a, a + 250), error: null });
    expect((await paged(page)).data).toHaveLength(1_200);
  });
});
