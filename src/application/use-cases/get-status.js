/** Use case: probe whether the local service is available. */
export class GetStatus {
  constructor({ version }) {
    this.version = version;
  }

  execute() {
    return { ok: true, local: true, version: this.version, save: true };
  }
}
