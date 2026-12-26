import { WebSocket } from "ws";

// After `terminate`, `ws` still gives the messages that had already arrived, and one of them could type in a terminal.
// `ended` is told before `end` returns, and `close` only later.
export class EndableSocket extends WebSocket {
  #isEnded = false;

  end(): void {
    this.#isEnded = true;
    this.terminate();
    this.emit("ended");
  }

  override emit(event: string | symbol, ...values: unknown[]): boolean {
    return this.#isEnded && event === "message" ? false : super.emit(event, ...values);
  }
}
