import { supabase } from "./supabase";

// ============================================================
// Típusok — a Supabase séma (profiles / vehicles / ride_details /
// my_bookings / my_listings) leképezései.
// ============================================================

export interface Profile {
  id: string;
  username: string;
  full_name: string;
  phone: string;
}

export interface Vehicle {
  id: string;
  type: string;
  plate: string;
  seats: number;
  color: string | null;
  // Csak a my_vehicles nézetben elérhető: van-e a járműhöz tartozó AKTÍV
  // hirdetés — ha igen, a jármű se nem szerkeszthető, se nem törölhető.
  has_active_listing?: boolean;
}

export interface RideDetails {
  id: string;
  driver_id: string;
  driver_username: string;
  driver_full_name: string | null;
  from_city: string;
  to_city: string;
  ride_date: string;
  ride_time: string;
  price_huf: number;
  seats_total: number;
  car_type: string;
  car_color: string | null;
  car_plate: string | null;
  status: "active" | "cancelled";
  seats_booked: number;
  seats_available: number;
  created_at: string;
  // Az indulás pontos időpontja (ride_date + ride_time), a szerveren
  // Europe/Budapest időzóna szerint (nyári/téli időszámítást is helyesen
  // kezelve) UTC időbélyeggé alakítva — erre kell szűrni/hasonlítani, nem a
  // ride_date-re önmagában.
  departs_at: string;
  // Csak a my_listings nézetben elérhető (saját hirdetés esetén) — a jármű
  // tényleges férőhely-kapacitásának lekéréséhez (KAN-14).
  vehicle_id?: string;
  // Csak a my_listings nézetben elérhető: active / cancelled / expired
  // (a hirdetés indulási ideje a múltban van).
  display_status?: "active" | "cancelled" | "expired";
  // Csak törölt hirdetéseknél töltődik ki: a törlés pillanatában aktív
  // foglalásokban lefoglalt helyek összesített száma — mivel törléskor az
  // érintett foglalások "listing_cancelled" állapotba kerülnek, és emiatt a
  // seats_booked (csak aktív foglalásokból számított) mező ezután 0-t
  // mutatna. A funkció bevezetése előtt törölt hirdetéseknél null (KAN-37).
  cancelled_seats_snapshot?: number | null;
  // KAN-58 (v13): a helységtárból kiválasztott települések azonosítói; a v13
  // előtti, nem illeszthető hirdetéseknél null.
  from_place_id?: number | null;
  to_place_id?: number | null;
  // A célállomáshoz (to_city) tartozó, AI-kereséssel talált és cache-elt
  // fotó — célállomásonként közös, nem hirdetésenkénti adat (KAN-39, spec
  // 2.5/4.26). Amíg nincs "ready" állapotú, kész találat, a kliens a
  // statikus src/assets/ride-placeholder.jpg-t jeleníti meg helyette.
  destination_photo_url?: string | null;
  destination_photo_status?: "pending" | "ready" | "failed" | null;
}

export interface Passenger {
  booking_id: string;
  listing_id: string;
  seats_booked: number;
  booking_status: "active" | "cancelled" | "listing_cancelled";
  // "removed" = a sofőr törölte a teljes hirdetést ("Törölt"), szemben a
  // "cancelled"-del, amikor maga az utas mondta le a foglalását ("Lemondva").
  display_status: "active" | "cancelled" | "expired" | "removed";
  created_at: string;
  from_city: string;
  to_city: string;
  ride_date: string;
  ride_time: string;
  passenger_id: string;
  passenger_username: string;
  passenger_full_name: string | null;
  passenger_phone: string | null;
  passenger_email: string | null;
  is_new: boolean;
}

