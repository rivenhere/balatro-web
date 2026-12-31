/** Port: session storage (sessions table; keyed by SHA256(token) so leaks of the DB expose nothing). */
export class SessionRepository {
  /** Create a session { tokenHash, uid, createdAt, lastSeen }. */
  create(_session) {
    throw new Error('SessionRepository.create is not implemented');
  }

  findByTokenHash(_tokenHash) {
    throw new Error('SessionRepository.findByTokenHash is not implemented');
  }

  delete(_tokenHash) {
    throw new Error('SessionRepository.delete is not implemented');
  }

  deleteByUid(_uid) {
    throw new Error('SessionRepository.deleteByUid is not implemented');
  }

  touch(_tokenHash, _lastSeen) {
    throw new Error('SessionRepository.touch is not implemented');
  }
}
