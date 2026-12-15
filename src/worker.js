import Anthropic from "@anthropic-ai/sdk";

// Serves the static app from ./public and one API route that turns pasted text into scenes.
// Secrets: ANTHROPIC_API_KEY (required for import), IMPORT_PASSCODE (optional, locks the endpoint).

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
  if (!env.ANTHROPIC_API_KEY) return json({ error: "not_configured", message: "AI import isn't set up yet. Add the ANTHROPIC_API_KEY secret." }, 503);

  let body;
  try { body = await request.json(); } catch { return json({ error: "bad_request", message: "Send JSON." }, 400); }
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text) return json({ error: "bad_request", message: "Paste some text first." }, 400);
  if (text.length > MAX_CHARS) return json({ error: "too_long", message: `Paste at most ${MAX_CHARS.toLocaleString()} characters at a time.` }, 413);
  const today = /^\d{4}-\d{2}-\d{2}$/.test(body.today) ? body.today : new Date().toISOString().slice(0, 10);

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  try {
    const response = await client.beta.messages.create({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM,
      output_config: { effort: "low", format: { type: "json_schema", schema: SCENE_SCHEMA } },
      messages: [{ role: "user", content: `Reference date (today): ${today}\n\n<schedule>\n${text}\n</schedule>` }],
    });
    if (response.stop_reason === "refusal") return json({ error: "refused", message: "The AI couldn't process this text." }, 422);
    if (response.stop_reason === "max_tokens") return json({ error: "too_long", message: "That text has too many scenes for one import. Try pasting it in parts." }, 413);
    const out = response.content.find((b) => b.type === "text");
    const parsed = JSON.parse(out?.text ?? "");
    return json(parsed);
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) return json({ error: "busy", message: "The AI is busy. Try again in a minute." }, 429);
    if (err instanceof Anthropic.AuthenticationError) return json({ error: "not_configured", message: "The ANTHROPIC_API_KEY secret is invalid." }, 503);
    if (err instanceof SyntaxError) return json({ error: "bad_output", message: "The AI reply couldn't be read. Try again." }, 502);
    if (err instanceof Anthropic.APIError) return json({ error: "ai_error", message: "The AI service had a problem. Try again." }, 502);
    throw err;
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/import-scenes") return importScenes(request, env);
    return env.ASSETS.fetch(request);
  },
};
