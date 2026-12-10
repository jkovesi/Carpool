// Ideiglenes QA-eszköz (PERF-CONC + SEC-20261210). A teszt után letiltandó.
// Csak a Vaultban tárolt 'qa_load_secret' értékét tartalmazó "x-qa-secret"
// fejléccel hívható (az adatbázisból pg_net-tel: qa.call()).
//
// Akciók (POST JSON):
//   {action:"setup_sec"}                         — qa.sec.{a,b,c,d} felhasználók (jelszóval, a jelszó a titokból származik, sehol nem tárolt)
//   {action:"http", reqs:[{as, method, path, body?, headers?}]}
//        as: "anon" | "a" | "b" | "c" | "d" | "x1".."x9"  — a kérés az adott QA-felhasználó tokenjével megy a saját projekt API-jára
//   {action:"signup", n:3}                       — n regisztráció qa.reg.NNNN@telekocsi-qa.invalid címekre (véletlen jelszó)
//   {action:"cleanup_sec"}                       — minden qa.sec./qa.reg. felhasználó és adata törlése
//   {action:"create_users", from, to} / {action:"run", run_id, concurrency} / {action:"cleanup"} — PERF-CONC (változatlan)
import { createClient } from "npm:@supabase/supabase-js@2";
import postgres from "npm:postgres@3.4.4";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const admin = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const pad = (n: number) => String(n).padStart(4, "0");
const email = (n: number) => `qa.load.${pad(n)}@telekocsi-qa.invalid`;
const secEmail = (k: string) => `qa.sec.${k}@telekocsi-qa.invalid`;

async function pool<T>(items: T[], size: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
}

let SECRET = "";
async function pw(k: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("qa-sec:" + k)));
  return "Qa!" + btoa(String.fromCharCode(...sig)).slice(0, 24);
}

const SEC_KEYS = ["a", "b", "c", "d", "x1", "x2", "x3", "x4", "x5", "x6", "x7", "x8", "x9"];

async function setupSec() {
  const out: Record<string, string> = {};
  for (const k of SEC_KEYS) {
    const { data, error } = await admin.auth.admin.createUser({
      email: secEmail(k),
      password: await pw(k),
      email_confirm: true,
      user_metadata: { username: `qa_sec_${k}`, full_name: `QA Sec ${k.toUpperCase()}`, phone: `+36 30 777 00${String(SEC_KEYS.indexOf(k)).padStart(2, "0")}` },
    });
    out[k] = error ? (/already/i.test(error.message) ? "exists" : error.message) : data.user!.id;
  }
  return out;
}

const tokens: Record<string, string> = {};
async function token(k: string): Promise<string | null> {
  if (k === "anon") return null;
  if (tokens[k]) return tokens[k];
  const c = createClient(URL_, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await c.auth.signInWithPassword({ email: secEmail(k), password: await pw(k) });
  if (error || !data.session) throw new Error(`login ${k}: ${error?.message}`);
  tokens[k] = data.session.access_token;
  return tokens[k];
}

type Req = { as: string; method?: string; path: string; body?: unknown; headers?: Record<string, string> };
async function http(reqs: Req[]) {
  const res: unknown[] = [];
  for (const r of reqs) {
    const t = await token(r.as);
    const h: Record<string, string> = { apikey: ANON, "Content-Type": "application/json", ...(r.headers ?? {}) };
    if (t) h.Authorization = `Bearer ${t}`;
    const s = performance.now();
    const resp = await fetch(URL_ + r.path, { method: r.method ?? "GET", headers: h, body: r.body === undefined ? undefined : JSON.stringify(r.body) });
    const text = await resp.text();
    res.push({ as: r.as, m: r.method ?? "GET", p: r.path.slice(0, 120), st: resp.status, ms: Math.round(performance.now() - s), cr: resp.headers.get("content-range"), b: text.slice(0, 700) });
  }
  return res;
}

async function signup(n: number) {
  const out: unknown[] = [];
  for (let i = 1; i <= n; i++) {
    const s = performance.now();
    const resp = await fetch(`${URL_}/auth/v1/signup`, {
      method: "POST",
      headers: { apikey: ANON, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: `qa.reg.${pad(i)}@telekocsi-qa.invalid`,
        password: "Qa!" + crypto.randomUUID(),
        data: { username: `qa_reg_${pad(i)}`, full_name: `QA Reg ${i}`, phone: `+36 30 555 ${pad(i)}` },
      }),
    });
    out.push({ i, st: resp.status, ms: Math.round(performance.now() - s), b: (await resp.text()).slice(0, 300) });
  }
  return out;
}

