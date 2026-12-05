/** A rectangle in percent of the box it sits in. */
export type Tile<T> = { item: T; x: number; y: number; w: number; h: number };

/**
 * Squarified treemap: lays items out in a w×h box so each one's area matches its value and the
 * tiles stay as close to square as they can. Returns positions in percent (0–100) of the box.
 */
export function squarify<T extends { value: number }>(items: T[], w: number, h: number): Array<Tile<T>> {
  const list = items.filter((i) => i.value > 0).sort((a, b) => b.value - a.value);
  const total = list.reduce((t, i) => t + i.value, 0);
  if (!total || w <= 0 || h <= 0) return [];
  const scale = (w * h) / total;
  const out: Array<Tile<T>> = [];
  let x = 0, y = 0, cw = w, ch = h;
  let row: T[] = [];
  const worst = (r: T[], side: number) => {
    const areas = r.map((i) => i.value * scale);
    const s = areas.reduce((t, a) => t + a, 0);
    const max = Math.max(...areas), min = Math.min(...areas);
    return Math.max((side * side * max) / (s * s), (s * s) / (side * side * min));
  };
  const place = (r: T[]) => {
    const s = r.reduce((t, i) => t + i.value * scale, 0);
    if (cw >= ch) {
      const rw = s / ch;
      let yy = y;
      for (const i of r) {
        const hh = (i.value * scale) / rw;
        out.push({ item: i, x, y: yy, w: rw, h: hh });
        yy += hh;
      }
      x += rw;
      cw -= rw;
    } else {
      const rh = s / cw;
      let xx = x;
      for (const i of r) {
        const ww = (i.value * scale) / rh;
        out.push({ item: i, x: xx, y, w: ww, h: rh });
        xx += ww;
      }
      y += rh;
      ch -= rh;
    }
  };
  for (const it of list) {
    const side = Math.min(cw, ch);
    if (!row.length || worst([...row, it], side) <= worst(row, side)) row.push(it);
    else {
      place(row);
      row = [it];
    }
  }
  if (row.length) place(row);
  return out.map((t) => ({ ...t, x: (t.x / w) * 100, y: (t.y / h) * 100, w: (t.w / w) * 100, h: (t.h / h) * 100 }));
}
