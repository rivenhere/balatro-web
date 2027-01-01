/**
 * Use case: read both boards for the admin panel — account rows and guest (legacy shared)
 * rows side by side. Payloads are truncated so the panel never ships megabyte snapshots.
 */
const PAYLOAD_PREVIEW_BYTES = 2000;

function previewPayload(payload) {
  if (typeof payload !== 'string' || payload.length <= PAYLOAD_PREVIEW_BYTES) return payload ?? null;
  return payload.slice(0, PAYLOAD_PREVIEW_BYTES) + '…';
}

export async function adminListScores({ runs, progress, userRuns, userProgress }) {
  return {
    ok: true,
    runs: {
      accounts: userRuns.listAll(),
      guests: runs.listAll(),
    },
    progress: {
      accounts: (await userProgress.listAll()).map((row) => ({ ...row, payload: previewPayload(row.payload) })),
      guests: (await progress.listAll()).map((row) => ({ ...row, payload: previewPayload(row.payload) })),
    },
  };
}
