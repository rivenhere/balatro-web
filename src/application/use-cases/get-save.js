/** 用例：读取共享存档快照及其版本标识（ETag）。 */
export class GetSave {
  constructor({ saveRepository }) {
    this.saveRepository = saveRepository;
  }

  execute() {
    const { payload, revision } = this.saveRepository.read();
    return { payload, revision };
  }
}
