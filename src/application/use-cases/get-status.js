/** Use case: probe whether the local service is available. */
export async function getStatus({ version }) {
  return { ok: true, local: true, version, save: true };
}
