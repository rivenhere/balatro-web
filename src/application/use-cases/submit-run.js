import { createRun } from '../../domain/entities/run.js';

/**
 * Use case: submit a run, keeping one best record per player; cheat profiles (Unlock All) are skipped.
 * Logged-in accounts keep their best per (uid, slot) on the account board; anonymous submissions
 * still land on the shared legacy board.
 */
export async function submitRun({ input, now, runs, userRuns, uid }) {
  const run = createRun(input, now);
  if (run.allUnlocked) return { ok: true, skipped: true };
  const store = uid ? userRuns : runs;
  const record = uid ? { ...run, uid } : run;
  const { improved, best, rank } = await store.saveBest(record);
  return { ok: true, rank, best, improved };
}
