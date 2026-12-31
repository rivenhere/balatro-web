/** Use case: delete accounts whose deletion grace period has expired (boot + periodic sweep). */
export async function purgeExpiredAccounts({ now, users }) {
  const due = users.listPurgeDue(now);
  for (const user of due) users.purge(user.uid);
  return { ok: true, purged: due.length };
}
