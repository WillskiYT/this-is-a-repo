# Blue Bear Candy Co.

A co-op game for one or two players about an absolutely legitimate candy company. Production starts at 2:13 AM.

**Stage 3 of 6 is done:** make the candy, box it, load the van, and leave it at the right doors in town, alone or with a friend online.

## Play

### The ready-to-play folder

You need [Node.js](https://nodejs.org) 18 or newer. Your friend only needs a browser. There is nothing to install, and it is made to work on Macs back to macOS 10.15.

Open a terminal in the `BlueBearCandyCo` folder:

```bash
node play.mjs
```

The game opens in your browser. Choose **Play solo**, or **Host for two** and send your friend the invite link from the Esc menu. You can also invite someone in the middle of a solo night. The link lasts until you close the terminal. The first run downloads Cloudflare's free tunnel program; no account is needed.

`node play.mjs --solo` skips the link. Someone on your network can then use your computer's local address with `:2130` on the end.

### From a web page, with no server

`docs/` holds a copy that needs no game server, ready for GitHub Pages: in the repository's **Settings > Pages**, choose **Deploy from a branch**, the branch that holds the game, and the folder `/docs`. Anyone with the address can play.

There, the tab that hosts the night also runs it, and the two browsers talk straight to each other. PeerJS's free public service introduces them. Keep the host's tab open: closing it ends the night. Some school and work networks block direct connections.

After changing the game, run `npm run pages` and commit `docs/`.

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
| G, or hold and release the left button | Put the box down (or an ingredient back), or throw the box | |
| Space | Jump, climb into the open back | Handbrake |
| F, H | | Headlights, horn |
| M | Town map | Town map (co-driver, or when stopped) |
| T | | Put a tipped van back on its wheels |
| Shift, C, R | Sprint, crouch, respirator | |
| Q; 1, 2, 3 | Mark a spot; wave, point, dance | Mark a spot |
| Esc | Menu: tonight's job, invite, bring the van home, settings | |

A night so far: make candy (below), pack it, open the roller door and the back doors, load boxes, drive to the address on the slip and leave them on the glowing doormat. Shut the back doors first. Two packed boxes are left over from last night. The van's side mirrors work, and the dashboard screen shows a reversing camera with guide lines that bend with the wheels.

### Making candy

Press **E** to take a post, and again to leave it. The list on the left says what the line needs; red means now.

1. **Suit up:** take clean gloves by the breaker. They get dirty outside. Dirty gloves, or no respirator, cost quality.
2. **Mix:** carry the ingredients on the screen to the vat, then hold the left button to tip them in and let go at the number. Too much or too little costs quality; the vat can be drained. **Regret Extract** you mix yourself at the chemistry bench: choose vials with **A** and **D** (or by looking), pour them in the order on the card, then swirl the flask with the mouse. A wrong vial fizzes over and you start again.
3. **Cook, two people:** one moves the mouse in circles to stir. The other turns the gas with **A** and **D** and is the only one who sees the dial. The gas supply wavers.
4. **Pour, two people:** set a mould under the spout. One holds the left button at the tap, the other slides the tray with **A** and **D** until all three lanes are full. A vat fills three trays.
5. **Cool:** slide the tray into the rack. Keep the fans on, and fetch it before it goes hard.
6. **Bag:** put an empty box and the tray on the packing table. At the scale, hold the left button and let go at 250 g. Four bags fill a box.

Alone, clip the paddle to the motor (it is slower, and jams until you kick it), and slide the tray yourself while you pour.

The game lowers its graphics by itself if it runs slowly, until you pick a level in Settings. **Auto** hands that job back to it. Esc really pauses a solo night; with two players the night goes on. If someone disconnects, the night pauses and they return to the same spot, on the same computer or another one, with the same code. Rooms live in the server's memory, so closing the server ends them; saving comes in stage 5.

## Working on it

```bash
npm run dev
```

Live reload at http://localhost:5173. Tuning numbers (speeds, timers) are in `shared/config.ts`.

| Folder | Holds |
| --- | --- |
| `client/` | The game in the browser: rendering, sound, input, menus. `client/world/` is the warehouse and the town, `client/sim.ts` the van and box physics |
| `server/` | Rooms, and everything shared that players must agree on: doors, seats, who holds which box, deliveries, and the production line (`server/line.ts`) |
| `shared/` | Message formats, tuning numbers and movement smoothing used by both |
| `tools/` | Development scripts, and the ones that made the 3D models |
| `docs/` | The built copy for GitHub Pages. Made by `npm run pages`, not edited by hand; its networking is in `client/direct.ts` |
| `play.mjs` | Starts the game and opens the public link |

The driver's computer runs the van and box physics; everyone else follows it, and it moves to the other computer if the driver leaves.

After `node tools/fetch-assets.mjs`, run `node tools/slim-town-props.mjs` to thin out the street furniture again.

`npm test` checks types and rules. `npm run build` then `npm run test:game` plays the game, van and production line included, in two real browsers with 100 ms of simulated lag (needs `npm i --no-save playwright` and `npx playwright install chromium`). `npm run pages` then `npm run test:pages` checks the copy without a server; `PAGES=1` in front of the other game tests runs them on it too. To feel lag yourself, start the server with `LAG_MS=50`.

## Stages

1. **Done:** two players online in the warehouse
2. **Done:** van, town and delivering boxes
3. **Done:** production line, side mirrors and reversing camera
4. Orders, customers and the full night
5. Suspicion, the patrol car, inspections, upgrades, saving
6. Lighting, sound and performance polish
