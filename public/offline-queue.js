// Ephemeral queue for private Quick Capture text: NEVER writes to browser storage.
export const MAX_PENDING = 25;
export function createEphemeralQueue(max = MAX_PENDING) {
  const jobs = new Map();
  return {
    add(job) {
      if (!job || typeof job.text !== "string" || !job.text.trim() ||
          typeof job.idempotency_key !== "string" || !job.idempotency_key) return false;
      if (!jobs.has(job.idempotency_key) && jobs.size >= max) return false;
      jobs.set(job.idempotency_key, { ...job });
      return true;
    },
    has(key) { return jobs.has(key); },
    remove(key) { return jobs.delete(key); },
    list() { return [...jobs.values()].map(j => ({ ...j })); },
    clear() { jobs.clear(); },
    get size() { return jobs.size; },
  };
}

// Privacy migration: purge old persistent, potentially sensitive queue.
// Never read, display or transmit the legacy content on a shared computer.
export function purgeLegacyPersistentQueue(storage) {
  if (!storage) return false;
  try {
    const exists = storage.getItem("plos-queue") !== null;
    if (exists) storage.removeItem("plos-queue");
    return exists;
  } catch { return false; }
}