async function cleanupSec() {
  const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: 2, prepare: false });
  let deletedUsers = 0;
  try {
    const ids = await sql<{ id: string }[]>`select id from auth.users where email like 'qa.sec.%@telekocsi-qa.invalid' or email like 'qa.reg.%@telekocsi-qa.invalid'`;
    const arr = ids.map((r) => r.id);
    await sql.begin(async (tx) => {
      await tx`delete from public.bookings where passenger_id = any(${arr}::uuid[]) or listing_id in (select id from public.listings where driver_id = any(${arr}::uuid[]))`;
      await tx`delete from public.listings where driver_id = any(${arr}::uuid[])`;
      await tx`delete from public.vehicles where owner_id = any(${arr}::uuid[])`;
      await tx`delete from public.destination_photo_cache where destination like 'qa%sec%' or destination like 'qa-sec-%'`;
    });
    await pool(ids, 5, async ({ id }) => {
      const { error } = await admin.auth.admin.deleteUser(id);
      if (!error) deletedUsers++;
    });
    return { users: ids.length, deletedUsers };
  } finally {
    await sql.end({ timeout: 5 });
  }
}

async function createUsers(from: number, to: number) {
  const nums = Array.from({ length: to - from + 1 }, (_, k) => from + k);
  let ok = 0;
  const errors: string[] = [];
  await pool(nums, 10, async (n) => {
    const { error } = await admin.auth.admin.createUser({
      email: email(n), email_confirm: true,
      user_metadata: { username: `qa_load_${pad(n)}`, full_name: `QA Load ${pad(n)}`, phone: `+36 30 900 ${pad(n)}` },
    });
    if (error && !/already/i.test(error.message)) errors.push(`${n}: ${error.message}`);
    else ok++;
  });
  return { ok, errors: errors.slice(0, 10), errorCount: errors.length };
}

async function run(runId: string, concurrency: number, jobsRun = "base") {
  const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: concurrency + 1, prepare: false, idle_timeout: 5 });
  try {
    const jobs = await sql<{ seq: number; passenger_id: string; listing_id: string; seats: number }[]>`
      select seq, passenger_id, listing_id, seats from qa.load_jobs where run_id = ${jobsRun} order by seq`;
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
      } catch (e) { ok = false; err = (e as Error).message.slice(0, 200); }
      const e2 = performance.now();
      inFlight--;
      results.push({ run_id: runId, seq: j.seq, concurrency, started_ms: Math.round(s - t0), dur_ms: +(e2 - s).toFixed(2), ok, err, booking_id: bookingId });
    });
    const wallMs = performance.now() - t0;
    await sql`insert into qa.load_results ${sql(results, "run_id", "seq", "concurrency", "started_ms", "dur_ms", "ok", "err", "booking_id")}`;
    return { runId, concurrency, jobs: jobs.length, wallMs: Math.round(wallMs), maxInFlight, ok: results.filter((r) => r.ok).length };
  } finally { await sql.end({ timeout: 5 }); }
}

async function cleanup() {
  const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: 2, prepare: false });
  let deletedUsers = 0;
  try {
    const ids = await sql<{ id: string }[]>`select id from auth.users where email like 'qa.load.%@telekocsi-qa.invalid'`;
    const arr = ids.map((r) => r.id);
    await sql.begin(async (tx) => {
      await tx`delete from public.bookings where passenger_id = any(${arr}::uuid[]) or listing_id in (select id from public.listings where driver_id = any(${arr}::uuid[]))`;
      await tx`delete from public.listings where driver_id = any(${arr}::uuid[])`;
      await tx`delete from public.vehicles where owner_id = any(${arr}::uuid[])`;
    });
    await pool(ids, 10, async ({ id }) => { const { error } = await admin.auth.admin.deleteUser(id); if (!error) deletedUsers++; });
    return { users: ids.length, deletedUsers };
  } finally { await sql.end({ timeout: 5 }); }
}

async function expectedSecret(): Promise<string | null> {
  const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, { max: 1, prepare: false });
  try {
    const r = await sql<{ s: string }[]>`select decrypted_secret as s from vault.decrypted_secrets where name = 'qa_load_secret'`;
    return r[0]?.s ?? null;
  } finally { await sql.end({ timeout: 5 }); }
}

Deno.serve(async (req) => {
  const secret = await expectedSecret();
  if (!secret || req.headers.get("x-qa-secret") !== secret) {
    return new Response(JSON.stringify({ error: "forbidden" }), { status: 403 });
  }
  SECRET = secret;
  try {
    const body = await req.json();
    let out: unknown;
    if (body.action === "setup_sec") out = await setupSec();
    else if (body.action === "http") out = await http(body.reqs);
    else if (body.action === "signup") out = await signup(Math.min(body.n ?? 1, 5));
    else if (body.action === "cleanup_sec") out = await cleanupSec();
    else if (body.action === "create_users") out = await createUsers(body.from, body.to);
    else if (body.action === "run") out = await run(body.run_id, body.concurrency, body.jobs_run ?? "base");
    else if (body.action === "cleanup") out = await cleanup();
    else return new Response(JSON.stringify({ error: "unknown action" }), { status: 400 });
    return new Response(JSON.stringify(out), { headers: { "Content-Type": "application/json" } });
  } catch (e) {
    return new Response(JSON.stringify({ error: (e as Error).message }), { status: 500 });
  }
});
