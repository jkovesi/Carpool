// Ideiglenes QA-eszköz: párhuzamos foglalási terhelésteszt (PERF-CONC).
// Csak a Vaultban tárolt 'qa_load_secret' értékét tartalmazó "x-qa-secret"
// fejléccel hívható (az adatbázisból pg_net-tel indítjuk); a teszt után letiltandó.
//
// Akciók (POST JSON, "x-qa-secret" fejléc):
//   {action:"create_users", from:1, to:250}   — szintetikus QA-felhasználók (jelszó nélkül)
//   {action:"run", run_id:"c10", concurrency:10} — qa.load_jobs párhuzamos végrehajtása
//   {action:"cleanup"}                          — minden QA-load adat és felhasználó törlése
import { createClient } from "npm:@supabase/supabase-js@2";
import postgres from "npm:postgres@3.4.4";

const admin = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

const pad = (n: number) => String(n).padStart(4, "0");
const email = (n: number) => `qa.load.${pad(n)}@telekocsi-qa.invalid`;

async function pool<T>(items: T[], size: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
}

async function createUsers(from: number, to: number) {
  const nums = Array.from({ length: to - from + 1 }, (_, k) => from + k);
  let ok = 0;
  const errors: string[] = [];
  await pool(nums, 10, async (n) => {
    const { error } = await admin.auth.admin.createUser({
      email: email(n),
      email_confirm: true,
      user_metadata: {
        username: `qa_load_${pad(n)}`,
        full_name: `QA Load ${pad(n)}`,
        phone: `+36 30 900 ${pad(n)}`,
      },
    });
    if (error && !/already/i.test(error.message)) errors.push(`${n}: ${error.message}`);
    else ok++;
  });
  return { ok, errors: errors.slice(0, 10), errorCount: errors.length };
}

async function run(runId: string, concurrency: number) {
  const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: concurrency + 1, prepare: false, idle_timeout: 5 });
  try {
    const jobs = await sql<{ seq: number; passenger_id: string; listing_id: string; seats: number }[]>`
      select seq, passenger_id, listing_id, seats from qa.load_jobs where run_id = 'base' order by seq`;
    // Kapcsolatok előmelegítése, hogy a mérés ne a kapcsolódást mérje.
    await Promise.all(Array.from({ length: concurrency }, () => sql`select 1`));
    const results: Record<string, unknown>[] = [];
    let inFlight = 0, maxInFlight = 0;
    const t0 = performance.now();
    await pool(jobs, concurrency, async (j) => {
      inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
      const s = performance.now();
      let ok = true, err: string | null = null, bookingId: string | null = null;
      try {
        await sql.begin(async (tx) => {
          await tx.unsafe("set local role authenticated");
          await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: j.passenger_id, role: "authenticated" })}, true)`;
          const r = await tx`select public.book_ride(${j.listing_id}::uuid, ${j.seats}) as id`;
          bookingId = r[0].id;
        });
      } catch (e) {
        ok = false;
        err = (e as Error).message.slice(0, 200);
      }
      const e2 = performance.now();
      inFlight--;
      results.push({ run_id: runId, seq: j.seq, concurrency, started_ms: Math.round(s - t0), dur_ms: +(e2 - s).toFixed(2), ok, err, booking_id: bookingId });
    });
    const wallMs = performance.now() - t0;
    await sql`insert into qa.load_results ${sql(results, "run_id", "seq", "concurrency", "started_ms", "dur_ms", "ok", "err", "booking_id")}`;
    return { runId, concurrency, jobs: jobs.length, wallMs: Math.round(wallMs), maxInFlight, ok: results.filter((r) => r.ok).length };
  } finally {
    await sql.end({ timeout: 5 });
  }
}

async function cleanup() {
  const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: 2, prepare: false });
  let deletedUsers = 0;
  try {
    const ids = await sql<{ id: string }[]>`select id from auth.users where email like 'qa.load.%@telekocsi-qa.invalid'`;
    await sql.begin(async (tx) => {
      await tx`delete from public.bookings where passenger_id = any(${ids.map((r) => r.id)}::uuid[])
               or listing_id in (select id from public.listings where driver_id = any(${ids.map((r) => r.id)}::uuid[]))`;
      await tx`delete from public.listings where driver_id = any(${ids.map((r) => r.id)}::uuid[])`;
      await tx`delete from public.vehicles where owner_id = any(${ids.map((r) => r.id)}::uuid[])`;
    });
    await pool(ids, 10, async ({ id }) => {
      const { error } = await admin.auth.admin.deleteUser(id);
      if (!error) deletedUsers++;
    });
    return { users: ids.length, deletedUsers };
  } finally {
    await sql.end({ timeout: 5 });
  }
}

async function expectedSecret(): Promise<string | null> {
  const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: 1, prepare: false });
  try {
    const r = await sql<{ s: string }[]>`select decrypted_secret as s from vault.decrypted_secrets where name = 'qa_load_secret'`;
    return r[0]?.s ?? null;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

Deno.serve(async (req) => {
  const secret = await expectedSecret();
  if (!secret || req.headers.get("x-qa-secret") !== secret) {
    return new Response(JSON.stringify({ error: "forbidden" }), { status: 403 });
  }
  try {
    const body = await req.json();
    let out: unknown;
    if (body.action === "create_users") out = await createUsers(body.from, body.to);
    else if (body.action === "run") out = await run(body.run_id, body.concurrency);
    else if (body.action === "cleanup") out = await cleanup();
    else return new Response(JSON.stringify({ error: "unknown action" }), { status: 400 });
    return new Response(JSON.stringify(out), { headers: { "Content-Type": "application/json" } });
  } catch (e) {
    return new Response(JSON.stringify({ error: (e as Error).message }), { status: 500 });
  }
});
