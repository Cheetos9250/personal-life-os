---
name: "design-principles"
description: "Use before building or changing a feature, to name the principles that decide between options (e.g. ask for data only when needed) and pick the option that fits them."
---

# Design principles

Before writing code or changing a design, answer: which principles decide this?

1. Restate the real goal in one sentence (what the user/customer is trying to get done, not the surface ask).
2. List 2-4 principles that apply. Prefer ones already written in the project (README, STATUS.md, AGENTS.md). Examples: ask for data only when it is needed; fewer steps beats bigger buttons; keep data local unless sync is needed.
3. List 2-3 real options, not only the obvious one.
4. Score each option against each principle in a short table.
5. Recommend one, with the principle that decided it. Flag any principle you had to break and why.

Ask the user before acting if two principles conflict and the choice changes what they will notice.
