import React, { useEffect, useRef, useState } from "react";
import cat from "../assets/cat.png";
import { ArrowLeft, Check, Copy, Lock } from "../components/icons";
import { LAST_STEP, useOnboarding } from "./store";

const SPRINKLES = ["bg-learn", "bg-check", "bg-go", "bg-alert", "bg-learn", "bg-go"];
const TILT = [14, -10, 18, -16, 10, -14];

/** The frame around every setup step. Return presses the main button. */
export const Step: React.FC<{
  title: string;
  text?: React.ReactNode;
  /** The colored half with the picture. Without it the step takes the full width. */
  picture?: React.ReactNode;
  pictureClass?: string;
  /** The buttons at the bottom right. */
  actions: React.ReactNode;
  onSubmit?: () => void;
  onBack?: () => void;
  children?: React.ReactNode;
}> = ({ title, text, picture, pictureClass = "bg-sidebar", actions, onSubmit, onBack, children }) => {
  const { map, phase, step, skipSetup } = useOnboarding();
  const heading = useRef<HTMLHeadingElement>(null);

  // Screen readers and the keyboard start at the top of each step
  useEffect(() => heading.current?.focus(), [title]);

  return (
    <form
      className="relative h-screen w-screen flex flex-col overflow-hidden bg-canvas text-ink"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit?.();
      }}
    >
      <div className="absolute inset-x-0 top-0 z-10 h-12 app-drag-region" />
      {phase === "setup" && step > 1 && !(step === 6 && map.status === "done") && (
        <button
          type="button"
          onClick={skipSetup}
          className="btn-icon app-no-drag absolute top-3.5 right-4 z-20 min-h-10 px-3 bg-canvas text-[15px] font-semibold"
        >
          Skip setup
        </button>
      )}

      <div className="flex-1 min-h-0 flex">
        <section
          className={`flex-[1.3] min-w-0 overflow-y-auto pl-14 pr-10 pt-14 pb-6 flex flex-col ${
            picture ? "" : "items-center"
          }`}
        >
          <div className={`my-auto w-full flex flex-col gap-[18px] ${picture ? "max-w-[620px]" : "max-w-[940px]"}`}>
            <div className="flex flex-col gap-2.5">
              <h1
                ref={heading}
                tabIndex={-1}
                className="font-editorial text-[38px] font-[650] leading-[1.06] tracking-[-0.028em] outline-none focus-visible:outline-none"
              >
                {title}
              </h1>
              {text && <p className="text-[17px] leading-normal">{text}</p>}
            </div>
            {children}
          </div>
        </section>
        {picture && (
          <div
            className={`relative flex-1 min-w-0 overflow-hidden grid place-items-center border-l border-hairline ${pictureClass}`}
          >
            {picture}
          </div>
        )}
      </div>

      <footer className="shrink-0 min-h-[76px] px-7 py-3 grid grid-cols-[1fr_auto_1fr] items-center gap-4 border-t border-hairline">
        <span>
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="btn-icon min-h-[46px] px-3 inline-flex items-center gap-2.5 text-[15.5px] font-semibold"
            >
              <ArrowLeft className="h-[18px] w-[18px]" />
              Back
            </button>
          )}
        </span>
        {phase === "setup" ? <Progress step={step} /> : <span />}
        <span className="justify-self-end flex items-center gap-2.5">{actions}</span>
      </footer>
    </form>
  );
};

const Progress: React.FC<{ step: number }> = ({ step }) => (
  <span role="img" aria-label={`Step ${step} of ${LAST_STEP}`} className="flex items-center gap-[9px]">
    {SPRINKLES.map((color, i) => (
      <span
        key={i}
        className={`h-[22px] w-2 rounded-full border border-ink/70 ${i < step ? color : ""}`}
        style={{ transform: `rotate(${TILT[i]}deg)` }}
      />
    ))}
  </span>
);

