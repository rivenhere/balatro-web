/** Use case: list every account for the admin panel (no identity material). */
export async function listAccounts({ users }) {
  return { ok: true, accounts: users.listAll() };
}
