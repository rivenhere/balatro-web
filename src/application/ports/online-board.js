/**
 * Port: the public online leaderboard service (the official site).
 * The application layer talks to this port for account-linked operations (rename, leave) and for
 * proxying online board reads/writes from self-hosted pages; infrastructure implements it via HTTP.
 * Every method resolves to { status, data } where data is the parsed JSON response.
 */
export class OnlineBoard {
  /** Whether the public online board is switched on for this server (admins can turn it off). */
  isEnabled() {
    return true;
  }

  /** Check whether a nickname exists on the online board. */
  async checkName(_name) {
    throw new Error('OnlineBoard.checkName is not implemented');
  }

  /** Rename the player bound to the cloud ID: { cid, name }. */
  async rename(_params) {
    throw new Error('OnlineBoard.rename is not implemented');
  }

  /** Leave the online board (delete scores/progress/player row when deleteScores is true): { cid, deleteScores }. */
  async leave(_params) {
    throw new Error('OnlineBoard.leave is not implemented');
  }

  /** Public leaderboard list: query { n, expand, me }. */
  async listLeaderboard(_query) {
    throw new Error('OnlineBoard.listLeaderboard is not implemented');
  }

  /** Submit an ante run score (input already carries name/cid). */
  async submitScore(_input) {
    throw new Error('OnlineBoard.submitScore is not implemented');
  }

  /** Public progress board. */
  async getProgress() {
    throw new Error('OnlineBoard.getProgress is not implemented');
  }

  /** Submit a progress snapshot (input already carries name/cid). */
  async submitProgress(_input) {
    throw new Error('OnlineBoard.submitProgress is not implemented');
  }
}
