// Serves the static app from ./public and one API route that turns pasted text into scenes.
// AI runs on Cloudflare Workers AI through the AI binding (free daily allowance, no API key).
// Optional secret: IMPORT_PASSCODE locks the import endpoint.

import { ruleParse, tidy, looksLikeSchedule } from "./parse.js";

const MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

const MAX_CHARS = 20000;

const SCENE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["scenes", "notes"],
  properties: {
    notes: { type: "string", description: "Short note on anything unclear or skipped, or empty string." },
    scenes: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["number", "description", "time", "date", "location", "cast"],
        properties: {
          number: { type: "string", description: "Scene number as written, without #, e.g. 320 or 12A." },
          description: { type: "string", description: "One short line describing the scene." },
          time: { type: "string", description: "Scene time as 24h HH:MM, or empty string if not given." },
          date: { type: "string", description: "Shoot date as YYYY-MM-DD, or empty string if not given." },
          location: { type: "string", description: "Shoot location, or empty string if not given." },
          cast: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["name", "character", "call"],
              properties: {
                name: { type: "string", description: "Actor's name. Empty string if only the character is known." },
                character: { type: "string", description: "Character name. Empty string if not given." },
                call: { type: "string", description: "Call time as 24h HH:MM, or empty string if not given." },
              },
            },
          },
        },
      },
    },
  },
};

const SYSTEM = `You turn film shoot schedules, call sheets and rough notes into structured scenes. The text is often loose and informal. Do your best with it.
Rules:
- Every line that describes something happening (an action, a meeting, a place someone is) is a scene, even without a scene number.
- A line like "Scene 18" gives the number for the scene after it. If later scenes have no number, number them in order (19, 20, ...) and say so in notes. If no number is given at all, use an empty string.
- A date and/or location written above the scenes (e.g. "June 19, Kakanad") applies to every scene under it until another one appears.
- Times can be messy: "9:00AM", "10 AM", "3.30pm", "15:30". Convert to 24h HH:MM. A time next to a scene line is that scene's time.
- Dates: convert to YYYY-MM-DD. If the year is missing, use the reference date's year, or the next year if that date would be more than a month in the past.
- Cast: people named in a description are characters in that scene (e.g. "Manju and Hari meet" -> characters Manju and Hari). Put them in character, leave name empty unless an actor is named. Pair actors and characters when the text does ("Nivin as Arun", "Arun (Nivin)").
- Never invent people, times, dates or locations. Use an empty string for anything missing; a missing field is fine, never skip a scene because of it.
- Only return an empty scenes array if the text describes no scenes at all.

Example input:
June 19, Kakanad
Scene 18
Hari is talking with friends - 9:00AM
Manju and Hari Meet at Coffee Shop - 3:30PM

Example output (reference date 2026-12-15):
{"scenes":[{"number":"18","description":"Hari is talking with friends","time":"09:00","date":"2027-06-19","location":"Kakanad","cast":[{"name":"","character":"Hari","call":""}]},{"number":"19","description":"Manju and Hari meet at Coffee Shop","time":"15:30","date":"2027-06-19","location":"Kakanad","cast":[{"name":"","character":"Manju","call":""},{"name":"","character":"Hari","call":""}]}],"notes":"Scene 19 was numbered in order."}`;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

async function importScenes(request, env) {
  if (request.method !== "POST") return json({ error: "Use POST" }, 405);
  if (env.IMPORT_PASSCODE && request.headers.get("x-passcode") !== env.IMPORT_PASSCODE) {
    return json({ error: "passcode", message: "Enter the import passcode." }, 401);
  }
  if (!env.AI) return json({ error: "not_configured", message: "AI import isn't set up. Add the AI binding in wrangler.jsonc." }, 503);

  let body;
  try { body = await request.json(); } catch { return json({ error: "bad_request", message: "Send JSON." }, 400); }
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text) return json({ error: "bad_request", message: "Paste some text first." }, 400);
  if (text.length > MAX_CHARS) return json({ error: "too_long", message: `Paste at most ${MAX_CHARS.toLocaleString()} characters at a time.` }, 413);
  const today = /^\d{4}-\d{2}-\d{2}$/.test(body.today) ? body.today : new Date().toISOString().slice(0, 10);

  let result;
  try {
    result = await env.AI.run(MODEL, {
      messages: [
        { role: "system", content: SYSTEM },
        { role: "user", content: `Reference date (today): ${today}\n\n<schedule>\n${text}\n</schedule>` },
      ],
      response_format: { type: "json_schema", json_schema: SCENE_SCHEMA },
      max_tokens: 4096,
      temperature: 0,
    });
  } catch (err) {
    const msg = String(err?.message || err);
    console.error("Workers AI error:", msg);
    // The AI failed: fall back to reading the text with simple rules.
    const rules = ruleParse(text, today);
    if (looksLikeSchedule(rules)) return json({ ...rules, notes: `Read with simple rules because the AI wasn't available. ${rules.notes}`.trim() });
    if (/limit|quota|neurons|429/i.test(msg)) return json({ error: "busy", message: "Today's free AI allowance is used up. Try again tomorrow." }, 429);
    return json({ error: "ai_error", message: "The AI service had a problem. Try again." }, 502);
  }

  // Workers AI returns the JSON either as an object or as a string under `response`.
  let data = result?.response ?? result;
  if (typeof data === "string") { try { data = JSON.parse(data); } catch { data = null; } }
  const out = tidy(data, text, today);
  if (!out.scenes.length) return json({ error: "no_scenes", message: (data && data.notes) || "No scenes found in that text. Put each scene on its own line, like: Hari meets Manju - 3:30 PM" }, 422);
  return json({ scenes: out.scenes, notes: out.notes });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/import-scenes") return importScenes(request, env);
    return env.ASSETS.fetch(request);
  },
};
