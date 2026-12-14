import { spawnProcess, terminateProcess } from "@getpaseo/plugin/server";

const MAX_HEADER_BYTES = 4096;
const MAX_MESSAGE_BYTES = 8 * 1024 * 1024;
const MAX_PENDING_REQUESTS = 32;
const REQUEST_TIMEOUT_MS = 15_000;
const SHUTDOWN_TIMEOUT_MS = 500;
const HEADER_SEPARATOR = Buffer.from("\r\n\r\n");

interface PendingRequest {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timer: NodeJS.Timeout;
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class LanguageServerConnection {
  private readonly child;
  private buffer: Buffer = Buffer.alloc(0);
  private contentLength: number | undefined;
  private nextId = 0;
  private readonly pending = new Map<number, PendingRequest>();
  private closePromise: Promise<void> | undefined;
  private ended = false;

  constructor(
    executable: string,
    cwd: string,
    env: NodeJS.ProcessEnv,
    private readonly onNotification: (method: string, params: unknown) => void,
    private readonly onRequest: (method: string, params: unknown) => unknown,
  ) {
    this.child = spawnProcess(executable, ["--stdio"], {
      cwd,
      env,
      stdio: "pipe",
      detached: process.platform !== "win32",
    });
    this.child.stdout.on("data", (chunk: Buffer) => {
      if (this.ended) return;
      try {
        this.readFrames(chunk);
      } catch {
        this.fail(new Error("The language server sent an invalid response."));
        void this.forceStop();
      }
    });
    this.child.stderr.resume();
    this.child.stdin.on("error", () => this.fail(new Error("The language server input closed.")));
    this.child.on("error", () => this.fail(new Error("The language server could not be started.")));
    this.child.on("exit", () => this.fail(new Error("The language server exited.")));
  }

  get running(): boolean {
    return !this.ended && !this.closePromise;
  }

  request(method: string, params?: object, timeout = REQUEST_TIMEOUT_MS): Promise<unknown> {
    if (this.ended) return Promise.reject(new Error("The language server is closed."));
    if (this.pending.size >= MAX_PENDING_REQUESTS) {
      return Promise.reject(new Error("The language server already has too many requests."));
    }

    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.notify("$/cancelRequest", { id });
        reject(new Error("The language server request timed out."));
      }, timeout);
      timer.unref();
      this.pending.set(id, { resolve, reject, timer });
      this.send({ id, method, params });
    });
  }

  notify(method: string, params?: object): void {
    this.send({ method, params });
  }

  close(): Promise<void> {
    return this.closePromise ??= this.shutdown();
  }

  private async shutdown(): Promise<void> {
    if (!this.ended) {
      try {
        await this.request("shutdown", undefined, SHUTDOWN_TIMEOUT_MS);
        this.notify("exit");
        await new Promise<void>((done) => {
          const onExit = () => {
            clearTimeout(timer);
            done();
          };
          const timer = setTimeout(() => {
            this.child.off("exit", onExit);
            done();
          }, SHUTDOWN_TIMEOUT_MS);
          this.child.once("exit", onExit);
        });
      } catch {
        // A crashed or unresponsive child still needs to be reaped.
      }
    }
    if (this.child.exitCode === null && this.child.signalCode === null) await this.forceStop();
    this.fail(new Error("The language server is closed."));
  }

  private async forceStop(): Promise<void> {
    try {
      if (process.platform !== "win32" && this.child.pid) {
        process.kill(-this.child.pid, "SIGKILL");
      } else {
        await terminateProcess(this.child);
      }
    } catch {
      // The process or its group may already have exited.
    }
  }

  private send(message: object): void {
    if (this.ended) return;
    const body = JSON.stringify({ jsonrpc: "2.0", ...message });
    const length = Buffer.byteLength(body);
    if (length > MAX_MESSAGE_BYTES) {
      this.fail(new Error("The language server request is too large."));
      void this.forceStop();
      return;
    }
    this.child.stdin.write(`Content-Length: ${length}\r\n\r\n${body}`);
  }

  private readFrames(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length > 0) {
      if (this.contentLength === undefined) {
        const separator = this.buffer.indexOf(HEADER_SEPARATOR);
        if (separator === -1 && this.buffer.length <= MAX_HEADER_BYTES) return;
        if (separator < 0 || separator > MAX_HEADER_BYTES) throw new Error("Invalid LSP header.");

        const header = this.buffer.toString("ascii", 0, separator);
        const matches = Array.from(header.matchAll(/^Content-Length: (\d+)\r?$/gim));
        const length = Number(matches[0]?.[1]);
        if (matches.length !== 1 || !Number.isInteger(length) || length <= 0 || length > MAX_MESSAGE_BYTES) {
          throw new Error("Invalid LSP frame length.");
        }
        this.contentLength = length;
        this.buffer = this.buffer.subarray(separator + HEADER_SEPARATOR.length);
      }

      if (this.buffer.length < this.contentLength) return;
      const frame = this.buffer.toString("utf8", 0, this.contentLength);
      this.buffer = this.buffer.subarray(this.contentLength);
      this.contentLength = undefined;
      this.receive(JSON.parse(frame));
    }
  }

  private receive(message: unknown): void {
    if (!isObject(message) || message.jsonrpc !== "2.0") throw new Error("Invalid LSP message.");
    const { id, method, params, error, result } = message;
    if (typeof method === "string") {
      if (typeof id === "string" || typeof id === "number") {
        const response = this.onRequest(method, params);
        if (response === undefined) {
          this.send({ id, error: { code: -32601, message: "Client request is not supported." } });
        } else {
          this.send({ id, result: response });
        }
      } else {
        this.onNotification(method, params);
      }
      return;
    }

    if (typeof id !== "number") return;
    const request = this.pending.get(id);
    if (!request) return;
    this.pending.delete(id);
    clearTimeout(request.timer);
    if (error !== undefined) request.reject(new Error("The language server could not complete the request."));
    else request.resolve(result);
  }

  private fail(error: Error): void {
    this.ended = true;
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    this.pending.clear();
  }
}
