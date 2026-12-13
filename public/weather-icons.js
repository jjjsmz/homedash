// WMO weather code → 日本語ラベル / SVG アイコン（currentColor なのでテーマで色が変わる）
const LABELS = {
  0: '快晴', 1: '晴れ', 2: '一部曇り', 3: '曇り',
  45: '霧', 48: '霧氷',
  51: '弱い霧雨', 53: '霧雨', 55: '強い霧雨', 56: '着氷性の霧雨', 57: '着氷性の霧雨',
  61: '小雨', 63: '雨', 65: '大雨', 66: '着氷性の雨', 67: '着氷性の雨',
  71: '小雪', 73: '雪', 75: '大雪', 77: '霧雪',
  80: 'にわか雨', 81: 'にわか雨', 82: '激しいにわか雨',
  85: 'にわか雪', 86: '激しいにわか雪',
  95: '雷雨', 96: '雷雨（ひょう）', 99: '雷雨（ひょう）',
};
export const describe = (code) => LABELS[code] ?? '不明';

const sun = '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>';
const moon = '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>';
const cloud = '<path d="M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.1 11.1 3.5 3.5 0 0 0 7 18z"/>';
const partSun = '<path d="M8 3v1.5M3.8 4.8l1 1M2 9h1.5M12.2 4.8l-1 1"/><path d="M5.3 11.3A3.5 3.5 0 1 1 11.6 8"/><path d="M9 20h8.5a3.5 3.5 0 0 0 .5-6.96A5 5 0 0 0 8.4 13.6 3.2 3.2 0 0 0 9 20z"/>';
const raised = `<g transform="translate(0 -3)">${cloud}</g>`;
const rain = raised + '<path d="M8 18l-1 3M12 18l-1 3M16 18l-1 3"/>';
const snow = raised + '<path d="M8 19h.01M12 21h.01M16 19h.01M10 22h.01M14 18h.01"/>';
const thunder = raised + '<path d="M13 15l-3 4h4l-3 4"/>';
const fog = '<path d="M4 9h16M3 13h18M5 17h14"/>';

function shape(code, isDay) {
  if (code === 0 || code === 1) return isDay ? sun : moon;
  if (code === 2) return isDay ? partSun : cloud;
  if (code === 3) return cloud;
  if (code === 45 || code === 48) return fog;
  if (code >= 95) return thunder;
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return snow;
  if (code >= 51) return rain;
  return cloud;
}

export function icon(code, isDay = true) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${shape(code, isDay)}</svg>`;
}

// 気象庁の天気文言（例: 曇時々晴, 雨後曇）→ アイコン。先頭の天気を主にする
export function jmaIcon(label = '') {
  const head = label[0];
  let d;
  if (label.includes('雷')) d = thunder;
  else if (head === '雪') d = snow;
  else if (head === '雨') d = rain;
  else if (head === '晴') d = /曇|雨|雪/.test(label) ? partSun : sun;
  else if (head === '曇') d = label.includes('晴') ? partSun : /後(一時)?(雨|雪)/.test(label) ? (label.includes('雪') ? snow : rain) : cloud;
  else d = cloud;
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
}
