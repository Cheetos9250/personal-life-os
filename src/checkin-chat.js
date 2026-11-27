// Daily health check-in over Telegram: three taps (mood, exercise, sleep), each saved at once through the normal
// /api/checkin. Nothing is diagnosed or advised; the numbers only feed the trends in Progress and the weekly review.
const row = (items) => ({ inline_keyboard: [items] });
const FACE = ["", "😞", "🙁", "😐", "🙂", "😄"];
export const MOOD_Q = "🌙 Daily check-in (3 taps, 20 seconds)\n1/3 How was your mood today?";
export const moodKeyboard = () => row([1, 2, 3, 4, 5].map((n) => ({ text: `${n} ${FACE[n]}`, callback_data: `h:m:${n}` })));
export const EXERCISE_Q = "2/3 Did you exercise or move around on purpose today?";
export const exerciseKeyboard = () => row([{ text: "Yes", callback_data: "h:e:1" }, { text: "No", callback_data: "h:e:0" }]);
export const SLEEP_Q = "3/3 How many hours did you sleep last night?";
export const sleepKeyboard = () => row([5, 6, 7, 8, 9].map((h) => ({ text: h === 5 ? "≤5h" : h === 9 ? "9h+" : `${h}h`, callback_data: `h:s:${h}` })));
export const doneText = (ck) => `✅ Check-in saved: mood ${ck.mood ?? "–"}/5 · exercise ${ck.exercise == null ? "–" : ck.exercise ? "yes" : "no"} · sleep ${ck.sleep_hours ?? "–"}h\nAdd a note or water in the app (Today › Check-in). See the trend in Progress.`;

/** Parses "h:m:4" into the PUT /api/checkin patch and the next step, or null. */
export function checkinStep(data) {
  const m = /^h:([mes]):(\d)$/.exec(String(data || ""));
  if (!m) return null;
  const n = Number(m[2]);
  if (m[1] === "m") return n >= 1 && n <= 5 ? { patch: { mood: n }, next: "e" } : null;
  if (m[1] === "e") return n <= 1 ? { patch: { exercise: n }, next: "s" } : null;
  return n >= 5 && n <= 9 ? { patch: { sleep_hours: n }, next: null } : null;
}
