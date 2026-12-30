/** Minimal console logger: startup info to stdout, failed requests and exceptions to stderr. */
export class ConsoleLogger {
  info(message) {
    console.log(message);
  }

  error(message) {
    console.error(message);
  }
}
