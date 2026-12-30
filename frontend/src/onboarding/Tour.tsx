import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useOnboarding } from "./store";

interface Stop {
  title: string;
  text: React.ReactNode;
  /** `data-tour` names of what to light up. */
  targets: string[];
}

const B: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <strong className="font-[650]">{children}</strong>
);

const STOPS: Stop[] = [
  {
    title: "This is home",
    targets: ["lesson", "knowledge"],
    text: (
      <>
        <p>
          <B>Start</B> takes you to what’s next, every time.
        </p>
        <p>
          Each square is a concept. It fills in when you pass a lab or a check, so it shows what
          you’ve proven, not just what you’ve read.
        </p>
      </>
    ),
  },
  {
    title: "Your tutor and your labs",
    targets: ["tutor-modes", "lab-head"],
    text: (
      <>
        <p>
          Change how it teaches: <B>Explain</B> tells you, <B>Socratic</B> asks you, <B>Feynman</B>{" "}
          has you teach it, and <B>Lab coach</B> helps while you code.
        </p>
        <p>Labs open on the right. Stuck in one? Hints go from a small nudge to a full walkthrough.</p>
      </>
    ),
  },
  {
    title: "Make it stick",
    targets: ["nav-review", "nav-recall"],
    text: (
      <>
        <p>
          <B>Practice</B> gives you code to review and bugs to find.
        </p>
        <p>
          <B>Recall</B> brings back what you’ve learned just before you’d forget it. A few minutes a
          day is enough.
        </p>
      </>
    ),
  },
  {
    title: "Change anything, any time",
    targets: ["provider-selector", "settings-menu"],
    text: (
      <>
        <p>
          The button at the top right shows which model is answering. A filled dot means it’s
          available. You can switch in the middle of a lesson.
        </p>
        <p>Settings, dark mode and this tour are at the bottom left.</p>
      </>
    ),
  },
];

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

const PAD = 6;
const GAP = 16;
const EDGE = 16;
const CARD_WIDTH = 350;

function findBoxes(targets: string[]): Box[] {
  const boxes = targets.flatMap((name) => {
    const rect = document.querySelector(`[data-tour="${name}"]`)?.getBoundingClientRect();
    if (!rect || rect.width === 0) return [];
    const left = Math.max(EDGE / 4, rect.left - PAD);
    const top = Math.max(EDGE / 4, rect.top - PAD);
    return [
      {
        left,
        top,
        width: Math.min(rect.right + PAD, window.innerWidth - EDGE / 4) - left,
        height: Math.min(rect.bottom + PAD, window.innerHeight - EDGE / 4) - top,
      },
    ];
  });
  // Neighbors are lit up as one
  if (boxes.length !== 2 || overlap(boxes[0], boxes[1]) === 0) return boxes;
  const [a, b] = boxes;
  const left = Math.min(a.left, b.left);
  const top = Math.min(a.top, b.top);
  return [
    {
      left,
      top,
      width: Math.max(a.left + a.width, b.left + b.width) - left,
      height: Math.max(a.top + a.height, b.top + b.height) - top,
    },
  ];
}

const overlap = (a: Box, b: Box) =>
  Math.max(0, Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left)) *
  Math.max(0, Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top));

/** Beside what is lit up, wherever the card covers the least of it. */
function placeCard(boxes: Box[], height: number): { left: number; top: number } {
  const clamp = (value: number, max: number) => Math.round(Math.max(EDGE, Math.min(value, max - EDGE)));
  const at = (left: number, top: number): Box => ({
    left: clamp(left, window.innerWidth - CARD_WIDTH),
    top: clamp(top, window.innerHeight - height),
    width: CARD_WIDTH,
    height,
  });
  const middle = at((window.innerWidth - CARD_WIDTH) / 2, (window.innerHeight - height) / 2);
  if (boxes.length === 0) return { left: middle.left, top: middle.top };

  const left = Math.min(...boxes.map((b) => b.left));
  const right = Math.max(...boxes.map((b) => b.left + b.width));
  const top = Math.min(...boxes.map((b) => b.top));
  const bottom = Math.max(...boxes.map((b) => b.top + b.height));
  const spots = [
    at(right + GAP, top),
    at((left + right - CARD_WIDTH) / 2, bottom + GAP),
    middle,
    at((left + right - CARD_WIDTH) / 2, top - height - GAP),
    at(window.innerWidth, window.innerHeight),
  ];
  const covered = (spot: Box) => boxes.reduce((sum, box) => sum + overlap(spot, box), 0);
  const best = spots.reduce((a, b) => (covered(b) < covered(a) ? b : a));
  return { left: best.left, top: best.top };
}

