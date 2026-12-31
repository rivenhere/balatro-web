import {
  buildProgressEntry,
  compareProgressEntries,
} from '../../domain/entities/progress.js';

/**
 * Use case: read the progress board (latest snapshot per player, by completion descending).
 * Account entries override the stored display name with the current nickname.
 */
export async function listProgress({ progress, userProgress }) {
  const players = [
    ...(await progress.listPayloads()).map(buildProgressEntry),
    ...(await userProgress.listAll()).map(({ nickname, payload }) => {
      const entry = buildProgressEntry(payload);
      if (entry !== null) entry.name = nickname;
      return entry;
    }),
  ]
    .filter((entry) => entry !== null)
    .sort(compareProgressEntries);
  return { ok: true, players };
}
