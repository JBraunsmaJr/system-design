/** How much of something is done, as a bar. What it says in words is up to
 * whoever shows it. `--progress-bar-width` sets its width. */
export function ProgressBar({ done, total, name }: { done: number; total: number; name: string }) {
  return (
    <span
      className="progress-bar"
      role="progressbar"
      aria-label={`${name} progress`}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
    >
      <span className="progress-bar__done" style={{ width: `${(done / total) * 100}%` }} />
    </span>
  );
}
