/**
 * Read a theme token as a usable color string.
 *
 * Charts and SVG need a concrete color, and they must follow the active theme,
 * so they read the same CSS variables the rest of the UI uses instead of
 * carrying their own hex values.
 */
export function cssVar(name: string, alpha?: number): string {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  // Mermaid's color parser only understands legacy comma syntax, not the modern
  // space-separated form, so normalize once here for every consumer.
  const triple = raw.split(/\s+/).join(", ");
  return alpha === undefined ? `rgb(${triple})` : `rgba(${triple}, ${alpha})`;
}

/** The eight-series data palette, resolved from the theme. */
export function chartPalette(): string[] {
  return Array.from({ length: 8 }, (_, i) => cssVar(`--c-chart-${i + 1}`));
}
