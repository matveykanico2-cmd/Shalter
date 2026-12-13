# Shalter Tanks Online

Standalone multiplayer tank-game prototype inside the Shalter repository. The production messenger and its API are not modified.

## Features in this slice

- Russian-language responsive garage, tank selection, room lobby and battle HUD.
- Real-time WebSocket rooms with six tank slots; friends can join with a six-character room code.
- Server-authoritative movement, aiming, projectiles, hit points, respawns and team score.
- Five AI commanders fill open slots. Bots use grid A* navigation around obstacles, target selection, predictive aiming, line-of-sight checks and projectile evasion.
- Team chat, scoreboard, desktop keyboard/mouse controls and mobile movement/fire controls.
- Original canvas battlefield art; no third-party game assets.

## Run locally

Requirements: Node.js 22+ and npm.

```bash
cd experiments/shalter-tanks-online
npm install
npm run dev
```

Open http://localhost:5173. Share the same LAN address and port with a friend to join the same room. The first player creates a room; the room code appears in the lobby. A second player enters that code using **Создать комнату** on the home screen.

Production preview:

```bash
npm run build
npm start
```

## Controls

- W / A / S / D or arrow keys — drive and turn.
- Mouse — aim the turret.
- Left mouse button or Space — fire.
- Mobile — left virtual stick and fire button.
- Enter a room code to join a friend's match.

## Architecture

- `server.js` starts Vite and a WebSocket server on the same HTTP port.
- The server simulates the match at 20 ticks per second; clients send input only and receive authoritative snapshots.
- Bot navigation runs on a 50-unit grid and recomputes routes when targets move or line of sight is blocked.

## Reference and licensing

The bot-navigation approach was informed by the public project [Flare Tanks](https://github.com/yoshihicode/flare-tanks), which documents server-side bot logic, A* navigation and authoritative WebSocket rooms. This prototype is an independent implementation and does not copy its source or assets. Check the upstream repository's license before reusing any code.

This is an early playable prototype, not a production-ready ranked service. It still needs load tests, robust anti-cheat/input validation, persistence, reconnect handling, matchmaker and deployment configuration.
