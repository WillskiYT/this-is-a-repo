# Blue Bear Candy Co.

A 2-player online co-op game about an absolutely legitimate candy company. Production starts at 2:13 AM.

**Stage 1 of 6 is done:** two players can join online, walk around the warehouse and see each other animated.

## Play

You need [Node.js](https://nodejs.org) 22 or newer. Your friend only needs a browser.

First time only:

```bash
npm install
```

### With a friend on another computer

```bash
npm run online
```

It prints a link ending in `trycloudflare.com`. Open it, choose **Open a new warehouse**, press Esc, and use **Copy invite link** to send your friend straight to your room. The link lasts until you close the window. The first run downloads Cloudflare's free tunnel program; no account is needed.

### On your own computer or home network

```bash
npm start
```

Open http://localhost:2130. Someone on the same network can use your computer's local address with `:2130` on the end.

## Controls

| Key | Does |
| --- | --- |
| WASD, mouse | Move and look |
| Shift, Space, C | Sprint, jump, crouch |
| E | Use (try the ventilation breaker) |
| R | Respirator on or off |
| Q | Mark a spot for your friend |
| 1, 2, 3 | Wave, point, dance |
| Esc | Menu: room code, settings, clock out |

If it runs slowly, set Graphics to Low. If someone disconnects, the night pauses and they return to the same spot, on the same computer or another one, with the same code. Rooms live in the server's memory, so closing the server ends them; saving comes in stage 5.

## Working on it

```bash
npm run dev
```

Live reload at http://localhost:5173. Tuning numbers (speeds, timers) are in `shared/config.ts`.

| Folder | Holds |
| --- | --- |
| `client/` | The game in the browser: rendering, sound, input, menus. `client/world/` is the warehouse |
| `server/` | Rooms, and everything shared that players must agree on |
| `shared/` | Message formats, tuning numbers and movement smoothing used by both |
| `tools/` | Launchers, and the scripts that made the 3D models |

`npm test` checks types and rules. `npm run build` then `npm run test:game` plays the game in two real browsers with 100 ms of simulated lag (needs `npm i --no-save playwright` and `npx playwright install chromium`). To feel lag yourself, start the server with `LAG_MS=50`.

## Stages

1. **Done:** two players online in the warehouse
2. Van and town
3. Production line
4. Orders, customers and the full night
5. Suspicion, inspections, upgrades, saving
6. Lighting, sound and performance polish
