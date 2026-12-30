/** Reads a CSS variable's current value, for canvas and WebGL drawing. The site has one look, dark (styles/index.css). */
export function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
