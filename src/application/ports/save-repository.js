/** 端口：共享存档快照存储（单条记录）。 */
export class SaveRepository {
  /** 读取当前快照，返回 { payload: Buffer, revision: string }；无记录时返回空快照。 */
  read() {
    throw new Error('SaveRepository.read is not implemented');
  }

  /** 无条件写入快照 { payload, revision, updatedAt }（并发控制由应用层负责）。 */
  write(_snapshot) {
    throw new Error('SaveRepository.write is not implemented');
  }
}
