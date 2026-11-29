// A tiny in-process channel from the download manager to the navigation guard, which owns the
// security stats in kv (the download manager has no kv). Counts made before anyone listens are kept.

type Listener = () => void;
const listeners: Listener[] = [];
let unclaimed = 0;

/** The download manager calls this each time it holds a download back for a decision. */
export function noteDownloadWarned(): void {
  if (!listeners.length) unclaimed++;
  for (const l of listeners) l();
}

/** Subscribes to warnings; replays any that happened before the first subscriber. */
export function onDownloadWarned(listener: Listener): void {
  listeners.push(listener);
  for (; unclaimed > 0; unclaimed--) listener();
}
