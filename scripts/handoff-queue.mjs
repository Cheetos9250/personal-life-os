// Deterministic, read-only queue advisory. No model calls, credentials or writes.
export function chooseNextTask(prs) {
  if (!Array.isArray(prs)) throw new TypeError("Expected PR array");
  const entries=prs.filter(p=>Number.isSafeInteger(p.number)&&p.number>0&&typeof p.head==="string"&&/^[a-f0-9]{40}$/.test(p.sha||""));
  const failing=entries.filter(p=>p.passing===false&&p.checks?.some(c=>c.status==="completed"&&["failure","timed_out","cancelled","action_required"].includes(c.conclusion)));
  // Existing CI failures are a triage suggestion, NOT authorization to edit someone else's branch.
  failing.sort((a,b)=>a.number-b.number);
  if(failing.length)return {kind:"triage",pr:failing[0].number,sha:failing[0].sha,reason:"Review failed exact-head CI; do not automatically modify PR"};
  return {kind:"manual-review",reason:"No verified failing CI; no unclaimed coding task can be safely inferred from PR titles"};
}
