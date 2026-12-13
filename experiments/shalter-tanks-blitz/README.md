# SHALTER TANKS — Blitz-style standalone client

An isolated browser-game workbench inside the Shalter repository. This is original code and procedural placeholder art; it does not import third-party game assets.

## Local development

Requirements: Node.js 22+ and npm.

```bash
cd experiments/shalter-tanks-blitz
npm install
npm run dev
```

Open the local URL printed by Vite (normally http://localhost:5173).

Build check:

```bash
npm run build
npm run preview
```

For LAN testing, Vite binds to 0.0.0.0. Open the computer's LAN IP and port 5173 from another device on the same network.

## Current playable slice

- Responsive garage screen with selectable fictional vehicles.
- Vehicle stat display and local silver reward counter.
- Three.js 3D battlefield with procedural terrain, obstacles and trees.
- Player tank movement, turret aiming, firing and chase camera.
- Six simple AI opponents, hit points, reload and battle result.
- Keyboard/mouse and basic mobile joystick/fire input.
- No backend, accounts, real PvP, persistence across devices, or production anti-cheat yet.

## Planned production roadmap

1. Combat foundation: robust collision, terrain navigation, ricochet/penetration model, hit zones, module damage, server-independent deterministic simulation.
2. Content: 8 original nation-inspired tech trees, 30+ original vehicles for first release, 20 authored maps, equipment and crews.
3. Progression: account profile, garage inventory, research, credits, missions, battle pass and fair premium economy.
4. Online: dedicated authoritative room server, 7v7 matchmaking, reconnect, server-side rewards and anti-cheat.
5. Platform: Shalter account-ticket integration, Dokploy deployment, Android and desktop packaging.

The target is a substantial original tank game inspired by the genre, not a copy of World of Tanks Blitz. All models, maps, names, UI and sounds must be original or separately licensed.

## Integration note

This experiment is intentionally isolated from Shalter API and production behavior while the repository's core-migration feature freeze is active. Do not merge it into the production game catalog or add backend modules until the freeze is lifted and API contracts are verified.
