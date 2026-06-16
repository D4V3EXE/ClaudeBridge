import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const CONFIG_DIR = path.join(os.homedir(), '.claudebridge');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');
const PID_FILE = path.join(CONFIG_DIR, 'claudebridge.pid');

export const DEFAULT_CONFIG = {
  host: '127.0.0.1',
  port: 7777,
  token: '',
  command: 'claude'
};

export function ensureConfigDir() {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
}

export function pidPath() {
  ensureConfigDir();
  return PID_FILE;
}

export function configPath() {
  ensureConfigDir();
  return CONFIG_FILE;
}

export function randomToken() {
  return crypto.randomBytes(24).toString('base64url');
}

export function loadConfig({ create = false, role = undefined } = {}) {
  ensureConfigDir();
  let loaded = null;
  try {
    loaded = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch {
    if (!create) return null;
  }
  const config = {
    ...DEFAULT_CONFIG,
    token: randomToken(),
    ...loaded
  };
  if (!config.token) config.token = randomToken();
  if (role) config.role = role;
  if (create && !loaded) saveConfig(config);
  return config;
}

export function saveConfig(config) {
  ensureConfigDir();
  const normalized = {
    ...DEFAULT_CONFIG,
    ...config,
    port: Number(config.port || DEFAULT_CONFIG.port)
  };
  if (!normalized.token) normalized.token = randomToken();
  fs.writeFileSync(CONFIG_FILE, `${JSON.stringify(normalized, null, 2)}\n`, { mode: 0o600 });
  return normalized;
}

export function tokenPreview(token) {
  if (!token) return '<missing>';
  return `${token.slice(0, 6)}...${token.slice(-4)}`;
}

export function getLocalAddress() {
  const interfaces = os.networkInterfaces();
  for (const addresses of Object.values(interfaces)) {
    for (const address of addresses ?? []) {
      if (address.family === 'IPv4' && !address.internal) return address.address;
    }
  }
  return '127.0.0.1';
}

export function parseCliOptions(args) {
  const options = {};
  for (let i = 0; i < args.length; i += 1) {
    const item = args[i];
    if (item === '--host') options.host = args[++i];
    else if (item === '--port') options.port = Number(args[++i]);
    else if (item === '--token') options.token = args[++i];
    else if (item === '--local') options.local = true;
    else if (item === '--name') options.clientName = args[++i];
  }
  return options;
}
