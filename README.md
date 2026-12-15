# Call Sheet

A web app that tells everyone on a film shoot where to be and when.
No database: everything is saved in the browser's localStorage.

It's a Cloudflare Worker that serves the static app in `public/` and has one API route,
`/api/import-scenes`, which uses Cloudflare Workers AI (free tier) to turn pasted text into scenes (`src/worker.js`).

Screens: Shoot Day, Scenes, My Call Sheet (navigation at the top, hash routes #shoot-day, #scenes, #my-call-sheet).

## Run in dev

There is no build step. The app is the single file `public/index.html`.

Option A, Cloudflare's local server (closest to production, and needed for AI import):

    npm install
    npm run dev

Then open http://localhost:8787. AI import in dev uses your Cloudflare account's Workers AI
(it always runs remotely), so run `npx wrangler login` once. To test the passcode in dev,
create a `.dev.vars` file in the repo root (it's git-ignored):

    IMPORT_PASSCODE=pick-a-passcode

Option B, any static server (everything except AI import):

    npx http-server public -p 8080 -c-1
    # or
    python3 -m http.server 8080 --directory public

Then open http://localhost:8080. `-c-1` turns off caching so edits show on refresh.

Edit `public/index.html` and refresh the browser to see changes. To test on your phone,
open `http://<your-computer's-LAN-IP>:8080` on the same Wi-Fi (for wrangler, add `--ip 0.0.0.0`).

Notes for dev:
- Data lives in the browser's localStorage under `callsheet.v1`. To reset, use "Clear all data"
  at the bottom of the page, or delete that key in DevTools > Application > Local Storage.
  Each port (8787, 8080) is a separate origin, so each has its own data.
- For Google location suggestions in dev, add `http://localhost:*/*` to the key's allowed
  HTTP referrers.

## Deploy to Cloudflare

Option A, CLI:

    npx wrangler login
    npx wrangler deploy
    npx wrangler secret put IMPORT_PASSCODE   # optional, recommended

Option B, dashboard with Git: Workers & Pages > Create > Import a repository, pick this repo.
Build command: none. Deploy command: `npx wrangler deploy`. Optionally add IMPORT_PASSCODE
under the Worker's Settings > Variables and Secrets. Every push to `main` deploys.

## AI import (Import from text, on the Scenes screen)

Paste a schedule or notes. The Worker sends it to Cloudflare Workers AI
(`@cf/meta/llama-3.3-70b-instruct-fp8-fast` with JSON mode), which returns scenes with number,
description, scene time, date, location, and cast with character and call time. You review and
untick scenes before they're added. Cast are matched to existing cast by name; new names are
added. Scenes with dates go to matching shoot days, and missing days are created.

Cost: Workers AI is enabled by the `ai` binding in `wrangler.jsonc`, with no API key. Every
Cloudflare account gets a free daily allowance (10,000 neurons a day at the time of writing),
which covers a good number of imports. On the free Workers plan, imports stop for the day
once it's used up; nothing is charged. Check current limits at
https://developers.cloudflare.com/workers-ai/platform/pricing/

To change the model, edit `MODEL` in `src/worker.js`. It must support JSON mode:
https://developers.cloudflare.com/workers-ai/json-mode/

Optional secret: `IMPORT_PASSCODE`. When set, the app asks for this passcode before importing,
so strangers who find your URL can't use up your daily allowance. The browser remembers it.

Text is limited to 20,000 characters per import. Nothing is stored on the server.

## Share and print

On My Call Sheet, pick a name, then:
- Share opens the phone's share sheet with a text version and a link (or copies them).
- Copy link gives a link that opens a read-only copy of that person's call sheet. The data
  travels inside the link, so no database is needed; send a new link if times change.
- Print uses a clean print layout. Choose "Save as PDF" in the print dialog for a PDF.

## Google location autocomplete

Open `public/index.html` and set `window.GOOGLE_MAPS_KEY` near the top.
The key needs "Maps JavaScript API" and "Places API (New)" enabled. Restrict it to your
Cloudflare domain under HTTP referrers. Without a key the Location field is plain text.

## Data

Stored under the localStorage key `callsheet.v1`. It stays on the one browser and device.
First visit shows sample data; it is replaced once you add your own, or use "Clear all data".
