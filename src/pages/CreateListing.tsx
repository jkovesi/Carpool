import { useEffect, useRef, useState } from "react";
import { Page } from "../types";
import { Place, Vehicle, createListing, listMyVehicles } from "../lib/api";
import PlaceCombobox from "../components/PlaceCombobox";

interface CreateListingProps {
  navigate: (page: Page) => void;
  goBack: () => void;
  backLabel?: string;
}

export default function CreateListing({ navigate, goBack, backLabel }: CreateListingProps) {
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [form, setForm] = useState({
    vehicle: "",
    date: "",
    time: "",
    price: "",
    seats: "",
  });
  const [error, setError] = useState("");
  // KAN-58 (4.29): induló és célállomás csak a helységtárból választható.
  const [fromPlace, setFromPlace] = useState<Place | null>(null);
  const [toPlace, setToPlace] = useState<Place | null>(null);
  const [placeErrors, setPlaceErrors] = useState<{ from?: string; to?: string }>({});
  const [submitting, setSubmitting] = useState(false);
  // BUG-04 (spec 4.2): jármű választásakor a helyek száma a jármű
  // férőhelyével töltődik elő; amíg a felhasználó nem írja át, járműváltáskor
  // az új jármű férőhelyét vesszük át.
  const seatsAutoFilled = useRef(false);

  useEffect(() => {
    listMyVehicles().then(setVehicles);
  }, []);

  const selectedVehicle = vehicles.find((v) => v.id === form.vehicle);
  const maxSeats = selectedVehicle?.seats ?? 8;

  const today = new Date();
  const minDate = today.toISOString().slice(0, 10);
  const maxDateObj = new Date(today);
  maxDateObj.setDate(maxDateObj.getDate() + 365);
  const maxDate = maxDateObj.toISOString().slice(0, 10);

  const set = (k: string, v: string) => {
    setForm((f) => {
      const next = { ...f, [k]: v };
      // Ha a jármű váltás miatt a korábban beírt szabad helyek száma már
      // meghaladná az új jármű férőhelyét, korrigáljuk (KAN-14).
      if (k === "vehicle") {
        const newVehicle = vehicles.find((veh) => veh.id === v);
        const newMax = newVehicle?.seats ?? 8;
        if (newVehicle && (!next.seats || seatsAutoFilled.current)) {
          next.seats = String(newMax);
          seatsAutoFilled.current = true;
        } else if (next.seats && parseInt(next.seats, 10) > newMax) {
          next.seats = String(newMax);
        }
      }
      if (k === "seats") seatsAutoFilled.current = false;
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    const pe: { from?: string; to?: string } = {};
    if (!fromPlace) pe.from = "Válaszd ki az induló települést a javaslatok közül.";
    if (!toPlace) pe.to = "Válaszd ki a cél települést a javaslatok közül.";
    if (fromPlace && toPlace && fromPlace.id === toPlace.id) {
      pe.to = "Az induló és a célállomás nem lehet ugyanaz a település.";
    }
    setPlaceErrors(pe);
    if (pe.from || pe.to || !fromPlace || !toPlace) return;
    setSubmitting(true);
    try {
      await createListing({
        vehicleId: form.vehicle,
        fromPlaceId: fromPlace.id,
        toPlaceId: toPlace.id,
        date: form.date,
        time: form.time,
        price: parseInt(form.price, 10),
        seats: parseInt(form.seats, 10),
      });
      navigate("my-listings");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Hiba történt a hirdetés létrehozása során.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F7F7F7] py-10 px-4">
      <div className="max-w-2xl mx-auto">
        <button
          onClick={goBack}
          className="flex items-center gap-2 text-sm text-[#717171] hover:text-[#222222] mb-6 transition-colors"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><polyline points="15,18 9,12 15,6"/></svg>
          {backLabel ?? "Vissza"}
        </button>

        <div className="bg-white rounded-2xl border border-[#DDDDDD] overflow-hidden">
          <div className="px-6 py-5 border-b border-[#DDDDDD]">
            <h1 className="text-2xl font-extrabold text-[#222222]">Új hirdetés feladása</h1>
            <p className="text-sm text-[#717171] mt-1">Oszd meg az utad másokkal és spórolj az üzemanyagon</p>
          </div>

          <form onSubmit={handleSubmit} className="px-6 py-6 space-y-5">
            {/* Vehicle */}
            <div>
              <label className="block text-sm font-semibold text-[#222222] mb-1.5">Jármű kiválasztása</label>
              {vehicles.length === 0 ? (
                <div className="text-sm text-[#717171] border border-dashed border-[#DDDDDD] rounded-xl px-4 py-3">
                  Még nincs rögzített járműved.
                </div>
              ) : (
                <select
                  value={form.vehicle}
                  onChange={(e) => set("vehicle", e.target.value)}
                  required
                  className="w-full border border-[#DDDDDD] rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-[#222222] transition-colors bg-white text-[#222222]"
                >
                  <option value="">Válassz járművet…</option>
                  {vehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.type}{v.color ? ` · ${v.color}` : ""} · {v.plate} · {v.seats} férőhely
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                onClick={() => navigate("vehicles")}
                className="text-xs text-[#FF385C] font-semibold mt-1.5 hover:underline"
              >
                + Új jármű hozzáadása
              </button>
            </div>

            {/* From / To */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-semibold text-[#222222] mb-1.5">Induló állomás</label>
                <PlaceCombobox
                  value={fromPlace}
                  onChange={(p) => { setFromPlace(p); setPlaceErrors((e) => ({ ...e, from: undefined })); }}
                  placeholder="Kezdd el gépelni, pl. Budapest vagy 2230"
                  ariaLabel="Induló állomás"
                  testId="listing-from"
                  invalid={!!placeErrors.from}
                  inputClassName="w-full border border-[#DDDDDD] rounded-xl px-4 py-3 pr-9 text-sm focus:outline-none focus:border-[#222222] transition-colors"
                />
                {placeErrors.from && <p className="text-xs text-red-600 mt-1" data-testid="listing-from-error">{placeErrors.from}</p>}
              </div>
              <div>
                <label className="block text-sm font-semibold text-[#222222] mb-1.5">Célállomás</label>
                <PlaceCombobox
                  value={toPlace}
                  onChange={(p) => { setToPlace(p); setPlaceErrors((e) => ({ ...e, to: undefined })); }}
                  placeholder="Kezdd el gépelni, pl. Debrecen vagy Bécs"
                  ariaLabel="Célállomás"
                  testId="listing-to"
                  invalid={!!placeErrors.to}
                  inputClassName="w-full border border-[#DDDDDD] rounded-xl px-4 py-3 pr-9 text-sm focus:outline-none focus:border-[#222222] transition-colors"
                />
                {placeErrors.to && <p className="text-xs text-red-600 mt-1" data-testid="listing-to-error">{placeErrors.to}</p>}
              </div>
            </div>

            {/* Date / Time */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-semibold text-[#222222] mb-1.5">Dátum</label>
                <input
                  type="date"
                  value={form.date}
                  onChange={(e) => set("date", e.target.value)}
                  min={minDate}
                  max={maxDate}
                  required
                  className="w-full border border-[#DDDDDD] rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-[#222222] transition-colors"
                />
              </div>
              <div>
                <label className="block text-sm font-semibold text-[#222222] mb-1.5">Indulási idő</label>
                <input
                  type="time"
                  value={form.time}
                  onChange={(e) => set("time", e.target.value)}
                  required
                  className="w-full border border-[#DDDDDD] rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-[#222222] transition-colors"
                />
              </div>
            </div>

            {/* Price / Seats */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-semibold text-[#222222] mb-1.5">Ár (Ft / fő)</label>
                <div className="relative">
                  <input
                    type="number"
                    value={form.price}
                    onChange={(e) => set("price", e.target.value)}
                    placeholder="2800"
                    min="100"
                    required
                    className="no-spinner w-full border border-[#DDDDDD] rounded-xl px-4 py-3 pr-12 text-sm focus:outline-none focus:border-[#222222] transition-colors"
                  />
                  <span className="absolute right-4 top-1/2 -translate-y-1/2 text-[#717171] text-sm font-medium">Ft</span>
                </div>
              </div>
              <div>
                <label className="block text-sm font-semibold text-[#222222] mb-1.5">Maximális szabad helyek</label>
                <input
                  type="number"
                  value={form.seats}
                  onChange={(e) => set("seats", e.target.value)}
                  placeholder="4"
                  min="1"
                  max={maxSeats}
                  required
                  className="w-full border border-[#DDDDDD] rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-[#222222] transition-colors"
                />
                <p className="text-xs text-[#717171] mt-1">
                  {selectedVehicle ? `Max. ${maxSeats} (${selectedVehicle.type} férőhelye)` : "Max. a jármű férőhelyéig (sofőr nélkül)"}
                </p>
              </div>
            </div>

            {error && (
              <div className="flex items-center gap-2 bg-red-50 border border-red-200 rounded-xl px-4 py-3">
                <span className="text-sm text-red-700 font-medium">{error}</span>
              </div>
            )}

            <div className="pt-2 flex gap-3">
              <button
                type="button"
                onClick={goBack}
                className="flex-1 border border-[#DDDDDD] text-[#222222] font-semibold py-3.5 rounded-xl hover:bg-[#F7F7F7] transition-colors text-sm"
              >
                Mégsem
              </button>
              <button
                type="submit"
                disabled={submitting || vehicles.length === 0}
                className="flex-1 bg-[#FF385C] hover:bg-[#E31C5F] disabled:opacity-60 text-white font-bold py-3.5 rounded-xl transition-colors text-sm"
              >
                {submitting ? "Feladás…" : "Hirdetés feladása"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
