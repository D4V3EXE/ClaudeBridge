# ClaudeBridge

ClaudeBridge shares one Claude Code terminal session across multiple machines.

```text
Windows PC
Claude Code process
↓
ClaudeBridge server
↓
LAN / WebSocket
↓
MacBook or Windows terminal client
```

The server starts `claude` once, keeps it alive, broadcasts output to every connected client, forwards input from any client, restarts Claude Code if it exits, and requires a token.

## Install

Install Node.js 20 or 22 LTS on each machine. `node-pty` is a native dependency and may fail on newer non-LTS Node releases until it catches up.

On the Windows PC:

```powershell
mkdir ClaudeBridge
cd ClaudeBridge
npm install -g .
claudebridge setup
```

By default the server binds to `127.0.0.1`, which is safest but local-only. For LAN access from the MacBook, bind it to the Windows PC LAN IP:

```powershell
claudebridge setup --host 192.168.1.123
```

Then start it:

```powershell
claudebridge start
claudebridge status
```

On the MacBook, from this project folder or from a published package:

```bash
npm install -g .
cc setup
cc
```

During `cc setup`, enter:

```json
{
  "host": "192.168.1.123",
  "port": 7777,
  "token": "the-token-from-windows-config"
}
```

The token is stored at:

```text
~/.claudebridge/config.json
```

## Windows local client

On the Windows PC:

```powershell
cc --local
```

This connects to `ws://127.0.0.1:7777`, so the PC also attaches to the shared ClaudeBridge session instead of running Claude Code directly.

## Commands

Server lifecycle:

```powershell
claudebridge start
claudebridge stop
claudebridge status
claudebridge restart
```

Client:

```bash
cc
cc --local
cc --host 192.168.1.123 --port 7777 --token secret
cc clients
cc lock
cc takeover
cc replay
cc restart
```

## Safer MacBook connection with SSH tunnel

Keep the server bound to local-only on Windows:

```powershell
claudebridge setup --host 127.0.0.1
claudebridge start
```

From the MacBook:

```bash
ssh -L 7777:localhost:7777 user@your-pc-ip
cc --local
```

## Notes

- The server runs `claude` through the user shell. Override it with `claudebridge setup --command "claude"` if needed.
- `node-pty` may require native build tools during installation.
- Do not bind ClaudeBridge to `0.0.0.0` unless you fully understand the exposure.
- The MVP keeps one live Claude Code session. Named sessions and `/project` switching are intentionally left for the next iteration.
