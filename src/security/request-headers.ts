import type { OnBeforeSendHeadersListenerDetails } from 'electron';
import type { WebSessions } from '../browser/web-sessions';

/**
 * Electron allows ONE onBeforeSendHeaders listener per session, but several features need to
 * adjust outgoing request headers (Google sign-in, Global Privacy Control, third-party cookie
 * blocking). They each add a transform here; one listener per web session runs them in order.
 */
export type HeaderTransform = (details: OnBeforeSendHeadersListenerDetails, headers: Record<string, string>) => void;

export function createRequestHeaders(sessions: WebSessions) {
  const transforms: HeaderTransform[] = [];
  sessions.onSession((ses) => {
    ses.webRequest.onBeforeSendHeaders((details, callback) => {
      const headers = details.requestHeaders;
      for (const transform of transforms) {
        try {
          transform(details, headers);
        } catch (err) {
          console.error('Header transform failed:', (err as Error).message);
        }
      }
      callback({ requestHeaders: headers });
    });
  });
  return { add: (transform: HeaderTransform) => void transforms.push(transform) };
}
export type RequestHeaders = ReturnType<typeof createRequestHeaders>;
