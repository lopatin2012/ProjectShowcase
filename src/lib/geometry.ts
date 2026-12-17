export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Shrinks a rectangle by `amount` on every side. */
export function insetRect(rect: Rect, amount: number): Rect {
  const dx = Math.min(amount, rect.w / 2);
  const dy = Math.min(amount, rect.h / 2);
  return {
    x: rect.x + dx,
    y: rect.y + dy,
    w: Math.max(0, rect.w - dx * 2),
    h: Math.max(0, rect.h - dy * 2),
  };
}
