/**
 * Use case: read account board rows for the admin panel. Only logged-in accounts can play
 * (the game is gated behind login), so there are no guest rows to list.
 * Payloads are truncated so the panel never ships megabyte snapshots.
 */
const PAYLOAD_PREVIEW_BYTES = 2000;

function previewPayload(payload) {
  if (typeof payload !== 'string' || payload.length <= PAYLOAD_PREVIEW_BYTES) return payload ?? null;
  return payload.slice(0, PAYLOAD_PREVIEW_BYTES) + '…';
}

export async function adminListScores({ userRuns, userProgress }) {
  return {
    ok: true,
    runs: userRuns.listAll(),
    progress: (await userProgress.listAll()).map((row) => ({ ...row, payload: previewPayload(row.payload) })),
  };
}
