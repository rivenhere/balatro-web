/** 极简控制台日志：启动信息走 stdout，失败请求与异常走 stderr。 */
export class ConsoleLogger {
  info(message) {
    console.log(message);
  }

  error(message) {
    console.error(message);
  }
}
