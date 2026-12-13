// Decide whether a reconnecting client has missed events that are no longer
// replayable. A reset tells the browser to refetch the session snapshot instead
// of trusting an incremental since cursor.
export function replayReset(since, log, seq) {
  if (!Number.isFinite(since) || since <= 0) return false;
  if (since > seq) return true;
  if (!log || log.length === 0) return true;
  return since < log[0].id - 1;
}
