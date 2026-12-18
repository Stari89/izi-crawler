// '#RRGGBB' + alpha (0–1) → 'rgba(r, g, b, a)', so translucent variants
// derive from the palette tokens instead of new hex literals.
export function withAlpha(hex: string, alpha: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}
