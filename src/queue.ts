/**
 * Runs tasks one at a time per key (here: per chat), while different keys run
 * in parallel. This stops two quick messages in the same chat from racing each
 * other, without making other chats wait.
 */
export class KeyedQueue {
  readonly #tails = new Map<string, Promise<void>>();

  run(key: string, task: () => Promise<void>): Promise<void> {
    const previous = this.#tails.get(key) ?? Promise.resolve();
    const current = previous.then(task, task);
    this.#tails.set(key, current);
    const cleanup = () => {
      if (this.#tails.get(key) === current) this.#tails.delete(key);
    };
    current.then(cleanup, cleanup);
    return current;
  }
}
