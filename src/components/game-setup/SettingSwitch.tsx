interface SettingSwitchProps {
  label: string;
  /** Explains it when the mouse rests on it. */
  title?: string;
  isOn: boolean;
  /** Guests see what the host has chosen. */
  isReadOnly?: boolean;
  onChange: (isOn: boolean) => void;
}

export function SettingSwitch({ label, title, isOn, isReadOnly, onChange }: SettingSwitchProps) {
  return (
    <label
      title={title}
      className="flex cursor-pointer flex-col gap-1.5 whitespace-nowrap text-xs text-white/60"
    >
      {label}
      <input
        type="checkbox"
        role="switch"
        aria-checked={isOn}
        checked={isOn}
        disabled={isReadOnly}
        onChange={(event) => onChange(event.target.checked)}
        className="peer sr-only"
      />
      <span className="relative my-1.5 h-5 w-9 rounded-full bg-white/20 transition-colors after:absolute after:left-0.5 after:top-0.5 after:h-4 after:w-4 after:rounded-full after:bg-white after:transition-transform peer-checked:bg-(--console-glow) peer-checked:after:translate-x-4 peer-focus-visible:ring-2 peer-focus-visible:ring-white" />
    </label>
  );
}
