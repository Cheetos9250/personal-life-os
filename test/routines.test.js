import test from "node:test";
import assert from "node:assert/strict";
import { validateRoutineLog } from "../src/core/routines.js";
const at = "2026-11-13T09:30:00+07:00";
test("planned routines are not silently completed", () => {
  assert.equal(validateRoutineLog({activity:"Shower",status:"planned",planned_at:at}).ok,true);
  assert.ok(validateRoutineLog({activity:"Shower",status:"planned",completed_at:at}).errors.includes("planned_cannot_be_completed"));
  assert.ok(validateRoutineLog({activity:"Shower",status:"planned",confirmed_by:"user"}).errors.includes("planned_cannot_be_confirmed"));
});
test("done requires explicit user confirmation and completion time", () => {
  assert.equal(validateRoutineLog({activity:"Shower",status:"done",completed_at:at,confirmed_by:"user"}).ok,true);
  assert.ok(validateRoutineLog({activity:"Shower",status:"done",completed_at:at}).errors.includes("user_confirmation_required"));
  assert.ok(validateRoutineLog({activity:"Shower",status:"done",confirmed_by:"user"}).errors.includes("completed_at_required"));
  assert.ok(validateRoutineLog({activity:"Shower",status:"done",completed_at:at,confirmed_by:"ai"}).errors.includes("user_confirmation_required"));
});
test("invalid times and impossible dates are rejected", () => {
  for (const value of ["2026-02-30T09:30:00+07:00","2026-11-13T25:30:00+07:00","2026-11-13T09:30:00","tomorrow"]) {
    assert.ok(validateRoutineLog({activity:"Read",status:"planned",planned_at:value}).errors.includes("planned_at_invalid"),value);
  }
});
test("routine fields have bounds and accepted sources", () => {
  assert.ok(validateRoutineLog({activity:" ",status:"planned"}).errors.includes("activity_invalid"));
  assert.ok(validateRoutineLog({activity:"A".repeat(161),status:"planned"}).errors.includes("activity_invalid"));
  assert.ok(validateRoutineLog({activity:"Read",status:"planned",notes:"x".repeat(2001)}).errors.includes("notes_invalid"));
  assert.ok(validateRoutineLog({activity:"Read",status:"planned",source:"bank"}).errors.includes("source_invalid"));
});
