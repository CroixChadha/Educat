import React from "react";

/** One of a few choices. The filled part slides to what is picked. */
export function Segments<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { id: T; name: string; icon?: React.ComponentType<{ className?: string }> }[];
  value: T;
  onChange: (id: T) => void;
}) {
  const index = Math.max(0, options.findIndex((o) => o.id === value));
  return (
    <div role="group" aria-label={label} className="segments self-start">
      <i
        aria-hidden="true"
        style={{ width: `calc((100% - 6px) / ${options.length})`, transform: `translateX(${index * 100}%)` }}
      />
      {options.map(({ id, name, icon: Icon }) => (
        <button
          key={id}
          type="button"
          aria-pressed={id === value}
          onClick={() => onChange(id)}
        >
          {Icon && <Icon className="h-[18px] w-[18px] max-[1180px]:hidden" />}
          {name}
        </button>
      ))}
    </div>
  );
}
