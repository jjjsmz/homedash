import { describe, icon, jmaIcon } from './weather-icons.js';
import { initLights } from './lights.js';

const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, '0');
const WEEK = ['日', '月', '火', '水', '木', '金', '土'];

/* ---------- 時計 ---------- */
function tick() {
  const d = new Date();
  $('hm').textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  $('sec').textContent = pad(d.getSeconds());
  $('date').textContent = `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日（${WEEK[d.getDay()]}）`;
  if (d.getSeconds() === 0) renderSun();
  setTimeout(tick, 1000 - d.getMilliseconds());
}

/* ---------- 天気 ---------- */
let weather = null;
const hm = (iso) => iso.slice(11, 16); // "2026-12-13T06:40" → "06:40"
const local = (iso) => new Date(iso.length === 10 ? `${iso}T00:00` : iso);
const dur = (ms) => {
  const m = Math.round(ms / 60000);
  return m >= 60 ? `${Math.floor(m / 60)}時間${m % 60}分` : `${m}分`;
};

// 24 時間の昼夜帯。夜 → 薄明 → 昼 → 薄明 → 夜 を 0〜24 時の帯に並べ、今の時刻に縦線を引く
function renderSun() {
  if (!weather) return;
  const [today, tomorrow] = weather.daily;
  const rise = local(today.sunrise), set = local(today.sunset), now = new Date();
  const pos = (d) => ((d.getHours() * 60 + d.getMinutes()) / 1440) * 100; // その日の 0 時からの位置（%）
  const span = (el, from, to) => {
    el.style.left = `${pos(from)}%`;
    el.style.width = `${pos(to) - pos(from)}%`;
  };
  $('sun').hidden = false;
  span($('sun-dawn'), local(today.dawn), rise);
  span($('sun-day'), rise, set);
  span($('sun-dusk'), set, local(today.dusk));
  $('sun-now').style.left = `${pos(now)}%`;
  $('sunrise').textContent = hm(today.sunrise);
  $('sunset').textContent = hm(today.sunset);
  $('sun-caption').textContent =
    now < rise ? `日の出まで ${dur(rise - now)}`
    : now < set ? `日の入りまで ${dur(set - now)}`
    : `明日の日の出 ${hm(tomorrow.sunrise)}`;
}

function renderWeather(w) {
  const c = w.current;
  const today = w.daily[0];
  $('w-loc').textContent = `${w.location}（${w.area}）`;
  $('w-icon').innerHTML = icon(c.code, c.isDay);
  $('w-temp').textContent = Math.round(c.temperature);
  $('w-label').textContent = today.text ?? today.label ?? describe(c.code);
  $('w-hum').textContent = `${c.humidity}%`;
  $('w-wind').textContent = `${(c.wind / 3.6).toFixed(1)}m/s`;
  renderSun();

  renderHourly(w);

  // 週間
  $('week').innerHTML = w.daily
    .map((d, i) => {
      const date = local(d.date);
      const dow = date.getDay();
      const name = i === 0 ? '今日' : i === 1 ? '明日' : `${date.getMonth() + 1}/${date.getDate()}`;
      return `<tr class="${dow === 0 ? 'is-sun' : dow === 6 ? 'is-sat' : ''}">
        <td><span class="day"><span>${name}</span><span class="dow">${WEEK[dow]}</span></span></td>
        <td><span class="w-cell"><span class="w-icon">${jmaIcon(d.label)}</span>${d.label || '-'}</span></td>
        <td class="num t-max"><b>${Math.round(d.max)}℃</b></td><td class="t-sep muted">/</td><td class="num t-min muted">${Math.round(d.min)}℃</td>
        <td class="num">${d.pop ?? '-'}${d.pop != null ? '%' : ''}</td>
      </tr>`;
    })
    .join('');

}

// 毎時の表。今の時刻 + 3 時間区切り（0・3・6…時）の 7 コマ。
// 下の段に気象庁の 6 時間ごとの降水確率を、該当するコマにまたがる帯で並べる
function renderHourly(w) {
  const cells = w.hourly.filter((h, i) => i === 0 || Number(h.time.slice(11, 13)) % 3 === 0).slice(0, 8);
  const blockOf = (t) => {
    const time = local(t);
    return w.pops.find((p) => time >= local(p.from) && time < new Date(local(p.from).getTime() + 6 * 3600_000));
  };
  const segs = [];
  for (const c of cells) {
    const p = blockOf(c.time);
    const last = segs.at(-1);
    if (last && last.p === p) last.span++;
    else segs.push({ p, span: 1 });
  }
  const top = cells
    .map((h, i) => `<div class="h-cell">
      <span class="h-time">${i === 0 ? '今' : `${Number(h.time.slice(11, 13))}時`}</span>
      <span class="h-icon" title="${describe(h.code)}">${icon(h.code, h.isDay)}</span>
      <span class="h-temp">${Math.round(h.temp)}℃</span>
      <span class="h-rain">${h.precip > 0 ? `${h.precip}mm` : ''}</span>
    </div>`)
    .join('');
  const bottom = segs
    .map(({ p, span }) => {
      const v = p?.pop;
      return `<div class="pop-seg ${v >= 50 ? 'is-high' : ''}" style="grid-column: span ${span}">
        <span class="pop-val">${v != null ? `${v}<small>%</small>` : '-'}</span>
        <span class="pop-bar"><i style="width:${v ?? 0}%"></i></span>
      </div>`;
    })
    .join('');
  $('hourly').style.setProperty('--n', cells.length);
  $('hourly').innerHTML = `<div class="h-label"></div>${top}<div class="h-label">降水<br>確率</div>${bottom}`;
}

async function loadWeather() {
  try {
    const res = await fetch('/api/weather');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    weather = data;
    renderWeather(data);
  } catch (err) {
    $('w-label').textContent = '天気を取得できません';
    console.error(err);
  }
}

/* ---------- 起動 ---------- */
tick();
loadWeather();
setInterval(loadWeather, 10 * 60 * 1000);
initLights();
