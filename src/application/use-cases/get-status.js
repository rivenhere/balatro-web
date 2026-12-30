/** 用例：探测本地服务是否可用。 */
export class GetStatus {
  constructor({ version }) {
    this.version = version;
  }

  execute() {
    return { ok: true, local: true, version: this.version, save: true };
  }
}
