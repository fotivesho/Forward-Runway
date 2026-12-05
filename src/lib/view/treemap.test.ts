import { describe, expect, it } from "vitest";
import { squarify } from "./treemap";

describe("squarify", () => {
  it("fills the box with areas that match the values", () => {
    const items = [{ value: 6 }, { value: 6 }, { value: 4 }, { value: 3 }, { value: 2 }, { value: 2 }, { value: 1 }];
    const tiles = squarify(items, 6, 4);
    expect(tiles).toHaveLength(7);
    const area = tiles.reduce((t, r) => t + r.w * r.h, 0);
    expect(area).toBeCloseTo(100 * 100, 3);
    for (const t of tiles) {
      expect((t.w * t.h) / (100 * 100)).toBeCloseTo(t.item.value / 24, 5);
      expect(t.x + t.w).toBeLessThanOrEqual(100.0001);
      expect(t.y + t.h).toBeLessThanOrEqual(100.0001);
    }
  });

  it("leaves out empty items", () => {
    expect(squarify([{ value: 0 }, { value: 5 }], 1, 1)).toHaveLength(1);
    expect(squarify([], 1, 1)).toEqual([]);
  });
});
