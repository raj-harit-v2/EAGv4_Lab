// Heatmap colours: red = hottest, yellow = middle, green = coolest (min-max scaled so differences are visible).
export const HEAT_GRADIENT = "linear-gradient(90deg, hsl(120 65% 52%), hsl(60 72% 54%), hsl(0 78% 55%))";
export function heatColor(v, min, max) {
  const t = max > min ? Math.min(1, Math.max(0, (v - min) / (max - min))) : 0.5;
  return `hsl(${Math.round((1 - t) * 120)} ${Math.round(65 + 13 * t)}% ${Math.round(52 + 3 * t)}%)`;
}
