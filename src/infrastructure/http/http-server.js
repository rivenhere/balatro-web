import http from 'node:http';

/** Node HTTP 传输层：把 Express 应用挂到 http.Server 上，负责监听与优雅关闭。 */
export class HttpServer {
  constructor({ app, host, port }) {
    this.host = host;
    this.port = port;
    this.server = http.createServer(app);
  }

  async start() {
    await new Promise((resolve, reject) => {
      const onError = (error) => reject(error);
      this.server.once('error', onError);
      this.server.listen(this.port, this.host, () => {
        this.server.removeListener('error', onError);
        resolve();
      });
    });
    const address = this.server.address();
    const actualPort = typeof address === 'object' && address ? address.port : this.port;
    return { host: this.host, port: actualPort };
  }

  async stop() {
    if (!this.server.listening) return;
    await new Promise((resolve) => {
      this.server.close(() => resolve());
      if (typeof this.server.closeIdleConnections === 'function') this.server.closeIdleConnections();
    });
  }
}
