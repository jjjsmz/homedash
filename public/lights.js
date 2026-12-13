// 照明: Hue ブリッジにある部屋と照明をそのまま並べ、照明ごとに操作カードを出す。
// カードの中身は照明の機能（調光 / 色温度 / フルカラー）で変わる。
import { css, hsToXy, xyToHs, xyToRgb, kelvinToRgb, mirekToKelvin, kelvinToMirek } from './color.js';

const $rooms = document.getElementById('rooms');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

let rooms = [];
let lastJson = '';
let holdUntil = 0; // 操作直後はポーリング結果で画面を描き直さない
const byId = () => new Map(rooms.flatMap((r) => r.lights.map((l) => [l.id, l])));

/* ---------- 色 ---------- */
function lampRgb(l) {
  if (l.mode === 'color' && l.color) return xyToRgb(l.color.xy);
  if (l.ct?.mirek) return kelvinToRgb(1e6 / l.ct.mirek);
  return kelvinToRgb(2700);
}
const lampVars = (l) => `--lamp:${css(lampRgb(l))};--bri:${l.dimmable ? (l.brightness ?? 100) / 100 : 1}`;

// シーンボタン下の色の帯。照明ごとに 1 区画、色 = そのシーンでの色、濃さ = 明るさ、消灯は暗い区画
function sceneBar(s) {
  if (!s.preview?.length) return '';
  const seg = (p) => {
    if (!p?.on) return '<i></i>';
    const rgb = p.xy ? xyToRgb(p.xy) : kelvinToRgb(1e6 / (p.mirek ?? 366));
    const alpha = 0.35 + 0.65 * ((p.brightness ?? 100) / 100);
    return `<i style="background:${css(rgb)};opacity:${alpha.toFixed(2)}"></i>`;
  };
  return `<span class="scene-bar" aria-hidden="true">${s.preview.map(seg).join('')}</span>`;
}

function capsLabel(l) {
  if (!l.dimmable) return 'ON/OFF のみ';
  return ['調光', l.ct && '色温度', l.color && 'カラー'].filter(Boolean).join('・');
}

/* ---------- 描画 ---------- */
function slider(prop, label, { min, max, value, out, cls = '' }) {
  return `<label class="ctl ${cls}">
    <span class="ctl-label">${label}</span>
    <input type="range" class="slider slider--${prop}" data-prop="${prop}" min="${min}" max="${max}" value="${value}">
    <output class="ctl-value">${out}</output>
  </label>`;
}

function cardHtml(l) {
  const parts = [];
  if (l.dimmable) parts.push(slider('brightness', '明るさ', { min: 1, max: 100, value: Math.round(l.brightness ?? 100), out: `${Math.round(l.brightness ?? 100)}%` }));
  if (l.ct && l.color) {
    parts.push(`<div class="segmented" role="tablist">
      <button data-act="mode" data-mode="white" aria-selected="${l.mode !== 'color'}">白</button>
      <button data-act="mode" data-mode="color" aria-selected="${l.mode === 'color'}">カラー</button>
    </div>`);
  }
  if (l.ct) {
    const k = mirekToKelvin(l.ct.mirek ?? 366);
    parts.push(slider('kelvin', '色温度', { min: mirekToKelvin(l.ct.max), max: mirekToKelvin(l.ct.min), value: k, out: `${k}K`, cls: 'ctl--white' }));
  }
  if (l.color) {
    const [h, s] = xyToHs(l.color.xy);
    parts.push(slider('hue', '色相', { min: 0, max: 359, value: h, out: `${h}°`, cls: 'ctl--color' }));
    parts.push(slider('sat', '彩度', { min: 0, max: 100, value: s, out: `${s}%`, cls: 'ctl--color' }));
  }
  const mode = l.color && (l.mode === 'color' || !l.ct) ? 'color' : 'white';
  const hue = l.color ? xyToHs(l.color.xy)[0] : 0;
  return `<article class="light-card ${l.on ? 'is-on' : ''}" data-id="${l.id}" data-mode="${mode}" style="${lampVars(l)};--hue:${hue}">
    <header class="light-head">
      <span class="light-swatch"></span>
      <div class="light-title">
        <div class="light-name">${esc(l.name)}</div>
        <div class="light-caps">${capsLabel(l)}</div>
      </div>
      <button class="switch" role="switch" aria-checked="${l.on}" data-act="toggle" data-id="${l.id}" aria-label="${esc(l.name)}"></button>
    </header>
    ${parts.length ? `<div class="light-ctls">${parts.join('')}</div>` : ''}
  </article>`;
}

function render() {
  $rooms.innerHTML = rooms
    .map(
      (r) => `<section class="room ${r.on ? 'is-on' : ''}">
      <header class="room-head">
        <h3>${esc(r.name)}</h3>
        ${r.id ? `<button class="switch" role="switch" aria-checked="${r.on}" data-act="toggle-room" data-id="${r.id}" aria-label="${esc(r.name)}をまとめて"></button>` : ''}
      </header>
      ${r.scenes?.length ? `<div class="scenes">${r.scenes
        .map((s) => `<button class="scene" data-act="scene" data-id="${s.id}" aria-pressed="${s.active}">
          <span>${esc(s.name)}</span>${sceneBar(s)}
        </button>`)
        .join('')}</div>` : ''}
      <div class="light-grid">${r.lights.map(cardHtml).join('')}</div>
    </section>`,
    )
    .join('');
}

