// Rule-based helpers for turning loose schedule text into scenes.
// Used to clean up the AI's answer, and as a fallback when the AI finds nothing or fails.

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const pad = (n) => String(n).padStart(2, "0");

// "9:00AM", "10 AM", "3.30 pm", "15:30", "9am", "noon" -> "HH:MM" or ""
export function normTime(raw) {
  if (!raw) return "";
  const s = String(raw).trim().toLowerCase();
  if (/^noon$/.test(s)) return "12:00";
  if (/^midnight$/.test(s)) return "00:00";
  const m = s.match(/^(\d{1,2})(?:[:.](\d{2}))?\s*(a\.?m\.?|p\.?m\.?)?$/);
  if (!m) return "";
  let h = +m[1];
  const min = m[2] ? +m[2] : 0;
  const ap = m[3] ? m[3][0] : "";
  if (!m[2] && !ap) return ""; // a bare number is not a time
  if (ap === "p" && h < 12) h += 12;
  if (ap === "a" && h === 12) h = 0;
  if (h > 23 || min > 59) return "";
  return `${pad(h)}:${pad(min)}`;
}

const TIME_RE = /(\d{1,2}(?:[:.]\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)|\d{1,2}[:.]\d{2}|noon)/i;

function ymd(y, m, d) {
  if (m < 1 || m > 12 || d < 1 || d > 31) return "";
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return "";
  return `${y}-${pad(m)}-${pad(d)}`;
}
// Without a year, pick the nearest future-ish year: dates more than 30 days in the past roll to next year.
function withYear(m, d, today) {
  const ty = +today.slice(0, 4);
  const a = ymd(ty, m, d);
  if (!a) return "";
  const diff = (Date.parse(a) - Date.parse(today)) / 864e5;
  return diff < -30 ? ymd(ty + 1, m, d) : a;
}