export interface MyBooking {
  booking_id: string;
  seats_booked: number;
  booking_status: "active" | "cancelled" | "listing_cancelled";
  // "removed" = a sofőr törölte a teljes hirdetést ("Törölt"), szemben a
  // "cancelled"-del, amikor maga az utas mondta le a foglalását ("Lemondva").
  display_status: "active" | "cancelled" | "expired" | "removed";
  listing_id: string;
  from_city: string;
  to_city: string;
  ride_date: string;
  ride_time: string;
  price_huf: number;
  car_type: string;
  car_color: string | null;
  car_plate: string | null;
  driver_id: string;
  driver_username: string;
  driver_full_name: string | null;
  driver_phone: string | null;
  driver_email: string | null;
  seats_total: number;
  seats_available: number;
  created_at: string;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

function friendlyError(error: { message: string } | null): never | void {
  if (!error) return;
  throw new Error(error.message);
}

// ============================================================
// Auth (KAN-2)
// ============================================================

// ------------------------------------------------------------
// Regisztrációs mezők normalizálása és ellenőrzése (BUG-13, BUG-14).
// Ugyanezeket a szabályokat a szerver (handle_new_user / profiles trigger)
// is kikényszeríti — a kliensoldali ellenőrzés csak a gyors visszajelzést
// szolgálja.
// ------------------------------------------------------------

export const USERNAME_PATTERN = /^[A-Za-z0-9._-]{3,30}$/;
const AUTH_ERROR = "Hibás felhasználónév/e-mail vagy jelszó.";

export function normalizeSpaces(value: string): string {
  return value.trim().replace(/\s+/g, " ");
}

export function normalizePhone(value: string): string {
  return normalizeSpaces(value);
}

// Magyar és nemzetközi formátum: opcionális +, utána számjegyek, szóköz,
// kötőjel, zárójel; összesen 9–15 számjegy.
export function validatePhone(value: string): string | null {
  const v = normalizePhone(value);
  if (!/^\+?[0-9 ()-]+$/.test(v)) return "A telefonszám csak számjegyeket, szóközt, kötőjelet, zárójelet és kezdő +-t tartalmazhat.";
  const digits = v.replace(/\D/g, "").length;
  if (digits < 9 || digits > 15) return "A telefonszám 9–15 számjegyből álljon (pl. +36 30 123 4567).";
  return null;
}

export function validateFullName(value: string): string | null {
  const v = normalizeSpaces(value);
  if (v.length < 2) return "Add meg a teljes nevedet (legalább 2 karakter).";
  if (v.length > 100) return "A név legfeljebb 100 karakter lehet.";
  return null;
}

export function validateUsername(value: string): string | null {
  const v = value.trim();
  if (!USERNAME_PATTERN.test(v)) {
    return "A felhasználónév 3–30 karakter lehet, és csak betűt (ékezet nélkül), számot, pontot, kötőjelet vagy aláhúzást tartalmazhat.";
  }
  return null;
}

export function validateEmail(value: string): string | null {
  const v = value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) return "Adj meg érvényes e-mail címet (pl. peter@email.hu).";
  return null;
}

export async function isUsernameAvailable(username: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("is_username_available", { p_username: username.trim() });
  if (error) throw new Error("Nem sikerült ellenőrizni a felhasználónevet. Próbáld újra.");
  return data === true;
}

export async function signUp(params: {
  email: string;
  password: string;
  username: string;
  fullName: string;
  phone: string;
}) {
  const email = params.email.trim().toLowerCase();
  const username = params.username.trim();
  const fullName = normalizeSpaces(params.fullName);
  const phone = normalizePhone(params.phone);
  const { data, error } = await supabase.auth.signUp({
    email,
    password: params.password,
    options: {
      data: { username, full_name: fullName, phone },
      // A megerősítő e-mail mindig a tényleges böngésző-címre irányítson
      // vissza (helyi fejlesztés, Vercel preview vagy éles URL), ne a
      // Supabase Auth statikus "Site URL" beállítására.
      emailRedirectTo: window.location.origin,
    },
  });
  if (error) throw new Error(error.message);
  // BUG-16 / SQ-12 (v12): ha a cím már regisztrált, a Supabase álcázott
  // választ ad (üres identities). Szándékosan NEM különböztetjük meg — a
  // felület mindkét esetben ugyanazt a semleges üzenetet mutatja, hogy ne
  // lehessen kideríteni, mely címek regisztráltak.
  return data;
}

// Bejelentkezés felhasználónévvel VAGY e-mail címmel (BUG-01, BUG-15).
// Felhasználónévnél a feloldás a szerveren, a "login" Edge Functionben
// történik: az e-mail cím soha nem kerül vissza a klienshez, és minden
// sikertelen kísérlet ugyanazt az üzenetet adja.
export async function signInWithIdentifier(identifier: string, password: string) {
  const id = identifier.trim();
  if (!id || !password) throw new Error(AUTH_ERROR);

  if (id.includes("@")) {
    const { data, error } = await supabase.auth.signInWithPassword({ email: id.toLowerCase(), password });
    if (error) throw new Error(loginErrorMessage(error.message));
    return data;
  }

  const { data, error } = await supabase.functions.invoke("login", {
    body: { identifier: id, password },
  });
  if (error || !data?.access_token || !data?.refresh_token) {
    let message = AUTH_ERROR;
    try {
      const ctx = (error as { context?: Response } | null)?.context;
      const body = ctx ? await ctx.json() : null;
      if (body?.error) message = body.error;
    } catch {
      // marad az általános üzenet
    }
    throw new Error(message);
  }
  const { data: sessionData, error: sessionError } = await supabase.auth.setSession({
    access_token: data.access_token,
    refresh_token: data.refresh_token,
  });
  if (sessionError) throw new Error(AUTH_ERROR);
  return sessionData;
}

