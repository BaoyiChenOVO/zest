import React from 'react';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
}

interface SegmentedControlProps<T extends string> {
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  className?: string;
  buttonClassName?: string;
  ariaLabel?: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  className = '',
  buttonClassName = '',
  ariaLabel,
}: SegmentedControlProps<T>) {
  const activeIndex = Math.max(
    0,
    options.findIndex((opt) => opt.value === value)
  );
  const count = Math.max(1, options.length);

  return (
    <div
      className={`cca-segment ${className}`.trim()}
      role="group"
      aria-label={ariaLabel}
      style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}
    >
      <span
        className="cca-segment-indicator"
        aria-hidden="true"
        style={{
          width: `calc((100% - 6px) / ${count})`,
          transform: `translate3d(calc(${activeIndex} * 100%), 0, 0)`,
        }}
      />
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          className={`cca-segment-btn relative z-[1] ${buttonClassName}`.trim()}
          aria-pressed={value === opt.value}
          onClick={() => onChange(opt.value)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}
