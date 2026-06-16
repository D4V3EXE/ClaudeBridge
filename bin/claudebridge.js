#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import {
  CONFIG_DIR,
  DEFAULT_CONFIG,
  ensureConfigDir,
  getLocalAddress,
  loadConfig,
  pidPath,
  saveConfig,
  tokenPreview
} from '../src/config.js';

const command = process.argv[2] ?? 'help';

function usage() {
  console.log(`ClaudeBridge server

Usage:
  claudebridge setup [--host <ip>] [--port <port>] [--token <token>]
  claudebridge start
  claudebridge stop
  claudebridge status
  claudebridge restart

Config: ${path.join(CONFIG_DIR, 'config.json')}`);
}

function readPid() {
  try {
    return Number(fs.readFileSync(pidPath(), 'utf8').trim());
  } catch {
    return 0;
  }
}

function isAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function parseOptions(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i];
    if (item === '--host') options.host = argv[++i];
    else if (item === '--port') options.port = Number(argv[++i]);
    else if (item === '--token') options.token = argv[++i];
    else if (item === '--command') options.command = argv[++i];
  }
  return options;
}

async function setup() {
  const existing = loadConfig({ create: false }) ?? {};
  const options = parseOptions(process.argv.slice(3));
  const config = {
    ...DEFAULT_CONFIG,
    ...existing,
    ...options,
    role: 'server'
  };
  saveConfig(config);
  console.log(`ClaudeBridge server config written to ${path.join(CONFIG_DIR, 'config.json')}`);
  console.log(`Bind: ${config.host}:${config.port}`);
  console.log(`Token: ${config.token}`);
  console.log(`LAN address hint: ws://${getLocalAddress()}:${config.port}`);
}

function start() {
  ensureConfigDir();
  const config = loadConfig({ create: true, role: 'server' });
  const pid = readPid();
  if (isAlive(pid)) {
    console.log(`ClaudeBridge is already running (pid ${pid}).`);
    return;
  }

  const serverFile = fileURLToPath(new URL('../src/server.js', import.meta.url));
  const outFile = path.join(CONFIG_DIR, 'server.log');
  const out = fs.openSync(outFile, 'a');
  const child = spawn(process.execPath, [serverFile], {
    detached: true,
    stdio: ['ignore', out, out],
    env: { ...process.env, CLAUDEBRIDGE_ROLE: 'server' },
    windowsHide: true
  });
  child.unref();
  fs.writeFileSync(pidPath(), String(child.pid));
  console.log(`ClaudeBridge started (pid ${child.pid}).`);
  console.log(`Listening on ${config.host}:${config.port}. Token ${tokenPreview(config.token)}.`);
  console.log(`Log: ${outFile}`);
}

function stop() {
  const pid = readPid();
  if (!isAlive(pid)) {
    console.log('ClaudeBridge is not running.');
    return;
  }
  process.kill(pid);
  try {
    fs.rmSync(pidPath());
  } catch {
    // PID file is best-effort cleanup.
  }
  console.log(`ClaudeBridge stopped (pid ${pid}).`);
}

function status() {
  const config = loadConfig({ create: false });
  const pid = readPid();
  const alive = isAlive(pid);
  console.log(alive ? `running pid=${pid}` : 'stopped');
  if (config) {
    console.log(`config host=${config.host} port=${config.port} token=${tokenPreview(config.token)}`);
  }
}

async function probe() {
  const config = loadConfig({ create: false });
  if (!config) return;
  await new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${config.port}`);
    const timer = setTimeout(() => {
      ws.close();
      resolve();
    }, 1000);
    ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', token: config.token, clientName: 'status' })));
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'hello') {
          console.log(`clients=${msg.clients} transcriptBytes=${msg.transcriptBytes}`);
        }
      } catch {
        // Ignore probe parse errors.
      }
      clearTimeout(timer);
      ws.close();
      resolve();
    });
    ws.on('error', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

if (command === 'setup') await setup();
else if (command === 'start') start();
else if (command === 'stop') stop();
else if (command === 'status') {
  status();
  await probe();
} else if (command === 'restart') {
  stop();
  setTimeout(start, 500);
} else {
  usage();
}
