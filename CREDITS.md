# Credits

Every downloaded model, texture and reflection is CC0 (public domain). Credit is not required, but these people earned it. The customers' voices are not CC0; see below.

| Used for | Asset | Author | Source | License |
| --- | --- | --- | --- | --- |
| Workers: body, rig and animations | Universal Animation Library (Standard) | Quaternius | https://opengameart.org/content/universal-animation-library | CC0 1.0 |
| Workers: respirator | Gas Mask | Stratofortress | https://opengameart.org/content/gas-mask | CC0 1.0 |
| Customers: bodies, faces, skins, hair, eyes and most clothes | MakeHuman system assets | MakeHuman Community | https://static.makehumancommunity.org/assets/assetpacks.html | CC0 1.0 |
| Customers: suits, sweater, trousers, some shoes and the bob | `toigo_*` in the community clothes and hair packs | toigo, MRT | same | CC0 1.0 |
| Customers: glasses | `spamrakuen_*` in the community equipment packs | spamrakuen | same | CC0 1.0 |
| Customers: expressions | Face units pack | MakeHuman Community | same | CC0 1.0 |
| Warehouse and street props | The models listed in `tools/assets.json` | Poly Haven artists | https://polyhaven.com/models | CC0 1.0 |
| Floors, walls, roads and metal | The textures listed in `tools/assets.json` | Poly Haven artists | https://polyhaven.com/textures | CC0 1.0 |
| Reflections | The HDRI listed in `tools/assets.json` | Poly Haven artists | https://polyhaven.com/hdris | CC0 1.0 |

## Voices

The customers' voices were made with [ElevenLabs](https://elevenlabs.io) (model Eleven v4) on its free plan, which allows non-commercial use with this credit. To sell the game or anything made from it, record them again on a paid plan. The script and the cutting are in `tools/record-voices.ts`.

| Customer | ElevenLabs voice |
| --- | --- |
| Gary | Mister Gruff |
| Dolores | Nan |
| Mr. Finch | Giles |
| Wes | Will |
| Dan | Aaron |
| Brenda | Laura |

## Everything else

Direct connections between browsers: [PeerJS](https://peerjs.com), MIT License.

Fonts: Barlow Condensed (Jeremy Tribby) and Courier Prime (Quote-Unquote Apps), SIL Open Font License 1.1.

The customers are put together by `tools/build_customers.py` with [MPFB](https://static.makehumancommunity.org/mpfb.html), which is not part of the game.

Made for this game: the hazmat suit, gloves and boots (cloth-simulated over the Quaternius body by `tools/build_character.py`), the gummy bear (`tools/build_gummy.py`), the van (`tools/build_van.py`), the town's buildings, shops and sky, the burner phone, one customer's 3D glasses, and all sounds except the voices, signs, ducts, curtains, tables, and the production line: vat, trays, valve, tap, scale and rack.
