/**
 * Runs async tasks one at a time, in the order they were queued (e.g. encrypt-then-write saves, so
 * an older save can't finish last and overwrite a newer one). A failed task doesn't stop the queue.
 */
export function createSerialQueue() {
  let tail: Promise<unknown> = Promise.resolve();
  return function run<T>(task: () => Promise<T> | T): Promise<T> {
    const result = tail.then(task, task);
    tail = result.catch(() => {});
    return result;
  };
}
