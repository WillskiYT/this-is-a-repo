# Blue Bear Candy Co.

A 2-player online co-op game about an absolutely legitimate candy company. Production starts at 2:13 AM.

**Stage 1 of 6 is done:** two players can join online, walk around the warehouse and see each other animated.

## Play

### The ready-to-play folder

You need [Node.js](https://nodejs.org) 18 or newer. Your friend only needs a browser. There is nothing to install, and it is made to work on Macs back to macOS 10.15.

Open a terminal in the `BlueBearCandyCo` folder:

```bash
node play.mjs
```

The game opens in your browser. Choose **Open a new warehouse**, press Esc, and use **Copy invite link** to send your friend straight to your room. The link lasts until you close the terminal. The first run downloads Cloudflare's free tunnel program; no account is needed.

`node play.mjs --solo` skips the link. Someone on your network can then use your computer's local address with `:2130` on the end.

### From this repository

You need Node.js 20.19 or newer, and macOS 12 or newer on a Mac.

```bash
npm install
```

Then `npm run online` to play with a friend, or `npm start` for this computer only. `npm run pack` makes the ready-to-play folder in `release/`.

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

The game lowers its graphics by itself if it runs slowly, until you pick a level in Settings. If someone disconnects, the night pauses and they return to the same spot, on the same computer or another one, with the same code. Rooms live in the server's memory, so closing the server ends them; saving comes in stage 5.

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
| `tools/` | Development scripts, and the ones that made the 3D models |
| `play.mjs` | Starts the game and opens the public link |

`npm test` checks types and rules. `npm run build` then `npm run test:game` plays the game in two real browsers with 100 ms of simulated lag (needs `npm i --no-save playwright` and `npx playwright install chromium`). To feel lag yourself, start the server with `LAG_MS=50`.

## Stages

1. **Done:** two players online in the warehouse
2. Van and town
3. Production line
4. Orders, customers and the full night
5. Suspicion, inspections, upgrades, saving
6. Lighting, sound and performance polish
