# Call Sheet

A static web app that tells everyone on a film shoot where to be and when.
No database: everything is saved in the browser's localStorage.

Screens: Shoot Day, Scenes, My Call Sheet (navigation at the top, hash routes #shoot-day, #scenes, #my-call-sheet).

## Run in dev

There is no build step. The app is the single file `public/index.html`.

Option A, Cloudflare's local server (closest to production):

    npx wrangler dev

Then open http://localhost:8787. Wrangler is downloaded on first run.

Option B, any static server:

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

Option A, Workers static assets (CLI):

    npm i -g wrangler
    wrangler login
    wrangler deploy

Option B, Cloudflare Pages (dashboard): Workers & Pages > Create > Pages > Upload assets, and upload the `public` folder.

## Google location autocomplete

Open `public/index.html` and set `window.GOOGLE_MAPS_KEY` near the top.
The key needs "Maps JavaScript API" and "Places API (New)" enabled. Restrict it to your
Cloudflare domain under HTTP referrers. Without a key the Location field is plain text.

## Data

Stored under the localStorage key `callsheet.v1`. It stays on the one browser and device.
First visit shows sample data; it is replaced once you add your own, or use "Clear all data".
