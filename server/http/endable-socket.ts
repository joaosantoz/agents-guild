import { WebSocket } from "ws";

// After `terminate`, `ws` still gives the messages that had already arrived, and one of them could type in a terminal.
export class EndableSocket extends WebSocket {
  #isEnded = false;

  end(): void {
    this.#isEnded = true;
    this.terminate();
  }

  override emit(event: string | symbol, ...values: unknown[]): boolean {
    return this.#isEnded && event === "message" ? false : super.emit(event, ...values);
  }
}
