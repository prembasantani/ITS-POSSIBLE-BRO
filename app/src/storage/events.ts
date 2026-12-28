import {useEffect, useState} from 'react';

type Listener = () => void;
const listeners = new Set<Listener>();

/** Call after any local DB write so screens re-read their data. */
export function emitChange() {
  listeners.forEach(l => l());
}

export function subscribe(l: Listener) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/**
 * Reads a value from the local DB and re-reads it whenever emitChange() fires.
 * `read` must be synchronous (op-sqlite executeSync); tables are small.
 */
export function useDbValue<T>(read: () => T, deps: unknown[]): T {
  const [value, setValue] = useState(read);
  useEffect(() => {
    setValue(read());
    return subscribe(() => setValue(read()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return value;
}
