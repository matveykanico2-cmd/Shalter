# SHALTER TANKS

SHALTER TANKS is the planned 3D browser tank game integrated into the Shalter platform.

## Current integration target

- Repository: `matveykanico2-cmd/Shalter`
- Working branch: `shalter-tanks`
- Production branch: `main` (do not modify)
- Web platform: existing Shalter React/Vite client and NestJS API
- Native targets after the web game is stable: Android (Capacitor) and desktop (Tauri)

## Product goals

1. PlayCanvas-based 3D battlefield with independently rotating turrets, aiming, projectiles, collision, damage and destruction.
2. Multiple maps with spawn points, obstacles, cover and map-specific navigation.
3. Tank tech tree: nation/branch, vehicle tiers, unlock requirements, vehicle stats and garage.
4. PvP rooms for up to 12 human players, team battles, matchmaking/lobby, reconnect and server-authoritative match results.
5. Bots for practice and filling empty seats.
6. Keyboard/mouse, touch joystick/buttons and gamepad controls.
7. Shared account identity and persistent progression through Shalter services.
8. Mobile and desktop native shells only after browser gameplay and networking pass acceptance tests.

## Proposed architecture

- `apps/tanks-web/`: isolated browser game client (PlayCanvas + TypeScript + Vite).
- `apps/tanks-server/`: dedicated authoritative game server and room simulation.
- `packages/tanks-contract/`: versioned protocol, DTOs and shared validation.
- Shalter API integration: authenticate through a short-lived game ticket; never expose Shalter session secrets to the game client.
- Persistent data: player profile, owned vehicles, unlocks, match history and inventory stored server-side.
- Realtime transport: WebSocket for authoritative state/events. Evaluate WebRTC only if peer-to-peer transport is still useful; competitive outcomes must remain server-authoritative.
- Assets: versioned game asset bundles served through the configured asset origin/CDN.

The dedicated game server should be isolated from the Shalter chat/API process so match crashes or load spikes cannot take down messaging.

## Server configuration

Do not assume the IP address alone identifies a ready endpoint. Configure the public HTTPS/WSS origin after checking DNS, firewall, TLS certificate and the actual service ports.

Example environment variables (placeholders, not active credentials):

```dotenv
SHALTER_TANKS_PUBLIC_URL=https://games.example.com
SHALTER_TANKS_WS_URL=wss://games.example.com/ws
SHALTER_TANKS_BIND_HOST=127.0.0.1
SHALTER_TANKS_PORT=3100
SHALTER_TANKS_MAX_PLAYERS_PER_ROOM=12
SHALTER_TANKS_AUTH_MODE=shalter-ticket
```

The supplied VPS address `78.17.98.93` is the intended host candidate. Do not hard-code it into the browser bundle; use a configurable HTTPS/WSS domain.

## Current implementation status

- [x] Add the project architecture and delivery roadmap.
- [x] Add an original playable 3D training-range prototype as a Shalter built-in game.
- [x] Register SHALTER TANKS in the existing authenticated games catalog.
- [x] Add desktop keyboard/mouse controls and a mobile touch joystick/fire controls.
- [ ] Verify the game with a full Shalter API + web build and browser/device testing.
- [ ] Replace the prototype's training targets with complete bot AI and match rules.
- [ ] Add persistent garage, tank progression, multiple maps and authoritative multiplayer.
- [ ] Build and test Android and desktop packages.

The current prototype is a first playable slice, not a finished Blitz-scale game. It uses a browser-loaded Three.js module and a client-side training simulation. It does not yet provide real multiplayer, account-backed tank progression, authoritative combat, full mobile camera controls or offline asset packaging. These are explicit next milestones, not features claimed as complete.

## Milestones and acceptance criteria

### 0 — Repository and rights audit
- Keep all work on `shalter-tanks`.
- Confirm source-code and asset licences before importing third-party files.
- Keep upstream attribution and notices when reuse is permitted.
- Verify the existing Shalter games catalog and authentication contracts.

### 1 — Playable browser prototype
- Load a 3D scene, drive one tank, rotate its turret and fire.
- Add collision, health, reload and respawn.
- Add one test map and touch controls.
- Run locally without requiring the production VPS.

### 2 — Full game loop
- Garage, tank classes/branches, unlock progression and multiple maps.
- Bots, team modes, match results and persistent player profile.
- Performance profiles for desktop and mobile browsers.

### 3 — Online production
- Authoritative server simulation, rooms up to 12 players, reconnect and anti-cheat validation.
- HTTPS/WSS, TURN/STUN only where required, monitoring, logs, backups and load tests.
- Deploy to the VPS only after access and service health are verified.

### 4 — Native applications
- Android APK/AAB through the existing Capacitor setup.
- Windows/Linux desktop packages through the existing Tauri setup.
- Native lifecycle, safe-area, input, graphics and update testing.
- Reuse the same game client and account/progression services.

## Important upstream dependency gate

The upstream candidate `https://github.com/skilltanki/game` currently reports no repository licence and has no root `LICENSE` file. Its README describes a PlayCanvas PWA and self-hosted Bun/Hono + Redis + MongoDB + MinIO backend, but that is not permission to redistribute its code or assets. Obtain explicit permission or a suitable licence before copying any upstream source or assets. Until then, use this document as the implementation specification and build original code/assets.

## Definition of done

The game is not considered complete merely because the 3D scene loads. Release requires repeatable gameplay, stable 12-player tests, server-side result validation, persistence, mobile/desktop controls, security review, monitoring, deployment documentation and successful native builds.

## Expanded launch scope (requested)

The first full content release is targeted at:

- **8 nations:** USSR, Germany, USA, United Kingdom, France, Japan, China and Sweden.
- **20 original maps:** Sandstorm, Black Forest, Northern Frontier, Ghost City, Steelworks, Tropical Island, Mountain Gorge, Seaport, Abandoned Village, Red Valley, Railway Junction, Stone Bridge, Swamp, Frozen Harbor, Military Base, Open Steppe, Night Metropolis, Canal District, Volcanic Rim and Archipelago.
- **30+ original vehicles for the first substantial release**, with a long-term target of 100+ vehicles. Vehicles are grouped into light, medium, heavy and tank-destroyer classes; artillery is a separate optional mode/design track.
- **10 progression tiers**, nation-specific research branches, vehicle unlocks, modules and equipment.
- **Economy:** credits earned in battles and missions, research XP, free XP and optional premium gold. Premium currency must not be required to remain competitive; no pay-to-win stat advantages.
- **Garage and collection:** owned vehicles, compare view, crew, equipment, camouflage, decals and vehicle statistics.
- **Modes:** 7v7 random battles, team battles, base capture, training with bots, custom rooms and later clan/tournament modes.
- **Live services:** daily/weekly missions, achievements, match history, leaderboards, seasons and fair rewards.
- **Cross-platform:** browser first, then Android APK/AAB and Windows/Linux desktop packages using the existing Capacitor/Tauri shells.

All nation names and vehicle designs are fictionalized/original game content inspired by broad real-world tank design eras. Do not copy protected game assets, maps, names/logos or third-party source code without permission.

This scope is a product target, not a claim that the content is implemented. Implementation remains gated by the repository's active core-migration feature freeze. Do not add gameplay code or alter production behaviour until that freeze is lifted and the API/web contracts are verified.
