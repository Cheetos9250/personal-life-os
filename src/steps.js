// Suggested steps for a long-term goal. Sent to AI: only the goal's title. Nothing is saved until the owner says yes in the app.
import { askJSON } from "./openrouter.js";

const SYSTEM = `Break a university student's personal goal into 3 to 6 small, concrete steps in order. Each step is something to do, at most 80 characters, in the language of the goal.
{"steps":["...","..."]}`;

export const suggestSteps = (env, title, fetchImpl = fetch) => askJSON(env, SYSTEM, { goal: title }, (o) => {
  const steps = Array.isArray(o.steps) ? [...new Set(o.steps.filter((s) => typeof s === "string").map((s) => s.trim().slice(0, 140)).filter(Boolean))].slice(0, 6) : [];
  return steps.length >= 2 ? { steps } : null;
}, { fetchImpl });
