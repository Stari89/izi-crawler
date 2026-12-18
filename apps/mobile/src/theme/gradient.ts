// CSS-style gradient line for an angle (0° = up, 90° = right), as the 0–1
// start/end points expo-linear-gradient wants. An unmeasured box (0×0) is
// treated as a square so the gradient still renders before layout.
export function anglePoints(angleDeg: number, width: number, height: number) {
  const t = (angleDeg * Math.PI) / 180;
  const [w, h] = width > 0 && height > 0 ? [width, height] : [1, 1];
  const half = (Math.abs(w * Math.sin(t)) + Math.abs(h * Math.cos(t))) / 2;
  const dx = (Math.sin(t) * half) / w;
  const dy = (-Math.cos(t) * half) / h;
  return {
    start: { x: 0.5 - dx, y: 0.5 - dy },
    end: { x: 0.5 + dx, y: 0.5 + dy },
  };
}
