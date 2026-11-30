import { useEffect, useId, useRef, useState } from "react";
import { Place, pickPostalCode, placeLabel, searchPlaces } from "../lib/api";

// KAN-58 (spec 4.29): település-választó. Gépelés közben (2 karaktertől)
// legfeljebb 10 javaslatot kér a szervertől (search_places RPC); csak a
// listából kiválasztott település számít értéknek. Egérrel, érintéssel és
// billentyűzettel (↑ ↓ Enter Esc) is kezelhető.

interface PlaceComboboxProps {
  value: Place | null;
  onChange: (place: Place | null) => void;
  placeholder?: string;
  ariaLabel?: string;
  testId?: string;
  inputClassName?: string;
  invalid?: boolean;
  // Kívülről jelezhető, ha a mezőben van begépelt, de ki nem választott szöveg.
  onPendingTextChange?: (hasPendingText: boolean) => void;
}

export default function PlaceCombobox({
  value,
  onChange,
  placeholder,
  ariaLabel,
  testId,
  inputClassName,
  invalid,
  onPendingTextChange,
}: PlaceComboboxProps) {
  const listId = useId();
  const [text, setText] = useState(value ? placeLabel(value) : "");
  const [options, setOptions] = useState<Place[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(false);
  const [lastQuery, setLastQuery] = useState("");
  const wrapRef = useRef<HTMLDivElement>(null);
  const requestSeq = useRef(0);

  // Ha kívülről változik az érték (pl. törlés), a mező szövege kövesse.
  useEffect(() => {
    setText(value ? placeLabel(value) : "");
  }, [value]);

  useEffect(() => {
    onPendingTextChange?.(!value && text.trim().length > 0);
  }, [value, text, onPendingTextChange]);

  // Javaslatok lekérése kis késleltetéssel (debounce), csak a legutóbbi kérés
  // eredménye jelenik meg.
  useEffect(() => {
    const q = text.trim();
    if (value || q.length < 2) {
      setOptions([]);
      setLoading(false);
      return;
    }
    const seq = ++requestSeq.current;
    setLoading(true);
    const t = window.setTimeout(() => {
      searchPlaces(q)
        .then((res) => {
          if (seq !== requestSeq.current) return;
          setOptions(res);
          setActive(0);
          setLastQuery(q);
        })
        .catch(() => {
          if (seq === requestSeq.current) setOptions([]);
        })
        .finally(() => {
          if (seq === requestSeq.current) setLoading(false);
        });
    }, 200);
    return () => window.clearTimeout(t);
  }, [text, value]);

  // Kívülre kattintás / koppintás bezárja a listát.
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, []);

  const choose = (p: Place) => {
    onChange(p);
    setText(placeLabel(p, lastQuery));
    setOpen(false);
    setOptions([]);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(a + 1, Math.max(options.length - 1, 0)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      if (open && options[active]) {
        e.preventDefault();
        choose(options[active]);
      }
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  };

  const showList = open && !value && text.trim().length >= 2;

  return (
    <div ref={wrapRef} className="relative">
      <input
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showList}
        aria-controls={listId}
        aria-activedescendant={showList && options[active] ? `${listId}-${active}` : undefined}
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        data-testid={testId}
        autoComplete="off"
        value={text}
        placeholder={placeholder}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
          if (value) onChange(null);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={handleKeyDown}
        className={`${inputClassName ?? ""} ${invalid ? "!border-red-400" : ""}`}
      />
      {value && (
        <button
          type="button"
          aria-label="Település törlése"
          data-testid={testId ? `${testId}-clear` : undefined}
          onClick={() => {
            onChange(null);
            setText("");
            setOpen(false);
          }}
          className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-full text-[#717171] hover:bg-[#F0F0F0] text-sm leading-none"
        >
          ×
        </button>
      )}
      {showList && (
        <div className="absolute z-30 left-0 right-0 mt-1 bg-white border border-[#DDDDDD] rounded-xl shadow-lg overflow-hidden">
          <ul id={listId} role="listbox" data-testid={testId ? `${testId}-options` : undefined} className="max-h-72 overflow-y-auto">
            {options.map((p, i) => (
              <li
                key={p.id}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                onPointerDown={(e) => {
                  e.preventDefault();
                  choose(p);
                }}
                onMouseEnter={() => setActive(i)}
                className={`px-3 py-2 text-sm cursor-pointer ${i === active ? "bg-[#FFF0F2]" : ""}`}
              >
                <span className="font-semibold text-[#222222]">{p.name}</span>
                <span className="text-[#717171]"> {placeSubLabel(p, lastQuery)}</span>
              </li>
            ))}
            {!loading && options.length === 0 && (
              <li className="px-3 py-2 text-sm text-[#717171]" role="presentation">
                Nincs találat. Válassz a listában szereplő települést (pl. a legközelebbi nagyobbat).
              </li>
            )}
            {loading && options.length === 0 && (
              <li className="px-3 py-2 text-sm text-[#717171]" role="presentation">Keresés…</li>
            )}
          </ul>
          <div className="px-3 py-1.5 text-[10px] text-[#9A9A9A] border-t border-[#F0F0F0]">
            Településadatok: GeoNames (CC BY 4.0), magyar irányítószámok
          </div>
        </div>
      )}
    </div>
  );
}

// A javaslatsor második része: irányítószám (magyar) vagy helyi név + ország.
function placeSubLabel(p: Place, query: string): string {
  if (p.country_code === "HU") {
    const code = pickPostalCode(p, query);
    return code ? `· ${code}` : "";
  }
  return `${p.local_name ? `(${p.local_name}) ` : ""}· ${p.country_name}`;
}

