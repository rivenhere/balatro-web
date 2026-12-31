/** Use case: probe the local service (availability, registration mode, grace period, current account). */
export async function getStatus({ version, regMode = 'open', account = null, graceDays = 7 }) {
  return { ok: true, local: true, version, save: true, reg_mode: regMode, delete_grace_days: graceDays, account };
}
