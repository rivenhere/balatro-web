/** Use case: delete accounts whose deletion grace period has expired (boot + periodic sweep). */
export async function purgeExpiredAccounts({ now, users, online = null, logger = null }) {
  const due = users.listPurgeDue(now);
  let purged = 0;
  // When the public online board is switched off there is nothing to clean up online: delete locally.
  const onlineOn = !online || typeof online.isEnabled !== 'function' || online.isEnabled() !== false;
  for (const user of due) {
    // Accounts linked to the online board clear their online scores first; if that fails the account
    // is kept so the next sweep retries instead of leaving orphaned online records.
    if (user.onlineCid && online && onlineOn) {
      try {
        await online.leave({ cid: user.onlineCid, deleteScores: true });
      } catch (error) {
        if (logger && typeof logger.error === 'function') {
          logger.error(`purge online cleanup failed for ${user.uid}: ${error?.stack || error?.message || error}`);
        }
        continue;
      }
    }
    users.purge(user.uid);
    purged += 1;
  }
  return { ok: true, purged };
}
