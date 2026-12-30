import type { ReactNode } from 'react';

/** One thing to set: what it is, what it does, and its control. `action` is
 * a switch or a button beside the title; anything longer goes beneath. */
export function SettingsCard({
  title,
  hint,
  action,
  children,
  isDangerous = false,
}: {
  title: string;
  hint?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  /** Sets it apart, for what cannot be undone or shuts people out. */
  isDangerous?: boolean;
}) {
  return (
    <section
      className={`settings-section-card${isDangerous ? ' settings-section-card--danger' : ''}`}
      aria-label={title}
    >
      <div className="settings-section-card__header">
        <div>
          <h3>{title}</h3>
          {hint && <p>{hint}</p>}
        </div>
        {action}
      </div>
      {children && <div className="settings-section-card__body">{children}</div>}
    </section>
  );
}

export function SettingsSwitch({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="toggle-switch">
      <input
        type="checkbox"
        role="switch"
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="toggle-slider" />
    </label>
  );
}
