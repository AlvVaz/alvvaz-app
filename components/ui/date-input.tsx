"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ChangeEvent, KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { CalendarDays } from "lucide-react";

import { isIsoDate, MONTHS_LONG, parseIsoDate, toIsoDate } from "@/lib/quotes/dates";
import { cn } from "@/lib/utils";

const WEEKDAYS = ["D", "L", "M", "M", "J", "V", "S"];

const navButton =
  "flex h-8 w-8 items-center justify-center rounded-full text-slate-600 transition hover:bg-slate-100 hover:text-brand-900";

type MiniCalendarProps = {
  start: string | null;
  end: string | null;
  // Month to show when nothing is selected yet (defaults to today).
  initialMonth?: string | null;
  // Range mode previews the range under the cursor once a start is picked.
  range?: boolean;
  onPick: (iso: string) => void;
};

export function MiniCalendar({ start, end, initialMonth, range = false, onPick }: MiniCalendarProps) {
  const today = toIsoDate(new Date());
  const [view, setView] = useState(() => {
    const seed = start ?? initialMonth;
    const base = seed ? parseIsoDate(seed) : new Date();
    return new Date(base.getFullYear(), base.getMonth(), 1);
  });
  const [hovered, setHovered] = useState<string | null>(null);

  const year = view.getFullYear();
  const month = view.getMonth();
  const leadingBlanks = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const rangeEnd = end ?? (range && start && hovered && hovered > start ? hovered : null);

  return (
    <div>
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => setView(new Date(year, month - 1, 1))}
          aria-label="Mes anterior"
          className={navButton}
        >
          ‹
        </button>
        <span className="text-sm font-semibold capitalize text-brand-950">
          {MONTHS_LONG[month]} {year}
        </span>
        <button
          type="button"
          onClick={() => setView(new Date(year, month + 1, 1))}
          aria-label="Mes siguiente"
          className={navButton}
        >
          ›
        </button>
      </div>
      <div className="mt-2 grid grid-cols-7 text-center text-[10px] font-semibold text-slate-400">
        {WEEKDAYS.map((day, index) => (
          <span key={index} className="py-1">
            {day}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-y-1" onMouseLeave={() => setHovered(null)}>
        {Array.from({ length: leadingBlanks }, (_, index) => (
          <span key={`blank-${index}`} />
        ))}
        {Array.from({ length: daysInMonth }, (_, index) => {
          const iso = toIsoDate(new Date(year, month, index + 1));
          const isEndpoint = iso === start || iso === rangeEnd;
          const isInRange = Boolean(start && rangeEnd && iso > start && iso < rangeEnd);
          return (
            <button
              key={iso}
              type="button"
              onClick={() => onPick(iso)}
              onMouseEnter={() => setHovered(iso)}
              aria-pressed={isEndpoint}
              className={`mx-auto flex h-9 w-9 items-center justify-center rounded-full text-sm transition ${
                isEndpoint
                  ? "bg-brand-950 font-semibold text-white"
                  : isInRange
                    ? "bg-brand-100 text-brand-900"
                    : "text-slate-700 hover:bg-slate-100"
              } ${iso === today && !isEndpoint ? "font-bold text-brand-700 ring-1 ring-brand-300" : ""}`}
            >
              {index + 1}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const POPOVER_WIDTH = 300;
const POPOVER_GAP = 8;
const VIEWPORT_MARGIN = 12;

type Position = { top: number; left: number };

// "above" keeps its offset from the field's top to the popover's bottom edge, so a taller
// month grows upward instead of covering the field.
type Placement = { side: "below" | "above"; offset: number };

// Below the field when it fits, otherwise above.
function getPlacement(anchor: HTMLElement, popover: HTMLElement | null): Placement {
  const rect = anchor.getBoundingClientRect();
  const height = popover?.offsetHeight ?? 320;
  if (rect.bottom + POPOVER_GAP + height <= window.innerHeight - VIEWPORT_MARGIN) {
    return { side: "below", offset: POPOVER_GAP };
  }
  const top = Math.max(VIEWPORT_MARGIN, rect.top - POPOVER_GAP - height);
  return { side: "above", offset: top + height - rect.top };
}

function getPosition(anchor: HTMLElement, popover: HTMLElement | null, placement: Placement): Position {
  const rect = anchor.getBoundingClientRect();
  const height = popover?.offsetHeight ?? 320;
  const top = placement.side === "below" ? rect.bottom + placement.offset : rect.top + placement.offset - height;
  const left = Math.min(Math.max(VIEWPORT_MARGIN, rect.left), window.innerWidth - POPOVER_WIDTH - VIEWPORT_MARGIN);
  return { top, left };
}

// Digits typed get the dashes added (20261130 -> 2026-11-30); deleting is left as typed.
function formatTyped(raw: string, previous: string) {
  const cleaned = raw.replace(/[^\d-]/g, "").slice(0, 10);
  if (cleaned.length < previous.length) return cleaned;
  const digits = cleaned.replace(/-/g, "").slice(0, 8);
  if (digits.length <= 4) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 4)}-${digits.slice(4)}`;
  return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6)}`;
}

type DateInputProps = {
  name?: string;
  // Shown at the top of the calendar and read by screen readers.
  label: string;
  // Controlled when value is given; otherwise starts at defaultValue and follows form.reset().
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  required?: boolean;
  disabled?: boolean;
  // Classes for the text box, so each form keeps its own field style.
  className?: string;
};

// Date box with the cotizaciones calendar. Still typeable, always YYYY-MM-DD.
export function DateInput({
  name,
  label,
  value,
  defaultValue = "",
  onChange,
  required,
  disabled,
  className,
}: DateInputProps) {
  const isControlled = value !== undefined;
  const [internalValue, setInternalValue] = useState(defaultValue);
  const committed = isControlled ? value : internalValue;
  const [text, setText] = useState(committed);
  const [isOpen, setOpen] = useState(false);
  const open = isOpen && !disabled;
  const containerRef = useRef<HTMLSpanElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState<Position | null>(null);

  // Keep the box in step when the form changes the date (autofill, reset, loading a record).
  const [shownCommitted, setShownCommitted] = useState(committed);
  if (shownCommitted !== committed) {
    setShownCommitted(committed);
    setText(committed);
  }

  useEffect(() => {
    inputRef.current?.setCustomValidity("");
  }, [committed]);

  useEffect(() => {
    if (isControlled) return;
    const form = inputRef.current?.form;
    if (!form) return;
    const handleReset = () => setInternalValue(defaultValue);
    form.addEventListener("reset", handleReset);
    return () => form.removeEventListener("reset", handleReset);
  }, [defaultValue, isControlled]);

  // The calendar floats over the page (inside modals and scroll boxes too) and follows the field.
  useLayoutEffect(() => {
    const anchor = containerRef.current;
    if (!open || !anchor) return;
    const placement = getPlacement(anchor, popoverRef.current);
    const update = () => setPosition(getPosition(anchor, popoverRef.current, placement));
    const handleScroll = () => {
      const rect = anchor.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight) {
        setOpen(false);
        return;
      }
      update();
    };
    update();
    window.addEventListener("scroll", handleScroll, true);
    window.addEventListener("resize", update);
    const observer = new ResizeObserver(update);
    if (popoverRef.current) observer.observe(popoverRef.current);
    return () => {
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", update);
      observer.disconnect();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (containerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [open]);

  const commit = (next: string) => {
    if (!isControlled) setInternalValue(next);
    onChange?.(next);
  };

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const next = formatTyped(event.target.value, text);
    setText(next);
    if (next === "" || isIsoDate(next)) {
      event.target.setCustomValidity("");
      if (next !== committed) commit(next);
    } else {
      event.target.setCustomValidity("Escribe la fecha como AAAA-MM-DD.");
    }
  };

  // An unfinished or impossible date goes back to the last valid one.
  const handleBlur = () => {
    if (text === committed) return;
    setText(committed);
    inputRef.current?.setCustomValidity("");
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape" && open) {
      event.preventDefault();
      setOpen(false);
    } else if (event.key === "Tab") {
      setOpen(false);
    } else if (event.key === "ArrowDown" && event.altKey) {
      event.preventDefault();
      setOpen(true);
    }
  };

  return (
    // A span, since some forms wrap the field in a <label>.
    <span ref={containerRef} className="relative block">
      <input
        ref={inputRef}
        type="text"
        name={name}
        value={text}
        required={required}
        disabled={disabled}
        inputMode="numeric"
        autoComplete="off"
        placeholder="aaaa-mm-dd"
        aria-label={label}
        onChange={handleChange}
        onBlur={handleBlur}
        onClick={() => setOpen(true)}
        onKeyDown={handleKeyDown}
        className={cn("pr-11", className)}
      />
      <button
        type="button"
        tabIndex={-1}
        disabled={disabled}
        onClick={() => {
          setOpen((prev) => !prev);
          inputRef.current?.focus();
        }}
        aria-label={`Abrir calendario: ${label}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="absolute inset-y-0 right-3 flex items-center text-slate-500 transition hover:text-brand-900 disabled:text-slate-300"
      >
        <CalendarDays className="h-4 w-4" aria-hidden="true" />
      </button>
      {open
        ? createPortal(
            <div
              ref={popoverRef}
              role="dialog"
              aria-label={label}
              className="fixed z-[60] rounded-2xl border border-slate-200 bg-white p-3 shadow-[0_12px_32px_rgba(28,41,66,0.18)]"
              style={{
                top: position?.top ?? 0,
                left: position?.left ?? 0,
                width: POPOVER_WIDTH,
                visibility: position ? "visible" : "hidden",
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  setOpen(false);
                  inputRef.current?.focus();
                }
              }}
            >
              <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-brand-600">{label}</p>
              <MiniCalendar
                key={committed}
                start={committed || null}
                end={null}
                onPick={(iso) => {
                  commit(iso);
                  setText(iso);
                  inputRef.current?.setCustomValidity("");
                  setOpen(false);
                  inputRef.current?.focus();
                }}
              />
            </div>,
            document.body
          )
        : null}
    </span>
  );
}
