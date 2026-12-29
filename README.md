# Blue Bear Candy Co.

A co-op game for one or two players about an absolutely legitimate candy company. Production starts at 2:13 AM.

**Stage 2 of 6 is done:** load the van, drive into town and leave boxes at the right doors, alone or with a friend online.

## Play

### The ready-to-play folder

You need [Node.js](https://nodejs.org) 18 or newer. Your friend only needs a browser. There is nothing to install, and it is made to work on Macs back to macOS 10.15.

Open a terminal in the `BlueBearCandyCo` folder:

```bash
node play.mjs
```

The game opens in your browser. Choose **Play solo**, or **Host for two** and send your friend the invite link from the Esc menu. You can also invite someone in the middle of a solo night. The link lasts until you close the terminal. The first run downloads Cloudflare's free tunnel program; no account is needed.

`node play.mjs --solo` skips the link. Someone on your network can then use your computer's local address with `:2130` on the end.

### From this repository

You need Node.js 20.19 or newer, and macOS 12 or newer on a Mac.

```bash
npm install
```

Then `npm run online` to play with a friend, or `npm start` for this computer only. `npm run pack` makes the ready-to-play folder in `release/`.

## Controls

| Key | On foot | In the van |
| --- | --- | --- |
| WASD, mouse | Move and look | Drive and look |
| E | Use, pick up a box, get in | Get out |
| G, or hold and release the left button | Put the box down, or throw it | |
| Space | Jump, climb into the open back | Handbrake |
| F, H | | Headlights, horn |
| M | Town map | Town map (co-driver, or when stopped) |
| T | | Put a tipped van back on its wheels |
| Shift, C, R | Sprint, crouch, respirator | |
| Q; 1, 2, 3 | Mark a spot; wave, point, dance | Mark a spot |
| Esc | Menu: tonight's job, invite, bring the van home, settings | |

A night so far: open the roller door and the back doors, load boxes, drive to the address on the slip and leave them on the glowing doormat. Shut the back doors first.

The game lowers its graphics by itself if it runs slowly, until you pick a level in Settings. **Auto** hands that job back to it. Esc really pauses a solo night; with two players the night goes on. If someone disconnects, the night pauses and they return to the same spot, on the same computer or another one, with the same code. Rooms live in the server's memory, so closing the server ends them; saving comes in stage 5.

## Working on it

```bash
npm run dev
```

Live reload at http://localhost:5173. Tuning numbers (speeds, timers) are in `shared/config.ts`.

| Folder | Holds |
| --- | --- |
| `client/` | The game in the browser: rendering, sound, input, menus. `client/world/` is the warehouse and the town, `client/sim.ts` the van and box physics |
| `server/` | Rooms, and everything shared that players must agree on: doors, seats, who holds which box, deliveries |
| `shared/` | Message formats, tuning numbers and movement smoothing used by both |
| `tools/` | Development scripts, and the ones that made the 3D models |
| `play.mjs` | Starts the game and opens the public link |

The driver's computer runs the van and box physics; everyone else follows it, and it moves to the other computer if the driver leaves.

After `node tools/fetch-assets.mjs`, run `node tools/slim-town-props.mjs` to thin out the street furniture again.

`npm test` checks types and rules. `npm run build` then `npm run test:game` plays the game, van included, in two real browsers with 100 ms of simulated lag (needs `npm i --no-save playwright` and `npx playwright install chromium`). To feel lag yourself, start the server with `LAG_MS=50`.

## Stages

1. **Done:** two players online in the warehouse
2. **Done:** van, town and delivering boxes
3. Production line
4. Orders, customers and the full night
5. Suspicion, the patrol car, inspections, upgrades, saving
6. Lighting, sound and performance polish
