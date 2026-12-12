# Pass artwork

`shared/` is used for every card; `council/` and `assembly/` override it per card.
After changing any image here, run `npm run assets` to rebuild `src/passes/assets.generated.ts`.

The emblems are the official Knights of Columbus artwork from the Order's brand assets page
(https://www.kofc.org/resources/brand-assets/), used under the Knights of Columbus emblem guidelines.

| File | Size (@1x / @2x / @3x) | What goes there |
|---|---|---|
| `shared/icon*.png` | 29 / 58 / 87 px square | Lock-screen + notification icon (the Cathedral Knights mark, from `branding/`) |
| `council/thumbnail*.png` | 90 / 180 / 270 px | Knights of Columbus emblem (Council card) |
| `assembly/thumbnail*.png` | 90 / 180 / 270 px | Fourth Degree emblem (Assembly card) |

There is no `logo.png`, so the card's header has room for the full "Knights of Columbus" title.
Use transparent PNGs.
