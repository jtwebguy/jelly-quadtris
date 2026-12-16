# Jelly Quadtris 🍬

Four-sided Tetris made of glossy jellybeans, built with [three.js](https://threejs.org).

A squishy jelly core sits in the middle of the board with a well on each of its four sides. Pieces always drop from the top, onto whichever side of the core is facing up. Spin the core to choose which side catches the next piece, and fill rows on all four sides to keep any one stack from reaching the top.

## Play

**▶ Play online: https://jtwebguy.github.io/jelly-quadtris/**

To run it locally, open `index.html` through any static web server, for example:

```bash
npx serve .
# or
python3 -m http.server
```

It also runs as-is on GitHub Pages. There's no build step: three.js loads from a CDN through an import map.

## Controls

| Action | Keyboard | Touch |
| --- | --- | --- |
| Move | ← → | ◀ ▶ |
| Rotate piece | ↑ or X (Z rotates back) | ⟳ button, or tap the board |
| Soft drop | ↓ | ▼ |
| Hard drop | Space | ⤓ button, or swipe down |
| Spin core left / right | A or Q / D or E | ↺ ↻ buttons, or swipe left / right |
| Pause | P or Esc | ⏸ |
| Sound | M | 🔊 |
| Music | N | 🎵 |

## Rules

- The core is 8×8 and each side's well is 8 wide and 10 deep.
- A full row in any well clears, and the blocks further out slide in toward the core.
- **Stale sides:** each side has a 30-second timer that restarts whenever a piece lands on it. While a side is left alone, its jellybeans slowly fade to gray. At 30 seconds they turn to stone, and a row with stone in it never clears. The countdown bars on the **Sides** mini-map show how long each side has left.
- You can't spin the core if a stack would overlap the falling piece.
- The game ends when a new piece can't fit on the side that's facing up.
- Scoring follows the usual Tetris values (100 / 300 / 500 / 800 × level), plus points for soft and hard drops. You level up every 10 lines, and pieces fall faster at each level.
- The **Sides** mini-map shows how full each well is. The coloured edges on the core help you keep track of which side is which.

## itch.io build

```bash
npm install
npm run build:itch   # -> dist/jelly-quadtris-itch.zip
```

The zip is self-contained, with three.js and the Fredoka font bundled, and `index.html` sits at the top level. Upload it on itch.io as an HTML game.

## Leaderboard

Scores are saved to a Google Sheet through a small Apps Script web app (`apps-script/Code.gs`). Each browser gets a random player ID, stored on the device, and keeps one row on the sheet's first tab: its best score. The columns are Date, Name, Score, Lines, Level and Player ID. A lower score doesn't add a row, and saving under a new name renames the same row. The script also serves the top 10 as JSON and highlights your own entry, without showing anyone else's ID. To connect it:

1. Open the sheet, then **Extensions → Apps Script**, paste in `apps-script/Code.gs` and save.
2. **Deploy → New deployment → Web app**, with *Execute as: Me* and *Who has access: Anyone*.
3. Put the `/exec` URL into `src/config.js`.

To update the script later, paste in the new code, then go to **Deploy → Manage deployments → Edit → Version: New version → Deploy**. The URL stays the same.

The leaderboard stays hidden while `SCORES_URL` is empty. Scores are sent by the browser, so someone determined could submit a fake one. The script rejects impossible scores, limits each player to one save every 10 seconds, and blocks spreadsheet formulas in names.

## Code

- `src/logic.js` holds the game rules as plain JS with no rendering, so they can be tested in Node.
- `src/main.js` draws everything with three.js: the jellybean blocks, the springy jiggle, the core spin, sprinkles and the HUD.
- `src/audio.js` makes the sound effects with WebAudio, so there are no sound files.
- `src/music.js` plays "Jelly Bounce", an original chiptune that the game synthesizes live (pulse-wave lead, arpeggios, triangle bass and noise drums). It speeds up as you level up.
- `test/logic.test.js` has the rule tests. Run them with `npm test` (Node 18+).
