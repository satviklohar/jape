// Which Chromium session partitions web pages may use. Pure, so it can be unit-tested.
//
//  persist:jape            the default identity (cookies, logins and cache saved to disk)
//  persist:jape-id-<id>    one per extra identity (Work, Client A…), also saved to disk
//  jape-private-<id>       a private window: no "persist:" prefix, so Chromium keeps it in memory
//                          and everything is gone when it closes

export const DEFAULT_PARTITION = 'persist:jape';
const IDENTITY = /^persist:jape-id-([a-z0-9]{8,32})$/;
const PRIVATE = /^jape-private-([a-z0-9]{8,32})$/;

export const identityPartition = (id: string) => `persist:jape-id-${id}`;
export const privatePartition = (id: string) => `jape-private-${id}`;

export function isAllowedPartition(p: unknown): p is string {
  return p === DEFAULT_PARTITION || (typeof p === 'string' && (IDENTITY.test(p) || PRIVATE.test(p)));
}

export const isPrivatePartition = (p: string) => PRIVATE.test(p);
export const identityIdOf = (p: string): string | null => IDENTITY.exec(p)?.[1] ?? null;
