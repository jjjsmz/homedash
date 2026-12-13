import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const CONFIG_PATH = path.join(root, 'config.json');

// config.json に書かなかった項目の値。地域（location）だけは既定値がなく、config.json に必ず書く
const DEFAULTS = {
  host: '0.0.0.0',
  port: 8080,
  location: null,
  hue: { bridgeIp: '', appKey: '' },
};

export function loadConfig() {
  const user = existsSync(CONFIG_PATH) ? JSON.parse(readFileSync(CONFIG_PATH, 'utf8')) : {};
  return { ...DEFAULTS, ...user, hue: { ...DEFAULTS.hue, ...user.hue } };
}

export function saveConfig(patch) {
  const current = existsSync(CONFIG_PATH) ? JSON.parse(readFileSync(CONFIG_PATH, 'utf8')) : {};
  const next = { ...current, ...patch };
  writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2) + '\n');
  return next;
}
