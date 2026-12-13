// Hue の色空間（CIE xy / mirek）と画面の RGB の相互変換

const gammaInv = (c) => (c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92);
const gamma = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const clamp01 = (v) => Math.min(1, Math.max(0, v));

export function hsvToRgb(h, s, v = 1) {
  const f = (n) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return [f(5), f(3), f(1)];
}

function rgbToHsv(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
  }
  return [(h * 60 + 360) % 360, max ? d / max : 0, max];
}

export function rgbToXy(r, g, b) {
  [r, g, b] = [r, g, b].map(gammaInv);
  const X = r * 0.4124 + g * 0.3576 + b * 0.1805;
  const Y = r * 0.2126 + g * 0.7152 + b * 0.0722;
  const Z = r * 0.0193 + g * 0.1192 + b * 0.9505;
  const sum = X + Y + Z || 1;
  return { x: +(X / sum).toFixed(4), y: +(Y / sum).toFixed(4) };
}

export function xyToRgb({ x, y }) {
  const Y = 1, X = (x / y) * Y, Z = ((1 - x - y) / y) * Y;
  let r = X * 3.2406 - Y * 1.5372 - Z * 0.4986;
  let g = -X * 0.9689 + Y * 1.8758 + Z * 0.0415;
  let b = X * 0.0557 - Y * 0.204 + Z * 1.057;
  const m = Math.max(r, g, b, 1e-6);
  return [r / m, g / m, b / m].map((c) => clamp01(gamma(clamp01(c))));
}

export const hsToXy = (h, s) => rgbToXy(...hsvToRgb(h, s));
export function xyToHs(xy) {
  const [h, s] = rgbToHsv(...xyToRgb(xy));
  return [Math.round(h), Math.round(s * 100)];
}

// 色温度（ケルビン）→ RGB の近似（Tanner Helland の式）
export function kelvinToRgb(k) {
  const t = k / 100;
  const r = t <= 66 ? 255 : 329.698727446 * (t - 60) ** -0.1332047592;
  const g = t <= 66 ? 99.4708025861 * Math.log(t) - 161.1195681661 : 288.1221695283 * (t - 60) ** -0.0755148492;
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  return [r, g, b].map((c) => clamp01(c / 255));
}

export const mirekToKelvin = (m) => Math.round(1e6 / m / 50) * 50;
export const kelvinToMirek = (k) => Math.round(1e6 / k);
export const css = ([r, g, b]) => `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)})`;