function loginErrorMessage(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("email not confirmed")) {
    return "Az e-mail címed még nincs megerősítve. Kattints a regisztrációkor kapott levélben lévő linkre.";
  }
  if (m.includes("rate limit") || m.includes("too many")) {
    return "Túl sok próbálkozás. Várj néhány percet, majd próbáld újra.";
  }
  return AUTH_ERROR;
}

export async function signOut() {
  const { error } = await supabase.auth.signOut();
  friendlyError(error);
}

export async function resendConfirmationEmail(email: string) {
  const { error } = await supabase.auth.resend({
    type: "signup",
    email,
    options: { emailRedirectTo: window.location.origin },
  });
  friendlyError(error);
}

export async function getMyProfile(): Promise<Profile | null> {
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) return null;
  const { data, error } = await supabase
    .from("profiles")
    .select("id, username, full_name, phone")
    .eq("id", userData.user.id)
    .single();
  if (error) throw new Error(error.message);
  return data;
}

export async function updateMyProfile(patch: { full_name?: string; username?: string; phone?: string }) {
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) throw new Error("Nincs bejelentkezve.");
  const clean = {
    ...(patch.full_name !== undefined ? { full_name: normalizeSpaces(patch.full_name) } : {}),
    ...(patch.username !== undefined ? { username: patch.username.trim() } : {}),
    ...(patch.phone !== undefined ? { phone: normalizePhone(patch.phone) } : {}),
  };
  const { error } = await supabase.from("profiles").update(clean).eq("id", userData.user.id);
  if (error) {
    // BUG-13: kis/nagybetűtől független egyediség (profiles_username_lower_key).
    if (error.message.includes("profiles_username")) throw new Error("Ez a felhasználónév már foglalt.");
    throw new Error(error.message);
  }
}

export async function changePassword(currentPassword: string, newPassword: string) {
  const { data: userData } = await supabase.auth.getUser();
  const email = userData.user?.email;
  if (!email) throw new Error("Nincs bejelentkezve.");

  // A jelenlegi jelszó ellenőrzése újra-bejelentkezéssel.
  const { error: verifyError } = await supabase.auth.signInWithPassword({ email, password: currentPassword });
  if (verifyError) throw new Error("A jelenlegi jelszó nem megfelelő.");

  const { error } = await supabase.auth.updateUser({ password: newPassword });
  friendlyError(error);
}

// ============================================================
// Járművek (KAN-3)
// ============================================================

