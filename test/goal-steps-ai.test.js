// "Suggest steps" on a goal: only the title is sent, nothing is saved by the suggestion itself. Fake data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleApi } from "../src/worker.js";
import { makeD1 } from "./d1shim.js";

const ME = "me@example.com";
const setup = (extra = {}) => {
  const env = { DB: makeD1(), AUTH_MODE: "dev", DEV_EMAIL: ME, ...extra }, sent = [];
  const s = { answer: { steps: ["Pick a book", "Read 10 pages", "Read 10 pages", 5, "Write a note"] } };
  const deps = { fetch: async (url, init) => {
    assert.match(String(url), /^https:\/\/openrouter\.ai\//);
    sent.push(JSON.parse(init.body));
    return s.answer instanceof Response ? s.answer : Response.json({ choices: [{ message: { content: JSON.stringify(s.answer) } }] });
  } };
  const call = async (method, path, body) => {
    const req = new Request("http://localhost/api/" + path, { method, headers: { "content-type": "application/json", "x-requested-with": "plos" }, body: body ? JSON.stringify(body) : undefined });
    const r = await handleApi(req, env, new URL(req.url), deps);
    return { status: r.status, body: await r.json() };
  };
  return { call, sent, s };
};
const KEY = { OPENROUTER_API_KEY: "test-key", OPENROUTER_MODEL: "some/model" };
const newGoal = async (call) => { const r = await call("POST", "goals", { title: "Read more books", note: "private note" }); assert.ok(r.status < 300, JSON.stringify(r.body)); return r.body.goal ?? r.body; };

test("suggests clean steps, sends only the title, saves nothing", async () => {
  const { call, sent } = setup(KEY), g = await newGoal(call);
  const r = await call("POST", `goals/${g.id}/suggest-steps`, {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.steps, ["Pick a book", "Read 10 pages", "Write a note"]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].model, "some/model");
  assert.match(JSON.stringify(sent[0]), /Read more books/);
  assert.doesNotMatch(JSON.stringify(sent[0]), /private note|me@example/);
  const list = await call("GET", "goals");
  assert.deepEqual((list.body.goals ?? list.body.items ?? list.body).find((x) => x.id === g.id).steps, []);
  const add = await call("PATCH", `goals/${g.id}`, { steps: r.body.steps.map((text) => ({ text, done: false })) });
  assert.ok(add.status < 300, JSON.stringify(add.body));
});

test("plain errors: no key, unknown goal, daily limit reached", async () => {
  const off = setup(), g = await newGoal(off.call);
  assert.equal((await off.call("POST", `goals/${g.id}/suggest-steps`, {})).status, 503);
  const on = setup(KEY), h = await newGoal(on.call);
  assert.equal((await on.call("POST", "goals/nope/suggest-steps", {})).status, 404);
  assert.equal(on.sent.length, 0);
  on.s.answer = Response.json({ error: { message: "x" } }, { status: 429 });
  const r = await on.call("POST", `goals/${h.id}/suggest-steps`, {});
  assert.equal(r.status, 429);
  assert.ok(!JSON.stringify(r.body).includes("test-key"));
});
