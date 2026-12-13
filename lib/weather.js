import { TELOPS } from './jma-telops.js';

const TTL_MS = 10 * 60 * 1000;
const cache = new Map();

async function cached(key, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.data;
  const data = await fn();
  cache.set(key, { at: Date.now(), data });
  return data;
}

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`${new URL(url).host} responded ${res.status}`);
  return res.json();
}

function fetchModel({ latitude, longitude }) {
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.search = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    models: 'jma_seamless',
    current: 'temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,is_day',
    hourly: 'temperature_2m,weather_code,precipitation,is_day',
    daily: 'temperature_2m_max,temperature_2m_min,sunrise,sunset',
    timezone: 'Asia/Tokyo',
    forecast_days: '8',
  });
  return cached(`model:${latitude},${longitude}`, () => getJson(url));
}

function fetchJma(office) {
  if (!/^\d{6}$/.test(office)) throw new Error('location.jma.office は 6 桁の府県コード');
  return cached(`jma:${office}`, () => getJson(`https://www.jma.go.jp/bosai/forecast/data/forecast/${office}.json`));
}

// 太陽が地平線の下 6° になる時刻（市民薄明の始まり・終わり）。空が明るみ始める / 暗くなりきる目安。
// Wikipedia「Sunrise equation」の式。分単位の精度で十分なのでこれで足りる
const rad = Math.PI / 180;
function twilight(date, lat, lon) {
  const jd = Date.parse(`${date}T12:00:00Z`) / 86400000 + 2440587.5;
  const n = Math.round(jd - 2451545 + 0.0008);
  const js = n - lon / 360;
  const m = (357.5291 + 0.98560028 * js) % 360;
  const c = 1.9148 * Math.sin(m * rad) + 0.02 * Math.sin(2 * m * rad) + 0.0003 * Math.sin(3 * m * rad);
  const l = (m + c + 180 + 102.9372) % 360;
  const transit = 2451545 + js + 0.0053 * Math.sin(m * rad) - 0.0069 * Math.sin(2 * l * rad);
  const decl = Math.asin(Math.sin(l * rad) * Math.sin(23.4397 * rad));
  const cosW = (Math.sin(-6 * rad) - Math.sin(lat * rad) * Math.sin(decl)) / (Math.cos(lat * rad) * Math.cos(decl));
  const w = Math.acos(Math.min(1, Math.max(-1, cosW))) / rad;
  // ユリウス日 → 日本時間の "YYYY-MM-DDTHH:MM"
  const toJst = (j) => new Date((j - 2440587.5) * 86400000 + 9 * 3600_000).toISOString().slice(0, 16);
  return { dawn: toJst(transit - w / 360), dusk: toJst(transit + w / 360) };
}

const dateOf = (iso) => iso.slice(0, 10); // "2026-12-13T00:00:00+09:00" → "2026-12-13"
const num = (s) => (s === '' || s == null ? null : Number(s));
const telop = (code) => ({ code, label: TELOPS[code] ?? '' });

// 現在時刻（日本時間）を "YYYY-MM-DDTHH:00" で
function nowJstHour() {
  const d = new Date(Date.now() + 9 * 3600_000);
  return d.toISOString().slice(0, 13) + ':00';
}

export async function getWeather(location) {
  const { name, jma } = location;
  const [model, forecast] = await Promise.all([fetchModel(location), fetchJma(jma.office)]);
  const [short, week] = forecast;

  // --- 公式の短期予報（今日〜明後日、市町村より一段広い「一次細分区域」単位） ---
  const shortWeather = short.timeSeries[0];
  const shortArea = shortWeather.areas.find((a) => a.area.code === jma.area) ?? shortWeather.areas[0];
  const shortDays = new Map(
    shortWeather.timeDefines.map((t, i) => [dateOf(t), { ...telop(shortArea.weatherCodes[i]), text: shortArea.weathers?.[i]?.replace(/　/g, ' ') }]),
  );
  const popSeries = short.timeSeries[1];
  const popArea = popSeries.areas.find((a) => a.area.code === jma.area) ?? popSeries.areas[0];
  const pops = popSeries.timeDefines.map((t, i) => ({ from: t.slice(0, 16), pop: num(popArea.pops[i]) }));

  // --- 公式の週間予報（県単位） ---
  const weekWeather = week.timeSeries[0];
  const weekArea = weekWeather.areas[0];
  const weekDays = new Map(
    weekWeather.timeDefines.map((t, i) => [
      dateOf(t),
      { ...telop(weekArea.weatherCodes[i]), pop: num(weekArea.pops[i]), reliability: weekArea.reliabilities[i] || null },
    ]),
  );

  // --- 毎時（モデル）: 今の時刻から 24 時間 ---
  const h = model.hourly;
  const start = Math.max(0, h.time.indexOf(nowJstHour()));
  const hourly = h.time.slice(start, start + 24).map((time, k) => {
    const i = start + k;
    return { time, temp: h.temperature_2m[i], code: h.weather_code[i], precip: h.precipitation[i], isDay: h.is_day[i] === 1 };
  });

  // --- 日ごと---
  const d = model.daily;
  const daily = d.time.slice(0, 7).map((date, i) => {
    const s = shortDays.get(date);
    const w = weekDays.get(date);
    const dayPops = pops.filter((p) => dateOf(p.from) === date && p.pop != null).map((p) => p.pop);
    return {
      date,
      code: s?.code ?? w?.code ?? null,
      label: s?.label || w?.label || '',
      text: s?.text ?? null,
      pop: dayPops.length ? Math.max(...dayPops) : (w?.pop ?? null),
      reliability: w?.reliability ?? null,
      max: d.temperature_2m_max[i],
      min: d.temperature_2m_min[i],
      sunrise: d.sunrise[i],
      sunset: d.sunset[i],
      ...twilight(date, location.latitude, location.longitude),
    };
  });

  const c = model.current;
  return {
    location: name,
    area: shortArea.area.name,
    reportedAt: short.reportDatetime,
    office: short.publishingOffice,
    current: {
      temperature: c.temperature_2m,
      humidity: c.relative_humidity_2m,
      wind: c.wind_speed_10m,
      code: c.weather_code,
      isDay: c.is_day === 1,
    },
    hourly,
    pops,
    daily,
  };
}
