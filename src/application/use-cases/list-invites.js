/** Use case: list all registration invite codes (admin panel). */
export async function listInvites({ invites }) {
  return { ok: true, invites: invites.list() };
}