/* ---------- 送信（スライダー操作中は 180ms ごとにまとめて送る） ---------- */
const queue = new Map();
function send(kind, id, patch, immediate = false) {
  const key = `${kind}/${id}`;
  const q = queue.get(key) ?? { patch: {} };
  Object.assign(q.patch, patch);
  queue.set(key, q);
  if (immediate) return flush(key);
  q.timer ??= setTimeout(() => flush(key), 180);
}
async function flush(key) {
  const q = queue.get(key);
  if (!q) return;
  clearTimeout(q.timer);
  queue.delete(key);
  try {
    const res = await fetch(`/api/hue/${key}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(q.patch),
    });
    if (!res.ok) throw new Error((await res.json()).error);
  } catch (err) {
    console.error(err);
    holdUntil = 0;
    load();
  }
}

// シーンを呼び出したら、照明の状態をすぐ読み直してカードに反映する
async function recall(id) {
  try {
    const res = await fetch(`/api/hue/scene/${id}`, { method: 'POST' });
    if (!res.ok) throw new Error((await res.json()).error);
  } catch (err) {
    console.error(err);
  }
  holdUntil = 0;
  setTimeout(load, 300);
}

/* ---------- 操作 ---------- */
// カードと配置図の見た目を、送信を待たずに更新する
function paint(l) {
  for (const el of document.querySelectorAll(`[data-id="${l.id}"]`)) {
    if (el.matches('.light-card')) {
      el.classList.toggle('is-on', l.on);
      el.setAttribute('style', el.getAttribute('style').replace(/--lamp:[^;]+;--bri:[^;"]+/, lampVars(l)));
    }
    if (el.matches('.switch')) el.setAttribute('aria-checked', l.on);
  }
}

$rooms.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-act]');
  if (!btn) return;
  holdUntil = Date.now() + 3000;
  const act = btn.dataset.act;

  if (act === 'scene') {
    btn.closest('.scenes').querySelectorAll('.scene').forEach((b) => b.setAttribute('aria-pressed', b === btn));
    return recall(btn.dataset.id);
  }

  if (act === 'toggle-room') {
    const room = rooms.find((r) => r.id === btn.dataset.id);
    room.on = !room.on;
    room.lights.forEach((l) => { l.on = room.on; paint(l); });
    btn.setAttribute('aria-checked', room.on);
    return send('group', room.id, { on: room.on }, true);
  }

  const l = byId().get(btn.dataset.id ?? btn.closest('.light-card')?.dataset.id);
  if (!l) return;
  if (act === 'toggle') {
    l.on = !l.on;
    paint(l);
    send('light', l.id, { on: l.on }, true);
  } else if (act === 'mode') {
    const card = btn.closest('.light-card');
    card.dataset.mode = btn.dataset.mode;
    card.querySelectorAll('[data-act="mode"]').forEach((b) => b.setAttribute('aria-selected', b === btn));
    applySliders(card, l, true);
  }
});

function applySliders(card, l, immediate) {
  const val = (p) => Number(card.querySelector(`[data-prop="${p}"]`)?.value);
  const patch = { on: true };
  if (l.dimmable) patch.brightness = l.brightness = val('brightness');
  if (card.dataset.mode === 'color' && l.color) {
    l.color.xy = patch.xy = hsToXy(val('hue'), val('sat') / 100);
    l.mode = 'color';
  } else if (l.ct) {
    l.ct.mirek = patch.mirek = kelvinToMirek(val('kelvin'));
    l.mode = 'white';
  }
  l.on = true;
  paint(l);
  send('light', l.id, patch, immediate);
}

function onSlide(e, immediate) {
  const input = e.target.closest('.slider');
  if (!input) return;
  holdUntil = Date.now() + 3000;
  const card = input.closest('.light-card');
  const l = byId().get(card.dataset.id);
  const unit = { brightness: '%', kelvin: 'K', hue: '°', sat: '%' }[input.dataset.prop];
  input.nextElementSibling.textContent = `${input.value}${unit}`;
  if (input.dataset.prop === 'hue') card.style.setProperty('--hue', input.value);
  // 明るさだけ動かしたときはモードを変えない
  if (input.dataset.prop === 'brightness') {
    l.brightness = Number(input.value);
    l.on = true;
    paint(l);
    return send('light', l.id, { on: true, brightness: l.brightness }, immediate);
  }
  applySliders(card, l, immediate);
}
$rooms.addEventListener('input', (e) => onSlide(e, false));
$rooms.addEventListener('change', (e) => onSlide(e, true));

/* ---------- 読み込み ---------- */
export async function load() {
  if (Date.now() < holdUntil) return;
  try {
    const res = await fetch('/api/hue');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    document.getElementById('hue-mode').hidden = !data.mock;
    if (!data.configured) {
      $rooms.innerHTML = '<p class="empty">Hue ブリッジに未接続です。サーバーで <code>npm run pair</code> を実行してください。</p>';
      return;
    }
    const json = JSON.stringify(data.rooms);
    if (json === lastJson || Date.now() < holdUntil) return;
    lastJson = json;
    rooms = data.rooms;
    render();
  } catch (err) {
    lastJson = '';
    $rooms.innerHTML = '<p class="muted">Hue ブリッジに接続できません</p>';
    console.error(err);
  }
}

export function initLights() {
  load();
  setInterval(load, 5000);
}
