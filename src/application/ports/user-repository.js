/** Port: account storage (users table). Only password salt + hash are stored, never plaintext. */
export class UserRepository {
  /** Create an account { uid, username, nickname, email, isAdmin, role, permissions, passSalt, passHash, purgeAt, createdAt, updatedAt }. */
  create(_user) {
    throw new Error('UserRepository.create is not implemented');
  }

  /** Number of admin accounts (owner or co-admin) — used to bootstrap the first registered account as owner. */
  countAdmins() {
    throw new Error('UserRepository.countAdmins is not implemented');
  }

  /** True when the login username is already taken (case-insensitive). */
  existsUsername(_username) {
    throw new Error('UserRepository.existsUsername is not implemented');
  }

  /** True when the nickname is already taken (case-insensitive per normalization upstream). */
  existsNickname(_nickname) {
    throw new Error('UserRepository.existsNickname is not implemented');
  }

  /** True when the email is already bound to an account (case-insensitive). */
  existsEmail(_email) {
    throw new Error('UserRepository.existsEmail is not implemented');
  }

  findByUsername(_username) {
    throw new Error('UserRepository.findByUsername is not implemented');
  }

  findByNickname(_nickname) {
    throw new Error('UserRepository.findByNickname is not implemented');
  }

  findByEmail(_email) {
    throw new Error('UserRepository.findByEmail is not implemented');
  }

  findByUid(_uid) {
    throw new Error('UserRepository.findByUid is not implemented');
  }

  /** Replace password verifier after a password change: { uid, passSalt, passHash, updatedAt }. */
  updatePassword(_change) {
    throw new Error('UserRepository.updatePassword is not implemented');
  }

  /** Change the login username (admin only): { uid, username, updatedAt }. */
  updateUsername(_change) {
    throw new Error('UserRepository.updateUsername is not implemented');
  }

  /** Change the display nickname: { uid, nickname, renamedAt, updatedAt }. */
  updateNickname(_change) {
    throw new Error('UserRepository.updateNickname is not implemented');
  }

  /** Replace or clear the email address: { uid, email, updatedAt }; email null clears it. */
  updateEmail(_change) {
    throw new Error('UserRepository.updateEmail is not implemented');
  }

  /** Lock or unlock the account: { uid, lockedAt, updatedAt }; lockedAt null unlocks. */
  setLocked(_change) {
    throw new Error('UserRepository.setLocked is not implemented');
  }

  /** Replace the role and (for co-admins) permission list: { uid, role, permissions, updatedAt }. */
  setRole(_change) {
    throw new Error('UserRepository.setRole is not implemented');
  }

  /** Account bound to a cloud ID on the online leaderboard, or null. */
  findByOnlineCid(_onlineCid) {
    throw new Error('UserRepository.findByOnlineCid is not implemented');
  }

  /** Bind (or replace) the online cloud ID: { uid, onlineCid, updatedAt }. */
  setOnlineCid(_change) {
    throw new Error('UserRepository.setOnlineCid is not implemented');
  }

  /** Schedule or reschedule deletion: { uid, purgeAt, updatedAt }; purgeAt null cancels. */
  setPurgeAt(_change) {
    throw new Error('UserRepository.setPurgeAt is not implemented');
  }

  /** Accounts whose purge deadline has passed (purge_at <= nowIso). */
  listPurgeDue(_nowIso) {
    throw new Error('UserRepository.listPurgeDue is not implemented');
  }

  /** Delete the account and all its owned data (runs/progress/saves/sessions). */
  purge(_uid) {
    throw new Error('UserRepository.purge is not implemented');
  }

  /** Every account for the admin panel: [{ uid, username, nickname, email, role, permissions, isAdmin, createdAt, purgeAt, lockedAt }]. */
  listAll() {
    throw new Error('UserRepository.listAll is not implemented');
  }
}
