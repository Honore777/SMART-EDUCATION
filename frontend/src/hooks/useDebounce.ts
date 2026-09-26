'use client';

import { useEffect, useState } from 'react';

/**
 * Delay a rapidly changing value.
 *
 * Used by the student autosuggest so a teacher typing a name does not fire a
 * request on every keystroke over a slow school connection.
 */
export function useDebounce<T>(value: T, delay = 300): T {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);

  return debounced;
}
