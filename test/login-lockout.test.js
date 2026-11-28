// Strangers typing wrong passphrases from other networks must not lock the owner out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loginBlocked, recordAttempt, LOGIN_MAX_PER_IP, LOGIN_MAX_TOTAL } from "../src/session.js";
import { makeD1 } from "./d1shim.js";

test("30 wrong tries from 30 other IPs do not block the owner's IP", async () => {
  const db = makeD1();
  for (let i = 0; i < 30; i++) await recordAttempt(db, `198.51.100.${i}`, false);
  assert.equal(await loginBlocked(db, "203.0.113.7"), false);
});

test("one IP is still blocked after 5 wrong tries", async () => {
  const db = makeD1();
  for (let i = 0; i < LOGIN_MAX_PER_IP; i++) await recordAttempt(db, "198.51.100.1", false);
  assert.equal(await loginBlocked(db, "198.51.100.1"), true);
  assert.equal(await loginBlocked(db, "203.0.113.7"), false);
});

test("a flood from many IPs still hits the overall ceiling", async () => {
  const db = makeD1();
  for (let i = 0; i < LOGIN_MAX_TOTAL; i++) await recordAttempt(db, `10.0.${i >> 8}.${i & 255}`, false);
  assert.equal(await loginBlocked(db, "203.0.113.7"), true);
});