/** Four stops on the real app, with everything but the point of interest dimmed. */
export const Tour: React.FC = () => {
  const { endTour, goToStop, tourStop } = useOnboarding();
  const stop = STOPS[tourStop];
  const card = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [cardHeight, setCardHeight] = useState(260);

  // The screen underneath is still loading or moving at first, so keep measuring
  useLayoutEffect(() => {
    const measure = () => {
      const next = findBoxes(stop.targets);
      setBoxes((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
      if (card.current) setCardHeight(card.current.offsetHeight);
    };
    measure();
    const timer = window.setInterval(measure, 150);
    window.addEventListener("resize", measure);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("resize", measure);
    };
  }, [stop]);

  useEffect(() => heading.current?.focus(), [tourStop]);

  const last = tourStop === STOPS.length - 1;
  const next = () => (last ? endTour() : goToStop(tourStop + 1));
  const back = () => tourStop > 0 && goToStop(tourStop - 1);

  // Nothing behind the tour can be clicked or tabbed to
  useEffect(() => {
    const shell = document.getElementById("app-shell");
    shell?.setAttribute("inert", "");
    return () => shell?.removeAttribute("inert");
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") endTour();
      else if (event.key === "ArrowRight") next();
      else if (event.key === "ArrowLeft") back();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const place = placeCard(boxes, cardHeight);

  return (
    <div role="dialog" aria-modal="true" aria-label="Tour" className="fixed inset-0 z-[70]">
      <svg aria-hidden="true" className="absolute inset-0 h-full w-full">
        <mask id="tour-holes">
          <rect width="100%" height="100%" fill="white" />
          {boxes.map((box, i) => (
            <rect key={i} x={box.left} y={box.top} width={box.width} height={box.height} rx="10" fill="black" />
          ))}
        </mask>
        <rect width="100%" height="100%" fill="rgb(43 24 18 / 0.56)" mask="url(#tour-holes)" />
      </svg>
      {boxes.map((box, i) => (
        <span
          key={i}
          aria-hidden="true"
          className="absolute rounded-[10px] shadow-[0_0_0_3px_#ecb6dc,0_0_0_5px_#46241a]"
          style={box}
        />
      ))}

      <div
        ref={card}
        className="absolute px-[22px] pt-5 pb-4 flex flex-col gap-[11px] rounded-[11px] border border-ink/60 bg-canvas text-ink shadow-2xl transition-[left,top] duration-300"
        style={{ width: CARD_WIDTH, ...place }}
      >
        <p className="text-[14.5px] text-ink-muted">
          {tourStop + 1} of {STOPS.length}
        </p>
        <h2
          ref={heading}
          tabIndex={-1}
          className="font-editorial text-[23px] font-[650] leading-tight tracking-[-0.015em] outline-none focus-visible:outline-none"
        >
          {stop.title}
        </h2>
        <div className="flex flex-col gap-2.5 text-[15.5px] leading-normal">{stop.text}</div>
        <div className="mt-1 flex items-center justify-between gap-2">
          {last ? (
            <span />
          ) : (
            <button
              type="button"
              onClick={endTour}
              className="btn-icon -ml-2 min-h-[42px] px-2 text-[15px] font-semibold"
            >
              End tour
            </button>
          )}
          <span className="flex gap-2">
            {tourStop > 0 && (
              <button type="button" onClick={back} className="btn-tool">
                Back
              </button>
            )}
            <button type="button" onClick={next} className="btn-main btn-lg min-h-[42px] text-[15.5px]">
              {last ? "Done" : "Next"}
            </button>
          </span>
        </div>
      </div>
    </div>
  );
};
