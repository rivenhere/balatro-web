/** Use case: probe the local service (availability + registration mode + current account). */
export async function getStatus({ version, regMode = 'open', account = null }) {
  return { ok: true, local: true, version, save: true, reg_mode: regMode, account };
}
