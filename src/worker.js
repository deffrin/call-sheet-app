// Serves the static app from ./public and one API route that turns pasted text into scenes.
// AI runs on Cloudflare Workers AI through the AI binding (free daily allowance, no API key).
// Optional secret: IMPORT_PASSCODE locks the import endpoint.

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

const SYSTEM = `You turn film shoot schedules, call sheets and rough notes into structured scenes.
Rules:
- Only use what the text says. Never invent scenes, people, times, dates or locations; use an empty string when something is missing.
- Convert times to 24h HH:MM (e.g. "11.30am" -> "11:30"). Convert dates to YYYY-MM-DD using the reference date given for missing years and words like "tomorrow".
- A date or location written once above several scenes applies to all scenes under it.
- Match cast to characters when the text pairs them ("Nivin as Arun", "Arun (Nivin)", "Arun - Nivin").
- If the text has no scenes, return an empty scenes array and say why in notes.`;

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
    if (/JSON Mode couldn't be met/i.test(msg)) return json({ error: "bad_output", message: "The AI couldn't structure that text. Try again, or paste a smaller part." }, 502);
    if (/limit|quota|neurons|429/i.test(msg)) return json({ error: "busy", message: "Today's free AI allowance is used up. Try again tomorrow." }, 429);
    console.error("Workers AI error:", msg);
    return json({ error: "ai_error", message: "The AI service had a problem. Try again." }, 502);
  }

  // Workers AI returns the JSON either as an object or as a string under `response`.
  let data = result?.response ?? result;
  if (typeof data === "string") {
    try { data = JSON.parse(data); } catch { return json({ error: "bad_output", message: "The AI reply couldn't be read. Try again." }, 502); }
  }
  if (!data || !Array.isArray(data.scenes)) return json({ error: "bad_output", message: "The AI reply couldn't be read. Try again." }, 502);
  return json({ scenes: data.scenes, notes: typeof data.notes === "string" ? data.notes : "" });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/import-scenes") return importScenes(request, env);
    return env.ASSETS.fetch(request);
  },
};
