// Immutable edits of the saved-request collections. The result is sent whole to dev:saveCollections.

import { newId, type Collection, type RequestDraft } from '../../../developer/model';

export type SaveTarget = { collectionId: string } | { newCollectionName: string };

/** Saves a draft into a collection: updates `requestId` in place when given, else adds it. */
export function saveRequest(
  collections: Collection[],
  target: SaveTarget,
  name: string,
  draft: RequestDraft,
  requestId: string | null = null,
  now = Date.now(),
): { collections: Collection[]; collectionId: string; requestId: string } {
  let list = collections;
  let collectionId: string;
  if ('newCollectionName' in target) {
    collectionId = newId();
    list = [...list, { id: collectionId, name: target.newCollectionName.trim() || 'Untitled collection', requests: [] }];
  } else {
    collectionId = target.collectionId;
    if (!list.some((c) => c.id === collectionId)) throw new Error('That collection no longer exists.');
  }
  // When moving to another collection, the request leaves its old one.
  if (requestId) list = list.map((c) => (c.id === collectionId ? c : { ...c, requests: c.requests.filter((r) => r.id !== requestId) }));
  const id = requestId ?? newId();
  const saved = { id, name: name.trim() || 'Untitled request', request: structuredClone(draft), updatedAt: now };
  list = list.map((c) => {
    if (c.id !== collectionId) return c;
    const exists = c.requests.some((r) => r.id === id);
    return { ...c, requests: exists ? c.requests.map((r) => (r.id === id ? saved : r)) : [...c.requests, saved] };
  });
  return { collections: list, collectionId, requestId: id };
}

export const renameCollection = (list: Collection[], id: string, name: string): Collection[] =>
  list.map((c) => (c.id === id ? { ...c, name: name.trim() || c.name } : c));

export const deleteCollection = (list: Collection[], id: string): Collection[] => list.filter((c) => c.id !== id);

export const renameRequest = (list: Collection[], requestId: string, name: string): Collection[] =>
  list.map((c) => ({ ...c, requests: c.requests.map((r) => (r.id === requestId ? { ...r, name: name.trim() || r.name } : r)) }));

export const deleteRequest = (list: Collection[], requestId: string): Collection[] =>
  list.map((c) => ({ ...c, requests: c.requests.filter((r) => r.id !== requestId) }));

export function findRequest(list: Collection[], requestId: string) {
  for (const c of list) {
    const r = c.requests.find((x) => x.id === requestId);
    if (r) return { collection: c, request: r };
  }
  return null;
}
