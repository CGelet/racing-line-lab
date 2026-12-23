# Racing Line Lab

A top-down racing strategy game. You don't drive: you plan. Shape a racing line on a circuit, place brake, throttle and overtake markers, pick a car and downforce, then watch a friction-circle physics model drive your plan in a time trial or a race against three AI drivers.

- **3 circuits:** Ardena (technical), Coastline GP (fast), Kestrel Street (tight)
- **3 cars:** GT3, Formula, Hot hatch, each with Low / Medium / High downforce
- **Time trial** with medal targets per track and car; **Race** mode over 1, 3 or 5 laps with slipstream, dirty air, passing and pass markers
- **Cameras:** Follow (zooms in and looks ahead of your car), Chase (turns with the car so it always points up) and Whole track, with a minimap and a live gap to your best lap
- **Telemetry:** projected speeds on the track, a speed trace against each corner's limit, and a corner editor that can find a working brake point
- **Challenge codes:** share your lap as text; a friend races your ghost, with the time worked out again from your plan
- Works on phones (pinch-zoom, touch editing) and desktops

## Quick start

```sh
npm install
npm run build        # writes dist/index.html, the whole game in one file
npm test             # physics and race tests (Node, about 2 s)
npm run test:e2e     # browser tests, desktop and phone (needs: npx playwright install chromium)
npm run serve        # build and serve on http://localhost:8080
```

You can also just open `dist/index.html` in a browser.

## Project layout

| Path | What it is |
|---|---|
| `src/core.js` | Physics and simulation: tracks, cars, spline lines, friction-circle model, time trial, race and AI. No DOM; runs in Node and the browser. |
| `src/app.html` | The page: UI, canvas rendering, input, storage, challenge codes. `/*CORE*/` is where the build inlines `core.js`. |
| `scripts/build.js` | Inlines `core.js` into `app.html` and writes `dist/index.html`. |
| `tests/` | Node test runner suites: physics audit (`physics.test.js`) and race behaviour (`race.test.js`). |
| `e2e/` | Playwright tests against the built page. |
| `tools/` | `calibrate.js` (medal and AI balance report), `optimize-prolines.js` (recomputes the AI's racing lines). |
| `docs/design.md` | The physics model, race model, medal formula and save/code formats. |
| `deploy/homelab/` | Caddy + Docker Compose setup for self-hosting. |
| `.github/workflows/` | CI (tests on every push) and GitHub Pages deployment. |

## Hosting

- **GitHub Pages:** push to `main`, then in the repo's Settings > Pages set Source to "GitHub Actions". The `pages.yml` workflow runs the tests, builds and deploys `dist/`.
- **Homelab:** see `deploy/homelab/README.md`.
- **Anywhere else:** it's one static HTML file with no server code, so any static host works.

Saves (plans, best times, your name) stay in each player's browser (`localStorage`). The page loads Google Fonts and falls back to system fonts offline.
