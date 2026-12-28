import { useEffect, useReducer, useState } from 'react';
import type { ScanEvent } from '@openhood/shared';
import { initialLive, reduceLive, type LiveState } from '../lib/live.js';

export type Connection = 'connecting' | 'open' | 'reconnecting' | 'not_found';

const EVENT_TYPES = ['status', 'section', 'done', 'error'] as const;

/**
 * Follows a scan's event stream. EventSource reconnects by itself and sends Last-Event-ID, and
 * the API replays exactly the missed events, so a dropped connection loses nothing.
 */
export function useScan(scanId: string): { state: LiveState; connection: Connection } {
  const [state, dispatch] = useReducer(
    (s: LiveState, e: ScanEvent) => reduceLive(s, e, performance.now()),
    initialLive,
  );
  const [connection, setConnection] = useState<Connection>('connecting');

  useEffect(() => {
    const source = new EventSource(`/api/scans/${encodeURIComponent(scanId)}/events`);
    let gotAny = false;
    const onEvent = (msg: MessageEvent<string>) => {
      gotAny = true;
      setConnection('open');
      try {
        const event = JSON.parse(msg.data) as ScanEvent;
        dispatch(event);
        if (event.type === 'done' || event.type === 'error') source.close();
      } catch {
        // The API validates every event, so this would be a proxy mangling the stream.
      }
    };
    for (const type of EVENT_TYPES) source.addEventListener(type, onEvent);
    source.onopen = () => setConnection('open');
    source.onerror = () => {
      if (source.readyState === EventSource.CLOSED) {
        // Closed without retrying: the API answered with an error status (unknown scan).
        if (!gotAny) setConnection('not_found');
      } else {
        setConnection('reconnecting');
      }
    };
    return () => source.close();
  }, [scanId]);

  return { state, connection };
}
