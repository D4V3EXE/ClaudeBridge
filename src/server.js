import os from 'node:os';
import process from 'node:process';
import pty from 'node-pty';
import { WebSocketServer } from 'ws';
import { getLocalAddress, loadConfig } from './config.js';

const config = loadConfig({ create: true, role: 'server' });
const clients = new Map();
const transcript = [];
const maxTranscriptBytes = 1024 * 1024;
let transcriptBytes = 0;
let ptyProcess = null;
let restartTimer = null;
let lockOwner = null;

function appendTranscript(data) {
  transcript.push(data);
  transcriptBytes += Buffer.byteLength(data);
  while (transcriptBytes > maxTranscriptBytes && transcript.length > 0) {
    transcriptBytes -= Buffer.byteLength(transcript.shift());
  }
}

function broadcast(message) {
  const payload = typeof message === 'string' ? message : JSON.stringify(message);
  for (const client of clients.values()) {
    if (client.ws.readyState === client.ws.OPEN) client.ws.send(payload);
  }
}

function sendOutput(data) {
  appendTranscript(data);
  broadcast({ type: 'output', data });
}

function startClaude() {
  if (ptyProcess) return;
  const shell = os.platform() === 'win32' ? 'powershell.exe' : process.env.SHELL || 'bash';
  const command = process.env.CLAUDEBRIDGE_COMMAND || config.command || 'claude';
  const args = os.platform() === 'win32'
    ? ['-NoLogo', '-NoProfile', '-Command', command]
    : ['-lc', command];

  try {
    ptyProcess = pty.spawn(shell, args, {
      name: 'xterm-256color',
      cols: 120,
      rows: 36,
      cwd: process.cwd(),
      env: { ...process.env, TERM: 'xterm-256color' }
    });
  } catch (err) {
    sendOutput(`\r\n[ClaudeBridge] failed to start Claude Code: ${err.message}; retrying in 5s\r\n`);
    restartTimer = setTimeout(() => {
      restartTimer = null;
      startClaude();
    }, 5000);
    return;
  }

  sendOutput(`\r\n[ClaudeBridge] started Claude Code pid ${ptyProcess.pid}\r\n`);
  ptyProcess.onData(sendOutput);
  ptyProcess.onExit(({ exitCode }) => {
    sendOutput(`\r\n[ClaudeBridge] Claude Code exited (${exitCode}); restarting in 2s\r\n`);
    ptyProcess = null;
    restartTimer = setTimeout(() => {
      restartTimer = null;
      startClaude();
    }, 2000);
  });
}

function stopClaude() {
  if (restartTimer) clearTimeout(restartTimer);
  restartTimer = null;
  if (ptyProcess) {
    ptyProcess.kill();
    ptyProcess = null;
  }
}

function commandResponse(client, text) {
  client.ws.send(JSON.stringify({ type: 'output', data: `\r\n[ClaudeBridge] ${text}\r\n` }));
}

function handleControl(client, msg) {
  if (msg.command === 'clients') {
    const lines = [...clients.values()].map((item) => {
      const marker = item.id === lockOwner ? ' typing' : '';
      return `${item.name} ${item.remote}${marker}`;
    });
    commandResponse(client, `clients:\r\n${lines.join('\r\n')}`);
    return;
  }
  if (msg.command === 'lock') {
    if (!lockOwner) lockOwner = client.id;
    commandResponse(client, lockOwner === client.id ? 'keyboard locked to this client' : 'keyboard already locked by another client');
    return;
  }
  if (msg.command === 'takeover') {
    lockOwner = client.id;
    broadcast({ type: 'output', data: `\r\n[ClaudeBridge] keyboard control moved to ${client.name}\r\n` });
    return;
  }
  if (msg.command === 'restart') {
    broadcast({ type: 'output', data: '\r\n[ClaudeBridge] restarting Claude Code\r\n' });
    stopClaude();
    startClaude();
    return;
  }
  if (msg.command === 'replay') {
    client.ws.send(JSON.stringify({ type: 'output', data: transcript.join('') }));
    return;
  }
  commandResponse(client, `unknown command: ${msg.command}`);
}

const server = new WebSocketServer({
  host: config.host,
  port: Number(config.port)
});

server.on('connection', (ws, request) => {
  let client = null;
  const authTimer = setTimeout(() => {
    if (!client) ws.close(1008, 'auth timeout');
  }, 5000);

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      ws.close(1003, 'bad json');
      return;
    }

    if (!client) {
      if (msg.type !== 'auth' || msg.token !== config.token) {
        ws.close(1008, 'bad token');
        return;
      }
      clearTimeout(authTimer);
      client = {
        id: cryptoRandom(),
        ws,
        name: msg.clientName || 'client',
        remote: request.socket.remoteAddress
      };
      clients.set(client.id, client);
      ws.send(JSON.stringify({
        type: 'hello',
        clients: clients.size,
        transcriptBytes,
        host: config.host,
        port: config.port
      }));
      if (transcript.length) ws.send(JSON.stringify({ type: 'output', data: transcript.join('') }));
      broadcast({ type: 'output', data: `\r\n[ClaudeBridge] ${client.name} connected (${clients.size} clients)\r\n` });
      startClaude();
      return;
    }

    if (msg.type === 'input') {
      if (lockOwner && lockOwner !== client.id) {
        commandResponse(client, 'keyboard is locked; use cc takeover to claim it');
        return;
      }
      if (ptyProcess) ptyProcess.write(msg.data ?? '');
      return;
    }

    if (msg.type === 'resize' && ptyProcess) {
      ptyProcess.resize(Number(msg.cols) || 80, Number(msg.rows) || 24);
      return;
    }

    if (msg.type === 'control') handleControl(client, msg);
  });

  ws.on('close', () => {
    clearTimeout(authTimer);
    if (!client) return;
    clients.delete(client.id);
    if (lockOwner === client.id) lockOwner = null;
    broadcast({ type: 'output', data: `\r\n[ClaudeBridge] ${client.name} disconnected (${clients.size} clients)\r\n` });
  });
});

server.on('listening', () => {
  console.log(`ClaudeBridge listening on ${config.host}:${config.port}`);
  if (config.host === '127.0.0.1' || config.host === 'localhost') {
    console.log(`Local-only binding. For LAN access run: claudebridge setup --host ${getLocalAddress()}`);
  }
});

process.on('SIGINT', () => {
  stopClaude();
  process.exit(0);
});
process.on('SIGTERM', () => {
  stopClaude();
  process.exit(0);
});

function cryptoRandom() {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}
