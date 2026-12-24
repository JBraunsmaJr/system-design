import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';

/** A file input that is opened from elsewhere, by clicking it through
 * `inputRef`. */
export function FilePicker({
  inputRef,
  label,
  accept,
  onPick,
}: {
  inputRef: RefObject<HTMLInputElement | null>;
  label: string;
  accept?: string;
  /** Null when the picker was closed without choosing. */
  onPick: (files: File[] | null) => void;
}) {
  // React has no onCancel for a file input.
  const cancelled = useRef(onPick);
  useLayoutEffect(() => {
    cancelled.current = onPick;
  });
  useEffect(() => {
    const input = inputRef.current;
    const onCancel = () => cancelled.current(null);
    input?.addEventListener('cancel', onCancel);
    return () => input?.removeEventListener('cancel', onCancel);
  }, [inputRef]);
  return (
    <input
      ref={inputRef}
      type="file"
      multiple
      accept={accept}
      hidden
      aria-label={label}
      onChange={(event) => {
        const files = [...(event.target.files ?? [])];
        // Cleared so choosing the same file again still counts.
        event.target.value = '';
        onPick(files);
      }}
    />
  );
}
