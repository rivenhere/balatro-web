import {
  buildProgressEntry,
  compareProgressEntries,
} from '../../domain/entities/progress.js';

/** Use case: read the progress board (latest snapshot per player, by completion descending). */
export async function listProgress({ progress }) {
  const players = (await progress.listPayloads())
    .map(buildProgressEntry)
    .filter((entry) => entry !== null)
    .sort(compareProgressEntries);
  return { ok: true, players };
}