export async function listMyVehicles(): Promise<Vehicle[]> {
  const { data, error } = await supabase
    .from("my_vehicles")
    .select("id, type, plate, seats, color, has_active_listing")
    .order("created_at", { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function addVehicle(v: { type: string; plate: string; seats: number; color?: string }) {
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) throw new Error("Nincs bejelentkezve.");
  const { error } = await supabase.from("vehicles").insert({
    owner_id: userData.user.id,
    type: v.type.trim(),
    plate: v.plate.trim(),
    seats: v.seats,
    color: v.color?.trim() || null,
  });
  friendlyError(error);
}

// Jármű törlése — aktív hirdetés esetén a szerveroldali RPC elutasítja
// (item 5, 2. kör).
export async function removeVehicle(id: string) {
  const { error } = await supabase.rpc("remove_vehicle", { p_vehicle_id: id });
  friendlyError(error);
}

export async function updateVehicle(v: { id: string; type: string; plate: string; seats: number; color?: string }) {
  const { error } = await supabase.rpc("update_vehicle", {
    p_vehicle_id: v.id,
    p_type: v.type.trim(),
    p_plate: v.plate.trim(),
    p_seats: v.seats,
    p_color: v.color?.trim() || null,
  });
  friendlyError(error);
}

export async function getVehicleById(id: string): Promise<Vehicle | null> {
  const { data, error } = await supabase.from("vehicles").select("id, type, plate, seats, color").eq("id", id).single();
  if (error) return null;
  return data;
}

// ============================================================
// Helységtár / település-választó (KAN-58, spec 2.6, 4.29)
// ============================================================

export interface Place {
  id: number;
  name: string;
  local_name: string | null;
  country_code: string;
  country_name: string;
  postal_codes: string[];
  population: number;
}

export async function searchPlaces(query: string): Promise<Place[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const { data, error } = await supabase.rpc("search_places", { p_q: q, p_limit: 10 });
  if (error) throw new Error(error.message);
  return (data ?? []) as Place[];
}

// Magyar településnél: a lekérdezéshez illeszkedő vagy az egyetlen irányítószám.
export function pickPostalCode(p: Place, query = ""): string | null {
  const q = query.trim();
  if (/^\d+$/.test(q)) {
    const hit = p.postal_codes.find((c) => c.startsWith(q));
    if (hit) return hit;
  }
  return p.postal_codes.length === 1 ? p.postal_codes[0] : null;
}

// Megjelenítés (4.29): „Gyömrő, 2230”, illetve „Bécs (Wien), Ausztria”.
export function placeLabel(p: Place, query = ""): string {
  if (p.country_code === "HU") {
    const code = pickPostalCode(p, query);
    return code ? `${p.name}, ${code}` : p.name;
  }
  return `${p.name}${p.local_name ? ` (${p.local_name})` : ""}, ${p.country_name}`;
}

// PostgREST or()-szűrőben az értéket idézőjelek közé tesszük, hogy a vessző,
// zárójel stb. ne törje meg a kifejezést.
function quoteFilterValue(v: string): string {
  return `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

// ============================================================
// Hirdetések keresése / részletek (KAN-4, KAN-5)
// ============================================================

export async function listAvailableRides(filters: {
  // KAN-58: a kiválasztott település; a v13 előtti, helységtárhoz nem
  // illeszthető hirdetések a település nevével való szöveges egyezéssel is
  // megjelennek (4.8).
  fromPlace?: Place | null;
  toPlace?: Place | null;
  // BUG-05: időszak-szűrő (mindkét határ benne van a tartományban).
  dateFrom?: string;
  dateTo?: string;
  minSeats?: number;
  // KAN-60: lapozás (0-tól számozott oldal). A Supabase/PostgREST egy
  // kérésre legfeljebb 1000 sort ad vissza, ezért a teljes listát soha nem
  // kérjük le egyben; a találatszám a szerver pontos számlálásából jön.
  page?: number;
  pageSize?: number;
}): Promise<{ rides: RideDetails[]; total: number }> {
  const pageSize = filters.pageSize ?? RIDES_PAGE_SIZE;
  const page = filters.page ?? 0;
  let query = supabase
    .from("ride_details")
    .select("*", { count: "exact" })
    .eq("status", "active")
    // A departs_at a szerveren, Europe/Budapest időzóna szerint (DST-t is
    // helyesen kezelve) számolt UTC időbélyeg — ezért közvetlenül
    // hasonlítható a kliens "most" időpontjával, dátum-only hiba nélkül,
    // és nem számít, milyen időzónában fut a böngésző.
    .gte("departs_at", new Date().toISOString())
    // KAN-60: a betelt hirdetés a szerveren szűrődik ki (spec 4.8), hogy a
    // lapozás és a találatszám pontos legyen.
    .gt("seats_available", 0);

  // BUG-06: a vezető/záró szóközöket levágjuk, és a LIKE-helyettesítő
  // karaktereket (%, _) szó szerint kezeljük.
  const placeFilter = (col: "from" | "to", p: Place) =>
    `${col}_place_id.eq.${p.id},and(${col}_place_id.is.null,${col}_city.ilike.${quoteFilterValue(`*${escapeLike(p.name)}*`)})`;
  if (filters.fromPlace) query = query.or(placeFilter("from", filters.fromPlace));
  if (filters.toPlace) query = query.or(placeFilter("to", filters.toPlace));
  if (filters.dateFrom) query = query.gte("ride_date", filters.dateFrom);
  if (filters.dateTo) query = query.lte("ride_date", filters.dateTo);
  if (filters.minSeats) query = query.gte("seats_available", filters.minSeats);

  // Stabil sorrend a lapozáshoz: indulási időpont, azon belül azonosító.
  query = query
    .order("departs_at", { ascending: true })
    .order("id", { ascending: true })
    .range(page * pageSize, page * pageSize + pageSize - 1);

  const { data, error, count } = await query;
  // PGRST103: a kért oldal már a lista végén túl van (pl. közben lejártak
  // hirdetések) — ez nem hiba, egyszerűen nincs több találat.
  if (error && (error as { code?: string }).code === "PGRST103") return { rides: [], total: page * pageSize };
  if (error) throw new Error(error.message);
  return { rides: (data ?? []) as RideDetails[], total: count ?? 0 };
}

export const RIDES_PAGE_SIZE = 24;

export async function getRideDetails(id: string): Promise<RideDetails | null> {
  const { data, error } = await supabase.from("ride_details").select("*").eq("id", id).single();
  if (error) return null;
  return data;
}

export async function createListing(params: {
  vehicleId: string;
  // KAN-58: csak a helységtárból kiválasztott település (4.29).
  fromPlaceId: number;
  toPlaceId: number;
  date: string;
  time: string;
  price: number;
  seats: number;
}) {
  const { error } = await supabase.rpc("create_listing", {
    p_vehicle_id: params.vehicleId,
    p_from_place_id: params.fromPlaceId,
    p_to_place_id: params.toPlaceId,
    p_ride_date: params.date,
    p_ride_time: params.time,
    p_price_huf: params.price,
    p_seats_total: params.seats,
  });
  friendlyError(error);
}

export async function updateListing(params: {
  listingId: string;
  price: number;
  seats: number;
  date: string;
  time: string;
}) {
  const { error } = await supabase.rpc("update_listing", {
    p_listing_id: params.listingId,
    p_price_huf: params.price,
    p_seats_total: params.seats,
    p_ride_date: params.date,
    p_ride_time: params.time,
  });
  friendlyError(error);
}

export async function cancelListing(listingId: string) {
  const { error } = await supabase.rpc("cancel_listing", { p_listing_id: listingId });
  friendlyError(error);
}

export async function listMyListings(): Promise<RideDetails[]> {
  const { data, error } = await supabase.from("my_listings").select("*").order("ride_date", { ascending: false });
  if (error) throw new Error(error.message);
  return data ?? [];
}

// ============================================================
// Foglalások (KAN-6, KAN-7, KAN-8)
// ============================================================

export async function bookRide(listingId: string, seats: number): Promise<string> {
  const { data, error } = await supabase.rpc("book_ride", { p_listing_id: listingId, p_seats: seats });
  if (error) throw new Error(error.message);
  return data as string;
}

export async function cancelBooking(bookingId: string) {
  const { error } = await supabase.rpc("cancel_booking", { p_booking_id: bookingId });
  friendlyError(error);
}

// Utas módosítja a saját foglalásának helyszámát (a hirdetés aktuális
// szabad kapacitásáig). 0-ra vagy az alá csökkenteni nem lehet ezzel —
// ahhoz a cancelBooking() használandó.
export async function updateBooking(bookingId: string, seats: number) {
  const { error } = await supabase.rpc("update_booking", { p_booking_id: bookingId, p_seats: seats });
  friendlyError(error);
}

// BUG-12: a részletoldalon foglalás után a sofőr telefonszáma és e-mail címe
// (a my_bookings nézet csak aktív foglalásnál adja vissza — BUG-08).
export async function getMyActiveBookingForListing(listingId: string): Promise<MyBooking | null> {
  const { data, error } = await supabase
    .from("my_bookings")
    .select("*")
    .eq("listing_id", listingId)
    .eq("booking_status", "active")
    .maybeSingle();
  if (error) return null;
  return data;
}

export async function listMyBookings(): Promise<MyBooking[]> {
  const { data, error } = await supabase.from("my_bookings").select("*").order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return data ?? [];
}

// ============================================================
// Utasaim (KAN-13)
// ============================================================

export async function listMyPassengers(listingId?: string): Promise<Passenger[]> {
  // Legfrissebb foglalás legfelül (kategóriánként a frontend csoportosít).
  let query = supabase.from("my_passengers").select("*").order("created_at", { ascending: false });
  if (listingId) query = query.eq("listing_id", listingId);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data ?? [];
}

export async function markPassengersViewed() {
  const { error } = await supabase.rpc("mark_passengers_viewed");
  friendlyError(error);
}

export async function countNewPassengers(): Promise<number> {
  const { data, error } = await supabase.rpc("count_new_passengers");
  if (error) throw new Error(error.message);
  return (data as number) ?? 0;
}

// Célállomás-fotó önjavítás (KAN-39, spec 4.26): a RidePhoto komponens ezt
// hívja, ha egy már cache-elt kép linkje törötten töltődik be. Szándékosan
// "fire-and-forget" — a hívó nem vár rá és nem blokkol miatta, a tényleges
// újrakeresés a háttérben, a felület megjelenítését nem lassítva fut le (a
// kliens időközben a statikus ride-placeholder.jpg-t mutatja).
export function requestDestinationPhotoReheal(destination: string) {
  supabase.rpc("request_destination_photo_reheal", { p_destination: destination }).then(({ error }) => {
    if (error) console.error("Célállomás-fotó önjavítás sikertelen:", error.message);
  });
}
