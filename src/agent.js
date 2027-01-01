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

export const NOT_A_QUESTION = "not_a_question";
export const ROUTER_TOOLS = [
  {
    type: "function",
    function: {
      name: NOT_A_QUESTION,
      description: "Use for every message that does not ask for the owner's data: something to remember or save (money spent or received, a task, a reminder, an appointment, an idea, something done), thanks, greetings, small talk, or text with no meaning. Nothing is looked up or changed.",
      parameters: { type: "object", properties: {} },
    },
  },
  ...AGENT_TOOLS,
];

export const agentPrompt = (today) => `You are Sophia, a helper in one Thai university student's private life app.
Today is ${today} (Asia/Bangkok). Always call exactly one tool for the LAST user message.
A. A question about the owner's own data: call the one tool that has the answer. Always look it up again. Never answer numbers from memory or earlier messages. A follow-up like "แล้วเดือนก่อนล่ะ" keeps the subject of the previous question. When a follow-up names a past month, use get_transactions with that month (YYYY-MM) because get_overview covers this month only.
B. Anything else: call ${NOT_A_QUESTION}.
"พรุ่งนี้มีนัดอะไรบ้าง" asks about appointments -> get_tasks
"พรุ่งนี้มีนัดหมอ" states an appointment -> ${NOT_A_QUESTION}`;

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
