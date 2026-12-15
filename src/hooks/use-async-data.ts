"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiClientError } from "@/lib/api-client";

interface AsyncState<T> {
  data: T | null;
  error: ApiClientError | null;
  loading: boolean;
}

/**
 * Minimal fetch-state hook for directory pages: covers the four required UI
 * states (loading skeleton, data, empty, error with retry) without pulling
 * in a data-fetching library.
 */
export function useAsyncData<T>(fetcher: () => Promise<T>, deps: unknown[]): AsyncState<T> & { reload: () => void } {
  const [state, setState] = useState<AsyncState<T>>({ data: null, error: null, loading: true });
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(() => {
    let cancelled = false;
    setState((prev) => ({ data: prev.data, error: null, loading: true }));
    fetcherRef
      .current()
      .then((data) => {
        if (!cancelled) setState({ data, error: null, loading: false });
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setState({
            data: null,
            error:
              error instanceof ApiClientError
                ? error
                : new ApiClientError(500, "UNKNOWN", "Something went wrong. Please try again."),
            loading: false,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const cancel = reload();
    return cancel;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { ...state, reload };
}
