import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";

export interface Option {
  value: string;
  label: string;
}

const MAX_RENDER = 200;

export interface SearchableSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: Option[];
  placeholder?: string;
  loading?: boolean;
  disabled?: boolean;
  minWidth?: number;
}

export function SearchableSelect({
  value,
  onChange,
  options,
  placeholder = "Select…",
  loading = false,
  disabled = false,
  minWidth = 200,
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [highlight, setHighlight] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function onDown(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  useEffect(() => {
    if (open) {
      setSearch("");
      setHighlight(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase();
    const matches = !search
      ? options
      : options.filter((o) => o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q));
    return matches.slice(0, MAX_RENDER);
  }, [options, search]);

  const displayLabel = options.find((o) => o.value === value)?.label ?? value;

  function pick(opt: Option) {
    onChange(opt.value);
    setOpen(false);
  }

  function onKeyDown(e: KeyboardEvent) {
    if (!open) {
      if (e.key === "Enter" || e.key === "ArrowDown") {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight((i) => (i < filtered.length - 1 ? i + 1 : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((i) => (i > 0 ? i - 1 : filtered.length - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const opt = filtered[highlight];
      if (opt) pick(opt);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }

  return (
    <div className="ss" ref={containerRef} onKeyDown={onKeyDown} style={{ minWidth }}>
      <button type="button" className="ss-trigger" disabled={disabled} onClick={() => setOpen((v) => !v)}>
        <span className={displayLabel ? "" : "ss-placeholder"}>{displayLabel || placeholder}</span>
        <span className="ss-chevron">▾</span>
      </button>
      {open && (
        <div className="ss-menu">
          <input
            ref={inputRef}
            className="ss-search"
            placeholder="Search…"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setHighlight(0);
            }}
          />
          <div className="ss-list" role="listbox">
            {loading ? (
              <div className="ss-empty">Loading…</div>
            ) : filtered.length === 0 ? (
              <div className="ss-empty">No results</div>
            ) : (
              filtered.map((opt, i) => (
                <div
                  key={opt.value}
                  role="option"
                  aria-selected={opt.value === value}
                  className={`ss-option${i === highlight ? " active" : ""}`}
                  title={opt.label}
                  onMouseEnter={() => setHighlight(i)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pick(opt);
                  }}
                >
                  {opt.label}
                </div>
              ))
            )}
          </div>
          {filtered.length >= MAX_RENDER && (
            <div className="ss-empty">showing first {MAX_RENDER} — type to narrow</div>
          )}
        </div>
      )}
    </div>
  );
}