/** The cat among sprinkles. It hops once, when it appears and when petted. */
export const HappyCat: React.FC = () => {
  const [hops, setHops] = useState(0);
  const sprinkles: [number, number, number, string][] = [
    [8, 18, 20, "bg-go"],
    [20, 8, -30, "bg-[#fdefd3]"],
    [78, 12, 35, "bg-check"],
    [88, 30, -20, "bg-go"],
    [12, 66, -15, "bg-check"],
    [84, 70, 28, "bg-[#fdefd3]"],
    [30, 86, 60, "bg-go"],
    [66, 88, -40, "bg-[#fdefd3]"],
    [50, 6, 10, "bg-alert"],
  ];
  return (
    <div key={hops} className="absolute inset-0 grid place-items-center">
      {sprinkles.map(([left, top, turn, color], i) => (
        <span
          key={i}
          aria-hidden="true"
          className={`setup-sprinkle absolute w-[13px] h-[38px] rounded-full border-[1.5px] border-[#643a27] ${color}`}
          style={{ left: `${left}%`, top: `${top}%`, rotate: `${turn}deg`, animationDelay: `${i * 60}ms` }}
        />
      ))}
      <button type="button" aria-label="Pet the cat" onClick={() => setHops(hops + 1)} className="p-3 rounded-2xl">
        <img src={cat} alt="" draggable={false} className="setup-cat w-[210px] h-auto" />
      </button>
    </div>
  );
};

type IconType = React.ComponentType<{ className?: string }>;

/** One place your words pass through. */
export const Place: React.FC<{
  icon?: IconType;
  name: string;
  note: string;
  className?: string;
}> = ({ icon: Icon, name, note, className = "bg-canvas" }) => (
  <div className={`w-[250px] px-4 py-3 flex items-center gap-[13px] rounded-lg border border-ink/60 ${className}`}>
    {Icon ? (
      <Icon className="h-7 w-7 shrink-0" />
    ) : (
      <img src={cat} alt="" className="w-[34px] h-auto shrink-0" />
    )}
    <span className="min-w-0">
      <span className="block truncate text-[16.5px] font-[650]">{name}</span>
      <span className="block text-[14.5px]">{note}</span>
    </span>
  </div>
);

/** The way from one place to the next, with your words moving along it. */
export const Way: React.FC<{ label?: string; locked?: boolean; broken?: boolean }> = ({
  label,
  locked,
  broken,
}) => (
  <div className="relative w-[250px] h-[72px] flex items-center">
    <span
      aria-hidden="true"
      className={`absolute left-10 inset-y-0 border-l-2 border-ink/70 ${broken ? "border-dashed" : ""}`}
    />
    {!broken &&
      ["bg-learn", "bg-go"].map((color, i) => (
        <span
          key={color}
          aria-hidden="true"
          className={`setup-traveler absolute left-[35px] top-[30px] h-3 w-3 rounded-full border border-ink/70 ${color}`}
          style={{ animationDelay: `${i * -900}ms` }}
        />
      ))}
    <span className="ml-16 flex items-center gap-2 text-[14.5px]">
      {locked && <Lock className="h-[19px] w-[19px]" />}
      {label}
    </span>
  </div>
);

/** A command to run in Terminal, with a copy button. */
export const CommandLine: React.FC<{ command: string }> = ({ command }) => {
  const [copied, setCopied] = useState(false);
  return (
    <div className="always-dark flex items-center justify-between gap-3 py-1.5 pl-4 pr-1.5 rounded-lg bg-canvas text-ink">
      <code className="min-w-0 font-mono text-[14.5px] break-all">{command}</code>
      <button
        type="button"
        onClick={() => {
          void navigator.clipboard.writeText(command).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1600);
          });
        }}
        className="btn-tool shrink-0 min-h-[38px]"
      >
        {copied ? <Check className="h-[18px] w-[18px]" /> : <Copy className="h-[18px] w-[18px]" />}
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
};

export function Segments<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { id: T; name: string }[];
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
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          aria-pressed={option.id === value}
          onClick={() => onChange(option.id)}
        >
          {option.name}
        </button>
      ))}
    </div>
  );
}

export const Labeled: React.FC<{ label: string; note?: React.ReactNode; children: React.ReactNode }> = ({
  label,
  note,
  children,
}) => (
  <label className="flex flex-col gap-1.5 text-[15px] font-semibold">
    {label}
    {children}
    {note && <span className="text-[14.5px] font-normal text-ink-muted">{note}</span>}
  </label>
);

/** Three sprinkles and what is being waited for. */
export const Waiting: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <p role="status" className="flex items-center gap-2.5 text-[15.5px]">
    <span aria-hidden="true" className="flex gap-1">
      {["bg-learn", "bg-check", "bg-go"].map((color, i) => (
        <span
          key={color}
          className={`h-[15px] w-1.5 rounded-full ${color}`}
          style={{ animation: `sprinkle-hop 900ms ease-in-out ${i * 150}ms infinite` }}
        />
      ))}
    </span>
    {children}
  </p>
);
