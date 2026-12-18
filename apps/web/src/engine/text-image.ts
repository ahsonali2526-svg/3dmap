/**
 * Map text drawn as a picture.
 *
 * Cesium's own `Label` draws every character on its own, so Urdu letters come
 * out unjoined and in the wrong order. The browser's 2D canvas shapes and
 * orders a whole string correctly, so map text is drawn here and placed as a
 * billboard instead.
 */

export interface TextStyle {
  /** CSS pixels. */
  size: number;
  weight: 400 | 500 | 600 | 700;
  italic?: boolean;
  /** CSS colour of the letters. */
  fill: string;
  /** CSS colour of the halo that keeps the text readable on any ground. */
  halo: string;
}

export interface TextImage {
  canvas: HTMLCanvasElement;
  /** Size in CSS pixels; the canvas itself is drawn at `PIXEL_RATIO` times this. */
  width: number;
  height: number;
}

/** Drawn at twice the size so text stays sharp on high-density screens. */
export const PIXEL_RATIO = 2;

const HALO_WIDTH = 3;
const FALLBACK_FONTS =
  "'Hanken Grotesk Variable', 'Noto Naskh Arabic Variable', ui-sans-serif, system-ui, sans-serif";

/** The app's text font, as the page's stylesheet sets it. */
export function pageFontFamily(): string {
  if (typeof document === 'undefined') return FALLBACK_FONTS;
  const value = getComputedStyle(document.documentElement).getPropertyValue('--pk-font-sans');
  return value.trim() === '' ? FALLBACK_FONTS : value.trim();
}

/** Text in Arabic script (Urdu) is drawn right to left. */
export function isRightToLeft(text: string): boolean {
  return /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/u.test(text);
}

export function fontString(style: TextStyle, family: string): string {
  return `${style.italic === true ? 'italic ' : ''}${style.weight} ${style.size}px ${family}`;
}

/**
 * Draw `text` with a halo. Returns `null` when the browser has no 2D canvas
 * (the caller then shows no text rather than broken text).
 */
export function drawText(
  text: string,
  style: TextStyle,
  family = pageFontFamily(),
): TextImage | null {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (context === null) return null;
  const font = fontString(style, family);
  context.font = font;
  const metrics = context.measureText(text);
  const pad = HALO_WIDTH + 2;
  // Arabic script reaches further above and below the line than Latin.
  const lineHeight = Math.ceil(style.size * (isRightToLeft(text) ? 1.7 : 1.35));
  const width = Math.ceil(metrics.width) + pad * 2;
  const height = lineHeight + pad * 2;

  canvas.width = width * PIXEL_RATIO;
  canvas.height = height * PIXEL_RATIO;
  // Setting the size resets the context.
  context.scale(PIXEL_RATIO, PIXEL_RATIO);
  context.font = font;
  context.direction = isRightToLeft(text) ? 'rtl' : 'ltr';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.lineJoin = 'round';
  context.lineWidth = HALO_WIDTH * 2;
  context.strokeStyle = style.halo;
  context.fillStyle = style.fill;
  const x = width / 2;
  const y = height / 2;
  context.strokeText(text, x, y);
  context.fillText(text, x, y);
  return { canvas, width, height };
}
