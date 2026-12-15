# Call Sheet

A static web app that tells everyone on a film shoot where to be and when.
No database: everything is saved in the browser's localStorage.

Screens: Shoot Day, Scenes, My Call Sheet (navigation at the top, hash routes #shoot-day, #scenes, #my-call-sheet).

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
