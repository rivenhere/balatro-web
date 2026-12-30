/** 领域层通用错误：输入不符合业务规则时抛出，由接口适配器翻译成 400。 */
export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
  }
}
