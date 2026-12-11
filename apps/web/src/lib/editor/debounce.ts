export interface Debouncer<TArgs extends readonly unknown[]> {
  schedule: (...args: TArgs) => void;
  cancel: () => void;
  isPending: () => boolean;
}

/**
 * Creates a cancellable debouncer (used for REQ-DEV-09: 600 ms auto-recompute).
 */
export function createDebouncer<TArgs extends readonly unknown[]>(
  delayMs: number,
  callback: (...args: TArgs) => void,
): Debouncer<TArgs> {
  let timer: ReturnType<typeof setTimeout> | null = null;

  return {
    schedule(...args: TArgs): void {
      if (timer !== null) {
        clearTimeout(timer);
      }
      timer = setTimeout(() => {
        timer = null;
        callback(...args);
      }, delayMs);
    },
    cancel(): void {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    },
    isPending(): boolean {
      return timer !== null;
    },
  };
}
