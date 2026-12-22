'use client';

import { SELECT_CLASS } from './styles';

interface SettingSelectProps<T extends string> {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  isReadOnly?: boolean;
  onChange: (value: T) => void;
}

export function SettingSelect<T extends string>({
  label,
  value,
  options,
  isReadOnly = false,
  onChange,
}: SettingSelectProps<T>) {
  return (
    <label className="flex min-w-0 flex-col gap-1.5 text-xs text-white/60">
      {label}
      <select
        value={value}
        disabled={isReadOnly}
        onChange={(event) => onChange(event.target.value as T)}
        className={`${SELECT_CLASS} w-full`}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
