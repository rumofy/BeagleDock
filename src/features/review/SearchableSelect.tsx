import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search } from "lucide-react";

export interface SearchableOption {
  value: string;
  label: string;
  badge?: string;
  sublabel?: string;
}

interface SearchableSelectProps {
  value: string;
  options: SearchableOption[];
  onChange: (value: string) => void;
  placeholder: string;
  emptyLabel: string;
  ariaLabel: string;
  icon?: React.ReactNode;
  align?: "left" | "right";
  triggerClassName?: string;
  mono?: boolean;
}

export function SearchableSelect({
  value,
  options,
  onChange,
  placeholder,
  emptyLabel,
  ariaLabel,
  icon,
  align = "left",
  triggerClassName = "",
  mono = false,
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlighted, setHighlighted] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selected = useMemo(
    () => options.find((o) => o.value === value) || options[0] || null,
    [options, value],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.sublabel && o.sublabel.toLowerCase().includes(q)),
    );
  }, [options, query]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setHighlighted(0);
    const id = requestAnimationFrame(() => inputRef.current?.focus());
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      cancelAnimationFrame(id);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [open]);

  useEffect(() => {
    setHighlighted(0);
  }, [query]);

  const pick = (opt: SearchableOption) => {
    onChange(opt.value);
    setOpen(false);
  };

  return (
    <div ref={rootRef} className="relative inline-block">
      <button
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center justify-between gap-2 px-2.5 py-1 rounded-lg border text-xs font-semibold transition-colors max-w-[260px] ${
          triggerClassName ||
          "bg-[#f7f5ef] border-[#dfdacd] text-[#1c1b18] hover:bg-[#ede9de]"
        }`}
      >
        <span className={`inline-flex items-center gap-1.5 min-w-0 truncate ${mono ? "font-mono" : ""}`}>
          {icon}
          <span className="truncate">{selected?.label || value}</span>
          {selected?.badge && (
            <span className="text-[10px] font-bold px-1.5 py-0.2 rounded-full bg-[#e4dfd3] text-[#4e483d] shrink-0">
              {selected.badge}
            </span>
          )}
        </span>
        <ChevronDown className="w-3.5 h-3.5 opacity-65 shrink-0" />
      </button>

      {open && (
        <div
          className={`absolute top-full mt-1.5 z-40 w-72 rounded-xl border border-[#d4cdbd] bg-[#fcfbfa] shadow-xl overflow-hidden ${
            align === "right" ? "right-0" : "left-0"
          }`}
        >
          <div className="p-2 border-b border-[#ece7db] bg-[#f7f5ef]">
            <div className="relative flex items-center">
              <Search className="w-3.5 h-3.5 text-[#8c8270] absolute left-2.5 pointer-events-none" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setOpen(false);
                  } else if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setHighlighted((h) => Math.min(filtered.length - 1, h + 1));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setHighlighted((h) => Math.max(0, h - 1));
                  } else if (e.key === "Enter" && filtered[highlighted]) {
                    e.preventDefault();
                    pick(filtered[highlighted]);
                  }
                }}
                placeholder={placeholder}
                className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded-lg bg-white border border-[#dfdacd] text-[#1c1b18] placeholder-[#9a927f] focus:outline-none focus:border-[#8c8270]"
              />
            </div>
          </div>

          <div className="max-h-64 overflow-y-auto p-1">
            {filtered.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-[#8c8270]">{emptyLabel}</div>
            ) : (
              filtered.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isHighlighted = idx === highlighted;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onMouseEnter={() => setHighlighted(idx)}
                    onClick={() => pick(opt)}
                    className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-xs transition-colors ${
                      isHighlighted ? "bg-[#ede9de] text-[#1c1b18]" : "text-[#3d382e]"
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Check
                        className={`w-3.5 h-3.5 shrink-0 ${
                          isSelected ? "opacity-100 text-emerald-700" : "opacity-0"
                        }`}
                      />
                      <span className="min-w-0">
                        <span className={`block truncate font-semibold ${mono ? "font-mono text-[11.5px]" : ""}`}>
                          {opt.label}
                        </span>
                        {opt.sublabel && (
                          <span className="block truncate text-[10px] text-[#8c8270]">
                            {opt.sublabel}
                          </span>
                        )}
                      </span>
                    </span>
                    {opt.badge && (
                      <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-[#f0ece3] text-[#5c5446] shrink-0">
                        {opt.badge}
                      </span>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
