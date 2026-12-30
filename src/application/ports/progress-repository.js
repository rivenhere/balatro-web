/** 端口：进度快照存储。 */
export class ProgressRepository {
  /** 写入或覆盖一条进度记录 { name, cid, payload, updatedAt }。 */
  upsert(_record) {
    throw new Error('ProgressRepository.upsert is not implemented');
  }

  /** 返回全部已存储的 payload 字符串（JSON 文本）。 */
  listPayloads() {
    throw new Error('ProgressRepository.listPayloads is not implemented');
  }
}
