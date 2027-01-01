import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AGENT_TOOLS, NOT_A_QUESTION, ROUTER_TOOLS, agentPrompt, parseToolCalls } from "../src/agent.js";
import { TOOLS } from "../src/gemini.js";

const { today, sets } = JSON.parse(readFileSync(new URL("../eval/thai-tools.json", import.meta.url)));

test("Workers AI calls preserve order and unknown names, dropping only null values", () => {
  const tool_calls = [
    { name: "get_clips", arguments: { q: "Excel", status: null } },
    { name: "unknown", arguments: '{"n":0,"flag":false,"empty":"","skip":null}' },
  ];
  const expected = [
    { name: "get_clips", args: { q: "Excel" } },
    { name: "unknown", args: { n: 0, flag: false, empty: "" } },
  ];
  assert.deepEqual(parseToolCalls({ tool_calls }), expected);
  assert.deepEqual(parseToolCalls({ result: { tool_calls } }), expected);
});

test("OpenAI calls use the nested function and take priority over text", () => {
  const message = {
    content: '{"name":"get_life"}',
    tool_calls: [{ id: "1", function: { name: "get_tasks", arguments: "{}" } }],
  };
  assert.deepEqual(parseToolCalls({ choices: [{ message }] }), [{ name: "get_tasks", args: {} }]);
});

test("JSON-only text works with parameters or arguments when no calls exist", () => {
  const response = '{"type":"function","name":"get_clips","parameters":{"q":"สไลด์","status":null}}';
  const expected = [{ name: "get_clips", args: { q: "สไลด์" } }];
  assert.deepEqual(parseToolCalls({ tool_calls: [], response }), expected);
  assert.deepEqual(parseToolCalls({ result: { response } }), expected);
  assert.deepEqual(parseToolCalls('{"name":"get_plan","arguments":{}}'), [{ name: "get_plan", args: {} }]);
});

test("garbage and null never throw or create calls", () => {
  for (const out of [null, undefined, {}, "hello", "null", "{}", "{", 'text {"name":"get_plan"}',
    { response: "[]", tool_calls: [null, {}, { name: 42 }] }]) {
    assert.deepEqual(parseToolCalls(out), []);
  }
  for (const args of [null, "bad", "null", [], 5, undefined]) {
    assert.deepEqual(parseToolCalls({ tool_calls: [{ name: "get_tasks", arguments: args }] }),
      [{ name: "get_tasks", args: {} }]);
  }
});

test("six function tools reuse Gemini schemas", () => {
  assert.deepEqual(AGENT_TOOLS.map((tool) => tool.function.name).sort(),
    ["get_clips", "get_life", "get_overview", "get_plan", "get_tasks", "get_transactions"]);
  for (const tool of AGENT_TOOLS) {
    const original = TOOLS.find((t) => t.name === tool.function.name);
    assert.equal(tool.type, "function");
    assert.deepEqual(tool.function.parameters, original.inputSchema);
    assert.notEqual(tool.function.description, original.description);
  }
});

test("router puts the no-data tool first, followed by the six data tools", () => {
  assert.equal(NOT_A_QUESTION, "not_a_question");
  const [first, ...rest] = ROUTER_TOOLS;
  assert.equal(first.type, "function");
  assert.equal(first.function.name, NOT_A_QUESTION);
  assert.deepEqual(first.function.parameters, { type: "object", properties: {} });
  assert.deepEqual(rest, AGENT_TOOLS);
});

test("both sets have 20 cases and only accept known tools", () => {
  const names = new Set(AGENT_TOOLS.map((tool) => tool.function.name));
  for (const cases of [sets.a, sets.b]) {
    assert.equal(cases.length, 20);
    for (const c of cases) {
      for (const name of c.accept) assert.ok(names.has(name), name);
    }
  }
});

test("appointment examples are distinct from the evaluation messages", () => {
  const prompt = agentPrompt(today);
  assert.match(prompt, /exactly one tool/);
  assert.match(prompt, /B\. .*call not_a_question/);
  assert.doesNotMatch(prompt, /NOTE/);
  const examples = prompt.split("\n").filter((line) => line.startsWith('"'));
  assert.deepEqual(examples.map((line) => line.split(" -> ")[1]), ["get_tasks", NOT_A_QUESTION]);
  for (const line of examples) {
    const text = line.split('"')[1];
    assert.ok(![...sets.a, ...sets.b].some((c) => c.text === text));
  }
});
