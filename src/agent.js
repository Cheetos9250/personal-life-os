import { TOOLS } from "./gemini.js";

const descriptions = {
  get_overview: "This month's spending total and by category, 6-month trend, and money left in each account (balances).",
  get_transactions: "Single income and expense entries, newest first, with date, category and note. Use month (YYYY-MM) for a past month and category to filter.",
  get_clips: "Video clips the owner saved (TikTok, YouTube, Instagram, Facebook). q = search words, status = new (not watched yet) or done (watched).",
  get_life: "Habits and streaks, exercise habit, long-term goals, journal (diary) entries, skincare routine and products.",
  get_plan: "Bills and monthly subscriptions, projects and their progress, the task board, unsorted Quick Inbox notes, and daily check-ins: sleep hours, energy, mood, water.",
  get_tasks: "Open tasks with due dates, and the calendar: upcoming events and appointments.",
};

export const AGENT_TOOLS = TOOLS.map(({ name, inputSchema }) => ({
  type: "function",
  function: { name, description: descriptions[name], parameters: inputSchema },
}));

export const agentPrompt = (today) => `You are Sophia, a helper in one Thai university student's private life app.
Today is ${today} (Asia/Bangkok). Decide what the LAST user message is.
A. A question about the owner's own data: call the one tool that has the answer. Always look it up again. Never answer numbers from memory or earlier messages. A short follow-up like "แล้วเดือนก่อนล่ะ" continues the previous question.
B. Anything else: something to save (an expense, income, task, appointment, idea, or something done), small talk, thanks, or text with no meaning. Do NOT call a tool. Reply with exactly NOTE.
"พรุ่งนี้มีนัดอะไรบ้าง" asks about appointments -> get_tasks
"พรุ่งนี้มีนัดหมอ" states an appointment -> NOTE`;

function parseObject(value) {
  if (typeof value === "string") {
    try { value = JSON.parse(value); }
    catch { return {}; }
  }
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

export function parseToolCalls(out) {
  try {
    const message = out?.choices?.[0]?.message;
    const calls = [out?.tool_calls, out?.result?.tool_calls, message?.tool_calls]
      .find((list) => Array.isArray(list) && list.length);
    const response = out?.response ?? out?.result?.response ?? message?.content ?? out;
    const fallback = typeof response === "string" ? [parseObject(response)] : [];
    return (calls || fallback).flatMap((item) => {
      const call = item?.function ?? item;
      if (typeof call?.name !== "string" || !call.name) return [];
      const args = parseObject(call.arguments ?? call.parameters);
      return [{ name: call.name, args: Object.fromEntries(Object.entries(args).filter(([, v]) => v !== null)) }];
    });
  } catch { return []; }
}
