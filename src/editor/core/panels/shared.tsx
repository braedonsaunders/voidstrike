'use client';

import { ChevronRight } from 'lucide-react';
import { useState, type ReactNode } from 'react';

export function Section({
  title,
  badge,
  defaultOpen = true,
  children,
}: {
  title: string;
  badge?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  return (
    <section className="rounded-lg border border-void-800/40 bg-black">
      <button
        onClick={() => setIsOpen(!isOpen)}
        aria-expanded={isOpen}
        className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium text-void-300 hover:bg-white/5"
      >
        <ChevronRight className={`h-3.5 w-3.5 transition-transform ${isOpen ? 'rotate-90' : ''}`} />
        <span className="flex-1">{title}</span>
        {badge !== undefined && (
          <span className="rounded-full bg-accent/30 px-1.5 py-0.5 text-[10px]">{badge}</span>
        )}
      </button>
      {isOpen && <div className="px-3 pb-3">{children}</div>}
    </section>
  );
}

/** A button that shows whether its option is chosen. */
export function OptionButton({
  isActive,
  onClick,
  title,
  className = '',
  children,
}: {
  isActive: boolean;
  onClick: () => void;
  title?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      title={title}
      aria-pressed={isActive}
      className={`rounded-md border px-2 py-1.5 text-xs transition-colors ${
        isActive
          ? 'border-accent bg-accent/25 text-white'
          : 'border-transparent bg-editor text-void-300 hover:bg-white/10'
      } ${className}`}
    >
      {children}
    </button>
  );
}

export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  format = String,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  format?: (value: number) => string;
  onChange: (value: number) => void;
}) {
  return (
    <label className="block text-[11px] text-void-300">
      <span className="flex justify-between">
        <span>{label}</span>
        <span className="font-mono text-white">{format(value)}</span>
      </span>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="mt-1 w-full accent-accent"
      />
    </label>
  );
}

export function Toggle({
  label,
  isOn,
  onChange,
}: {
  label: string;
  isOn: boolean;
  onChange: (isOn: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between py-1 text-xs text-void-300">
      {label}
      <input
        type="checkbox"
        checked={isOn}
        onChange={(event) => onChange(event.target.checked)}
        className="h-4 w-4 accent-accent"
      />
    </label>
  );
}

const FIELD_CLASS =
  'mt-1 w-full rounded-md border border-void-800 bg-editor px-2 py-1.5 text-sm text-white';

export function TextField({
  label,
  value,
  isMultiline = false,
  type = 'text',
  onChange,
}: {
  label: string;
  value: string;
  isMultiline?: boolean;
  type?: 'text' | 'password';
  onChange: (value: string) => void;
}) {
  return (
    <label className="block text-[11px] text-void-300">
      {label}
      {isMultiline ? (
        <textarea
          rows={3}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className={FIELD_CLASS}
        />
      ) : (
        <input
          type={type}
          autoComplete="off"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className={FIELD_CLASS}
        />
      )}
    </label>
  );
}

export function SelectField({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: ReadonlyArray<{ value: string | number; label: string }>;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block text-[11px] text-void-300">
      {label}
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={FIELD_CLASS}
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

export function ActionButton({
  onClick,
  isDisabled = false,
  isPrimary = false,
  children,
}: {
  onClick: () => void;
  isDisabled?: boolean;
  isPrimary?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      disabled={isDisabled}
      className={`w-full rounded-md px-3 py-2 text-xs font-medium transition-opacity hover:opacity-85 disabled:opacity-40 ${
        isPrimary ? 'bg-accent text-white' : 'border border-void-800 bg-editor text-void-300'
      }`}
    >
      {children}
    </button>
  );
}
