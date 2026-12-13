// Hue ブリッジとペアリングして appKey を config.json に保存する。
//   npm run pair                 … ブリッジを自動検出
//   npm run pair -- 192.168.1.10 … IP を指定
import https from 'node:https';
import { saveConfig, loadConfig } from '../lib/config.js';

const agent = new https.Agent({ rejectUnauthorized: false });

function post(ip, body) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = https.request(
      { host: ip, path: '/api', method: 'POST', agent, timeout: 5000, headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } },
      (res) => {
        let s = '';
        res.on('data', (c) => (s += c));
        res.on('end', () => { try { resolve(JSON.parse(s)); } catch (e) { reject(e); } });
      },
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end(payload);
  });
}

async function discover() {
  // Signify 公式の N-UPnP 検出（同じグローバル IP からアクセスしているブリッジを返す）
  const res = await fetch('https://discovery.meethue.com/', { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`discovery ${res.status}（短時間に何度も呼ぶと制限されます。IP を直接指定してください）`);
  const list = await res.json();
  if (!list.length) throw new Error('ブリッジが見つかりません。IP を直接指定してください（Hue アプリ > 設定 > ブリッジ で確認できます）');
  return list[0].internalipaddress;
}

const ip = process.argv[2] || loadConfig().hue.bridgeIp || (await discover());
console.log(`ブリッジ: ${ip}`);
console.log('ブリッジ中央のリンクボタンを押してください（60 秒待ちます）…');

// generatekey（エンターテインメント用の clientkey も発行する指定）を受け付けない
// ファームウェアがある。その場合は外して送る。username だけで CLIP v2 は使える
let body = { devicetype: 'homedash#pc', generatekey: true };
const deadline = Date.now() + 60_000;
while (Date.now() < deadline) {
  const [r] = await post(ip, body);
  if (r?.error?.type === 6 && 'generatekey' in body) {
    body = { devicetype: body.devicetype };
    continue;
  }
  if (r?.success) {
    const cfg = loadConfig();
    saveConfig({ hue: { ...cfg.hue, bridgeIp: ip, appKey: r.success.username } });
    console.log('ペアリング完了。config.json に保存しました。サーバーを再起動してください。');
    process.exit(0);
  }
  if (r?.error?.type !== 101) { console.error('エラー:', r?.error?.description ?? r); process.exit(1); }
  await new Promise((res) => setTimeout(res, 2000));
}
console.error('タイムアウトしました。もう一度実行してください。');
process.exit(1);