// Finds a date anywhere in a line. Returns { date, rest } or null.
export function findDate(line, today) {
  const mon = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
  const pats = [
    [new RegExp(`\\b${mon}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`, "i"), (x) => [x[3], MONTHS.indexOf(x[1].slice(0, 3).toLowerCase()) + 1, +x[2]]],
    [new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${mon}\\.?(?:,?\\s+(\\d{4}))?\\b`, "i"), (x) => [x[3], MONTHS.indexOf(x[2].slice(0, 3).toLowerCase()) + 1, +x[1]]],
    [/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/, (x) => [x[1], +x[2], +x[3]]],
    [/\b(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?\b/, (x) => [x[3] && (x[3].length === 2 ? "20" + x[3] : x[3]), +x[2], +x[1]]], // day/month (India, UK)
  ];
  for (const [re, pick] of pats) {
    const x = line.match(re);
    if (!x) continue;
    const [y, m, d] = pick(x);
    const date = y ? ymd(+y, m, d) : withYear(m, d, today);
    if (date) return { date, rest: (line.slice(0, x.index) + line.slice(x.index + x[0].length)).trim() };
  }
  if (/\btomorrow\b/i.test(line)) {
    const t = new Date(Date.parse(today) + 864e5).toISOString().slice(0, 10);
    return { date: t, rest: line.replace(/\btomorrow\b/i, "").trim() };
  }
  if (/\btoday\b/i.test(line)) return { date: today, rest: line.replace(/\btoday\b/i, "").trim() };
  return null;
}

const STOP = new Set("the a an and or with at in on to of from for by is are was be meet meets talking talks walks walk scene sc day night int ext morning evening afternoon shot".split(" "));
// Character names named at the start of a description: "Hari is…", "Manju and Hari meet…", "Arun, Malini & Joju…"
export function leadingNames(desc) {
  const words = desc.replace(/[()"“”]/g, " ").split(/\s+/).filter(Boolean);
  const names = [];
  let i = 0;
  const isName = (w) => /^[A-Z][a-zA-Z'.-]+,?$/.test(w) && !STOP.has(w.replace(/[,.]$/, "").toLowerCase());
  while (i < words.length && isName(words[i])) {
    names.push(words[i].replace(/[,.]$/, ""));
    const next = words[i + 1];
    if (words[i].endsWith(",") && next && isName(next)) { i += 1; continue; }
    if (next && /^(and|&|,)$/i.test(next) && words[i + 2] && isName(words[i + 2])) { i += 2; continue; }
    break;
  }
  return [...new Set(names)];
}

const clean = (s) => s.replace(/^[\s\-–—•*·:|,.]+|[\s\-–—•*·:|,]+$/g, "").replace(/\s{2,}/g, " ").trim();

// Rule-based reader for loose text. Never throws; returns { scenes, notes }.
export function ruleParse(text, today) {
  let date = "", location = "", pending = null, lastNum = null, autoNumbered = 0;
  const scenes = [];
  for (const raw of String(text).split(/\r?\n/)) {
    let line = raw.trim();
    if (!line) continue;

    // "Scene 18", "Sc. 18A", "#18", optionally followed by a description on the same line
    const sm = line.match(/^(?:scene|sc\.?|sn\.?|#)\s*#?\s*(\d+[a-z]?)\b[\s:.\-–—]*(.*)$/i);
    if (sm) {
      lastNum = sm[1];
      line = sm[2].trim();
      if (!line) { pending = sm[1]; continue; }
      pending = sm[1];
    }

    // Header lines: a date (and maybe a location) with no time on the line
    if (!TIME_RE.test(line)) {
      const d = findDate(line, today);
      if (d) { date = d.date; const loc = clean(d.rest); if (loc) location = loc; continue; }
      if (/^(location|loc|venue|place)\s*[:\-]/i.test(line)) { location = clean(line.replace(/^[^:\-]+[:\-]/, "")); continue; }
    }

    // A scene line: "description - time" or "time - description"
    const tm = line.match(TIME_RE);
    const time = tm ? normTime(tm[0]) : "";
    let desc = tm ? clean(line.slice(0, tm.index) + " " + line.slice(tm.index + tm[0].length)) : clean(line);
    desc = desc.replace(/\s+(?:at|@|from)$/i, "").trim();
    if (!desc && !time) continue;
    if (!desc && time && scenes.length && !scenes.at(-1).time) { scenes.at(-1).time = time; continue; }

    let number = "";
    if (pending) { number = pending; pending = null; }
    else if (lastNum && /^\d+$/.test(lastNum)) { number = String(+lastNum + 1); lastNum = number; autoNumbered++; }

    scenes.push({
      number, description: desc, time, date, location,
      cast: leadingNames(desc).map((n) => ({ name: "", character: n, call: "" })),
    });
  }
  const notes = [];
  if (autoNumbered) notes.push(`Only one scene number was given, so the next ${autoNumbered === 1 ? "scene was" : autoNumbered + " scenes were"} numbered in order. Check the numbers.`);
  if (scenes.some((s) => s.cast.length)) notes.push("Cast names are characters taken from the descriptions. Add actor names and call times when you edit each scene.");
  return { scenes, notes: notes.join(" ") };
}

export const looksLikeSchedule = (r) => r.scenes.length > 1 || r.scenes.some((x) => x.time || x.number || x.date);

// Cleans the AI's answer: fixes time/date formats, carries the text's header date and
// location onto scenes that lack them, and never drops a scene for a missing field.
export function tidy(result, text, today) {
  const rules = ruleParse(text, today);
  const head = rules.scenes[0] || {};
  const scenes = (Array.isArray(result?.scenes) ? result.scenes : []).map((s) => {
    const d = /^\d{4}-\d{2}-\d{2}$/.test(s?.date || "") ? s.date : (findDate(String(s?.date || ""), today)?.date || head.date || "");
    return {
      number: String(s?.number ?? "").replace(/^#|^scene\s*/i, "").trim(),
      description: String(s?.description ?? "").trim(),
      time: /^\d{2}:\d{2}$/.test(s?.time || "") ? s.time : normTime(s?.time),
      date: d,
      location: String(s?.location || "").trim() || head.location || "",
      cast: (Array.isArray(s?.cast) ? s.cast : []).map((c) => ({
        name: String(c?.name || "").trim(), character: String(c?.character || "").trim(),
        call: /^\d{2}:\d{2}$/.test(c?.call || "") ? c.call : normTime(c?.call),
      })).filter((c) => c.name || c.character),
    };
  }).filter((s) => s.description || s.number);
  // The AI found nothing: use the rule-based reading instead of failing,
  // as long as the text looks like a schedule (times, scene numbers, dates or several lines).
  if (!scenes.length && looksLikeSchedule(rules)) return { ...rules, source: "rules" };
  return { scenes, notes: String(result?.notes || ""), source: "ai" };
}
