import https from 'node:https';

const agent = new https.Agent({ rejectUnauthorized: false, keepAlive: true });
const ID_RE = /^[0-9a-f-]{36}$/i;

function request(bridgeIp, appKey, method, path, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : undefined;
    const req = https.request(
      {
        host: bridgeIp,
        path,
        method,
        agent,
        timeout: 5000,
        headers: {
          'hue-application-key': appKey,
          ...(payload && { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) }),
        },
      },
      (res) => {
        let chunks = '';
        res.setEncoding('utf8');
        res.on('data', (c) => (chunks += c));
        res.on('end', () => {
          let json;
          try { json = JSON.parse(chunks); } catch { return reject(new Error(`Hue: invalid JSON (${res.statusCode})`)); }
          if (res.statusCode >= 400) return reject(new Error(`Hue ${res.statusCode}: ${JSON.stringify(json.errors ?? json)}`));
          resolve(json);
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('Hue: timeout')));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// UI から来る変更内容を CLIP v2 の body に変換（数値は範囲内に丸める）
function toBody(kind, patch) {
  const body = {};
  if (typeof patch.on === 'boolean') body.on = { on: patch.on };
  if (Number.isFinite(patch.brightness)) body.dimming = { brightness: clamp(patch.brightness, 1, 100) };
  if (kind === 'light') {
    if (Number.isFinite(patch.mirek)) body.color_temperature = { mirek: Math.round(clamp(patch.mirek, 153, 500)) };
    const xy = patch.xy;
    if (xy && Number.isFinite(xy.x) && Number.isFinite(xy.y)) body.color = { xy: { x: clamp(xy.x, 0, 1), y: clamp(xy.y, 0, 1) } };
  }
  if (!Object.keys(body).length) throw new Error('nothing to change');
  return body;
}

// light リソース → UI 用。何ができる照明か（調光・色温度・フルカラー）もここで判定する
function toLight(l, room) {
  const ct = l.color_temperature;
  return {
    id: l.id,
    name: l.metadata?.name ?? 'Light',
    archetype: l.metadata?.archetype ?? null,
    room,
    on: l.on?.on ?? false,
    dimmable: Boolean(l.dimming),
    brightness: l.dimming?.brightness ?? null,
    ct: ct?.mirek_schema ? { min: ct.mirek_schema.mirek_minimum, max: ct.mirek_schema.mirek_maximum, mirek: ct.mirek ?? null } : null,
    color: l.color ? { xy: l.color.xy } : null,
    // 今どちらのモードで点いているか（色温度の値が有効なら白、そうでなければカラー）
    mode: l.color && !(ct?.mirek_valid) ? 'color' : ct ? 'white' : null,
  };
}

// シーンの action → { on, brightness, mirek, xy }（シーンに含まれない照明は null）
function toPreview(a) {
  if (!a) return null;
  return {
    on: a.on?.on ?? false,
    brightness: a.dimming?.brightness ?? null,
    mirek: a.color_temperature?.mirek ?? null,
    xy: a.color?.xy ?? null,
  };
}

export function createHue({ bridgeIp, appKey }) {
  if (process.env.HUE_MOCK === '1') return createMockHue();
  if (!bridgeIp || !appKey) {
    const fail = async () => { throw new Error('Hue ブリッジ未接続'); };
    return { mock: false, configured: false, list: async () => [], set: fail, recall: fail };
  }
  const get = (type) => request(bridgeIp, appKey, 'GET', `/clip/v2/resource/${type}`).then((r) => r.data);

  return {
    mock: false,
    configured: true,
    async list() {
      const [rooms, lights, groups, scenes] = await Promise.all([get('room'), get('light'), get('grouped_light'), get('scene')]);
      const groupOn = new Map(groups.map((g) => [g.id, g.on?.on ?? false]));
      // シーンは room（または zone）に属する。Hue アプリで作ったものがそのまま並ぶ
      // preview は部屋の照明と同じ並びで、そのシーンを呼んだときの各照明の状態（ボタンの色の帯に使う）
      const scenesOf = (roomId, roomLights) =>
        scenes
          .filter((s) => s.group?.rid === roomId)
          .map((s) => ({
            id: s.id,
            name: s.metadata?.name ?? 'Scene',
            active: (s.status?.active ?? 'inactive') !== 'inactive',
            preview: roomLights.map((l) => toPreview(s.actions?.find((a) => a.target?.rid === l.id)?.action)),
          }))
          .sort((a, b) => a.name.localeCompare(b.name, 'ja'));
      const used = new Set();
      const result = [];
      for (const room of rooms) {
        // room の children は device、light は owner(device) で紐づく
        const deviceIds = new Set(room.children.filter((c) => c.rtype === 'device').map((c) => c.rid));
        const roomLights = lights.filter((l) => deviceIds.has(l.owner?.rid));
        if (!roomLights.length) continue;
        roomLights.forEach((l) => used.add(l.id));
        const name = room.metadata?.name ?? 'Room';
        const grouped = room.services.find((s) => s.rtype === 'grouped_light');
        result.push({
          id: grouped?.rid ?? null,
          name,
          on: grouped ? groupOn.get(grouped.rid) : roomLights.some((l) => l.on?.on),
          lights: roomLights.map((l) => toLight(l, name)),
          scenes: scenesOf(room.id, roomLights),
        });
      }
      const rest = lights.filter((l) => !used.has(l.id));
      if (rest.length) {
        result.push({ id: null, name: 'その他', on: rest.some((l) => l.on?.on), lights: rest.map((l) => toLight(l, 'その他')), scenes: [] });
      }
      return result;
    },
    async set(kind, id, patch) {
      if (!ID_RE.test(id)) throw new Error('invalid id');
      const type = kind === 'group' ? 'grouped_light' : 'light';
      await request(bridgeIp, appKey, 'PUT', `/clip/v2/resource/${type}/${id}`, toBody(kind, patch));
    },
    async recall(id) {
      if (!ID_RE.test(id)) throw new Error('invalid id');
      await request(bridgeIp, appKey, 'PUT', `/clip/v2/resource/scene/${id}`, { recall: { action: 'active' } });
    },
  };
}

// 開発用の架空データ（HUE_MOCK=1 npm start）。機能の違う照明で UI の出し分けを確認できる
function createMockHue() {
  const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const lights = [
    { id: uuid(11), name: 'フロアライト', archetype: 'hue_signe', on: true, brightness: 70,
      ct: { min: 153, max: 500, mirek: 366 }, color: { xy: { x: 0.2, y: 0.12 } }, mode: 'color' },
    { id: uuid(12), name: '足元ライト', archetype: 'floor_shade', on: true, brightness: 35,
      ct: { min: 153, max: 454, mirek: 400 }, color: null, mode: 'white' },
  ];
  const room = { id: uuid(1), name: 'リビング' };
  const scenes = [
    { id: uuid(21), name: 'くつろぎ', state: [{ on: true, brightness: 40, mirek: 454 }, { on: true, brightness: 25, mirek: 454 }] },
    { id: uuid(22), name: '読書', state: [{ on: true, brightness: 100, mirek: 233 }, { on: false }] },
    { id: uuid(23), name: 'おやすみ', state: [{ on: false }, { on: true, brightness: 5, mirek: 454 }] },
  ];
  let activeScene = null;
  return {
    mock: true,
    configured: true,
    async list() {
      return [{
        ...room,
        on: lights.some((l) => l.on),
        lights: lights.map((l) => ({ ...l, room: room.name, dimmable: true, ct: { ...l.ct }, color: l.color && { ...l.color } })),
        scenes: scenes.map((s) => ({ id: s.id, name: s.name, active: s.id === activeScene, preview: s.state.map((st) => ({ xy: null, ...st })) })),
      }];
    },
    async recall(id) {
      const scene = scenes.find((s) => s.id === id);
      if (!scene) throw new Error('scene not found');
      scene.state.forEach((st, i) => {
        const l = lights[i];
        l.on = st.on;
        if (st.brightness) l.brightness = st.brightness;
        if (st.mirek) { l.ct.mirek = st.mirek; l.mode = 'white'; }
      });
      activeScene = id;
    },
    async set(kind, id, patch) {
      activeScene = null;
      const body = toBody(kind, patch);
      const targets = kind === 'group' ? lights : lights.filter((l) => l.id === id);
      for (const l of targets) {
        if (body.on) l.on = body.on.on;
        if (body.dimming) l.brightness = body.dimming.brightness;
        if (body.color_temperature) { l.ct.mirek = body.color_temperature.mirek; l.mode = 'white'; }
        if (body.color && l.color) { l.color.xy = body.color.xy; l.mode = 'color'; }
      }
    },
  };
}
