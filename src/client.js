import os from 'node:os';
import process from 'node:process';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import WebSocket from 'ws';
import { configPath, loadConfig, parseCliOptions, saveConfig } from './config.js';

function clientName() {
  return `${os.hostname()}:${process.platform}`;
}

export async function setupClient(args) {
  const options = parseCliOptions(args);
  const rl = readline.createInterface({ input, output });
  const current = loadConfig({ create: false }) ?? {};
  const hostAnswer = options.host ?? await rl.question(`ClaudeBridge host [${current.host ?? '127.0.0.1'}]: `);
  const portAnswer = options.port ?? await rl.question(`Port [${current.port ?? 7777}]: `);
  const tokenAnswer = options.token ?? await rl.question('Token: ');
  const host = hostAnswer || current.host || '127.0.0.1';
  const portText = portAnswer || current.port || 7777;
  const token = tokenAnswer || current.token;
  rl.close();
  const config = saveConfig({
    ...current,
    host,
    port: Number(portText),
    token,
    role: 'client'
  });
  console.log(`ClaudeBridge client config written to ${configPath()}`);
  console.log(`Connects to ws://${config.host}:${config.port}`);
}

function usage() {
  console.log(`ClaudeBridge client

Usage:
  cc
  cc --local
  cc --host <ip> --port 7777 --token <token>
  cc setup
  cc clients
  cc lock
  cc takeover
  cc replay
  cc restart`);
}

export async function runClient(args) {
  if (args.includes('--help') || args.includes('-h')) {
    usage();
    return;
  }

  const command = args.find((arg) => ['clients', 'lock', 'takeover', 'replay', 'restart'].includes(arg));
  const options = parseCliOptions(args);
  const config = {
    ...(loadConfig({ create: false }) ?? {}),
    ...options
  };
  if (options.local) config.host = '127.0.0.1';
  if (!config.host) config.host = '127.0.0.1';
  if (!config.port) config.port = 7777;

  if (!config.token) {
    console.error('Missing token. Run `cc setup` first, or pass --token.');
    process.exitCode = 1;
    return;
  }

  if (command) {
    await sendControl(config, command);
    return;
  }

  await attach(config);
}

async function sendControl(config, command) {
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://${config.host}:${config.port}`);
    let sent = false;
    let idleTimer = null;
    const done = (err) => {
      if (idleTimer) clearTimeout(idleTimer);
      ws.close();
      if (err) reject(err);
      else resolve();
    };
    const finishSoon = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => done(), 250);
    };
    ws.on('open', () => ws.send(JSON.stringify({ type: 'auth', token: config.token, clientName: clientName() })));
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'hello' && !sent) {
        sent = true;
        ws.send(JSON.stringify({ type: 'control', command }));
      }
      if (msg.type === 'output') {
        process.stdout.write(msg.data);
        if (sent) finishSoon();
      }
    });
    ws.on('error', done);
  }).catch((err) => {
    console.error(`cc ${command} failed: ${err.message}`);
    process.exitCode = 1;
  });
}

async function attach(config) {
  let rawMode = false;
  let reconnectDelay = 500;
  let closedByUser = false;

  const setRaw = (enabled) => {
    if (!process.stdin.isTTY) return;
    process.stdin.setRawMode(enabled);
    rawMode = enabled;
  };

  const restore = () => {
    if (rawMode) setRaw(false);
  };

  process.on('SIGINT', () => {
    closedByUser = true;
    restore();
    process.exit(0);
  });
  process.on('exit', restore);

  const connect = () => {
    const ws = new WebSocket(`ws://${config.host}:${config.port}`);
    let authenticated = false;

    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'auth', token: config.token, clientName: optionsName(config) }));
      if (process.stdin.isTTY) setRaw(true);
      process.stdout.write('\r\n[cc] connected\r\n');
      reconnectDelay = 500;
    });

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (msg.type === 'hello') {
        authenticated = true;
        sendResize(ws);
      }
      if (msg.type === 'output') process.stdout.write(msg.data);
    });

    ws.on('close', (code, reason) => {
      restore();
      if (closedByUser) return;
      const why = reason?.toString() || `code ${code}`;
      process.stdout.write(`\r\n[cc] disconnected (${why}); reconnecting...\r\n`);
      if (!authenticated && code === 1008) process.stdout.write('[cc] authentication failed; check token\r\n');
      setTimeout(connect, reconnectDelay);
      reconnectDelay = Math.min(reconnectDelay * 2, 5000);
    });

    ws.on('error', () => {
      // The close handler prints the reconnect message.
    });

    const onData = (chunk) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'input', data: chunk.toString('utf8') }));
      }
    };
    const onResize = () => sendResize(ws);
    process.stdin.on('data', onData);
    process.stdout.on('resize', onResize);
    ws.on('close', () => {
      process.stdin.off('data', onData);
      process.stdout.off('resize', onResize);
    });
  };

  connect();
  await new Promise(() => {});
}

function sendResize(ws) {
  if (ws.readyState !== WebSocket.OPEN || !process.stdout.isTTY) return;
  ws.send(JSON.stringify({
    type: 'resize',
    cols: process.stdout.columns || 80,
    rows: process.stdout.rows || 24
  }));
}

function optionsName(config) {
  return config.clientName || clientName();
}
