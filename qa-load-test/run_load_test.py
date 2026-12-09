#!/usr/bin/env python3
"""
Telekocsi terheléses/teljesítmény teszt — élő foglalási akciók, valós HTTP
hívásokon (Supabase Auth + REST/RPC) keresztül, a már SQL-lel előtöltött
1000 QA_ hirdetésre és 250 QA_ utas-fiókra.

Minden foglalási akció a VALÓDI book_ride() RPC-t hívja a sofőr/utas
jogosultságát valódi, bejelentkezett JWT-vel imitálva — nem adatbázis-szintű
trükk. Az akciók között (alapértelmezetten) 5-10 másodperc szünet van.

Kimenetek:
  - qa_load_test.log.jsonl  — soronként egy JSON rekord minden akcióról
  - qa_load_test_status.json — gyakran frissülő, rövid állapot-összegző
"""
import json
import os
import random
import sys
import time
import urllib.request
import urllib.error

SUPABASE_URL = "https://yctezzkwrzncgsvzhbjk.supabase.co"
ANON_KEY = (
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9."
    "eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InljdGV6emt3cnpuY2dzdnpoYmprIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk1NTc0NjQsImV4cCI6MjEwNTEzMzQ2NH0."
    "KeYp_4KzSG0zt1pAbTTWOrABM3UtnEsSmkOD9AEDQbA"
)
PASSWORD = "QaLoadTest!2026"
TOKEN_REFRESH_MARGIN_S = 300  # refresh if access token issued more than (3600-margin) s ago

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
JOBS_FILE = os.path.join(BASE_DIR, "qa_booking_jobs.json")
LOG_FILE = os.path.join(BASE_DIR, "qa_load_test.log.jsonl")
STATUS_FILE = os.path.join(BASE_DIR, "qa_load_test_status.json")
SIGNIN_LOG = os.path.join(BASE_DIR, "qa_signin.log.jsonl")


def http_json(method, path, body=None, headers=None, timeout=20):
    url = SUPABASE_URL + path
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    req.add_header("apikey", ANON_KEY)
    for k, v in (headers or {}).items():
        req.add_header(k, v)
    t0 = time.time()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            elapsed_ms = int((time.time() - t0) * 1000)
            raw = resp.read().decode("utf-8")
            return resp.status, (json.loads(raw) if raw else None), elapsed_ms
    except urllib.error.HTTPError as e:
        elapsed_ms = int((time.time() - t0) * 1000)
        raw = e.read().decode("utf-8", errors="replace")
        try:
            parsed = json.loads(raw)
        except Exception:
            parsed = raw
        return e.code, parsed, elapsed_ms
    except Exception as e:
        elapsed_ms = int((time.time() - t0) * 1000)
        return 0, {"error": str(e)}, elapsed_ms


def sign_in(email):
    status, body, elapsed_ms = http_json(
        "POST",
        "/auth/v1/token?grant_type=password",
        {"email": email, "password": PASSWORD},
    )
    return status, body, elapsed_ms


def refresh(refresh_token):
    status, body, elapsed_ms = http_json(
        "POST",
        "/auth/v1/token?grant_type=refresh_token",
        {"refresh_token": refresh_token},
    )
    return status, body, elapsed_ms


def book_ride(access_token, listing_id, seats=1):
    status, body, elapsed_ms = http_json(
        "POST",
        "/rest/v1/rpc/book_ride",
        {"p_listing_id": listing_id, "p_seats": seats},
        headers={"Authorization": f"Bearer {access_token}"},
    )
    return status, body, elapsed_ms


def write_status(**kwargs):
    kwargs["updated_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    tmp = STATUS_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(kwargs, f, ensure_ascii=False, indent=2)
    os.replace(tmp, STATUS_FILE)


def main():
    sleep_min = float(sys.argv[1]) if len(sys.argv) > 1 else 5.0
    sleep_max = float(sys.argv[2]) if len(sys.argv) > 2 else 10.0
    limit = int(sys.argv[3]) if len(sys.argv) > 3 else None  # optional cap, for dry runs

    with open(JOBS_FILE, encoding="utf-8") as f:
        jobs = json.load(f)
    random.shuffle(jobs)
    if limit:
        jobs = jobs[:limit]

    usernames = sorted({j["username"] for j in jobs})
    print(f"[{time.strftime('%H:%M:%S')}] {len(jobs)} foglalási akció, {len(usernames)} utas-fiók bejelentkeztetése...")
    write_status(
        phase="signin",
        total_jobs=len(jobs),
        total_passengers=len(usernames),
        signed_in=0,
        done=0,
        ok=0,
        failed=0,
    )

    sessions = {}  # username -> {access_token, refresh_token, issued_at, email}
    signed_in = 0
    with open(SIGNIN_LOG, "a", encoding="utf-8") as slog:
        for uname in usernames:
            email = f"jfkovesi+{uname}@qa.invalid"
            status, body, elapsed_ms = sign_in(email)
            ok = status == 200 and isinstance(body, dict) and "access_token" in body
            slog.write(json.dumps({
                "ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "username": uname, "status": status, "ok": ok, "elapsed_ms": elapsed_ms,
                "error": None if ok else body,
            }, ensure_ascii=False) + "\n")
            slog.flush()
            if ok:
                sessions[uname] = {
                    "access_token": body["access_token"],
                    "refresh_token": body["refresh_token"],
                    "issued_at": time.time(),
                    "email": email,
                }
                signed_in += 1
            else:
                print(f"  SIGNIN FAIL {uname}: {status} {body}")
            if signed_in % 25 == 0:
                write_status(phase="signin", total_jobs=len(jobs), total_passengers=len(usernames),
                             signed_in=signed_in, done=0, ok=0, failed=0)
            time.sleep(0.3)

    print(f"[{time.strftime('%H:%M:%S')}] Bejelentkezve: {signed_in}/{len(usernames)}. Indul a paced foglalási fázis "
          f"({sleep_min}-{sleep_max}s / akció, becsült időtartam "
          f"{len(jobs) * (sleep_min + sleep_max) / 2 / 3600:.1f} óra).")

    done = 0
    ok_count = 0
    failed_count = 0
    skipped_count = 0
    start_t = time.time()

    with open(LOG_FILE, "a", encoding="utf-8") as log:
        for job in jobs:
            uname = job["username"]
            sess = sessions.get(uname)
            done += 1
            if sess is None:
                skipped_count += 1
                log.write(json.dumps({
                    "ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                    "idx": done, "username": uname, "listing_id": job["listing_id"],
                    "status": None, "ok": False, "skipped": True, "reason": "no_session",
                }, ensure_ascii=False) + "\n")
                log.flush()
                continue

            # refresh token if stale
            if time.time() - sess["issued_at"] > (3600 - TOKEN_REFRESH_MARGIN_S):
                rstatus, rbody, _ = refresh(sess["refresh_token"])
                if rstatus == 200 and isinstance(rbody, dict) and "access_token" in rbody:
                    sess["access_token"] = rbody["access_token"]
                    sess["refresh_token"] = rbody["refresh_token"]
                    sess["issued_at"] = time.time()
                else:
                    # fall back to a fresh password sign-in
                    rstatus2, rbody2, _ = sign_in(sess["email"])
                    if rstatus2 == 200 and isinstance(rbody2, dict) and "access_token" in rbody2:
                        sess["access_token"] = rbody2["access_token"]
                        sess["refresh_token"] = rbody2["refresh_token"]
                        sess["issued_at"] = time.time()

            status, body, elapsed_ms = book_ride(sess["access_token"], job["listing_id"], 1)
            ok = status == 201 or status == 200
            if ok:
                ok_count += 1
            else:
                failed_count += 1
            log.write(json.dumps({
                "ts": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                "idx": done, "username": uname, "listing_id": job["listing_id"],
                "status": status, "ok": ok, "elapsed_ms": elapsed_ms,
                "result": body if ok else body,
            }, ensure_ascii=False) + "\n")
            log.flush()

            if done % 10 == 0 or done == len(jobs):
                elapsed = time.time() - start_t
                rate = done / elapsed if elapsed > 0 else 0
                remaining = (len(jobs) - done) / rate if rate > 0 else None
                write_status(
                    phase="booking",
                    total_jobs=len(jobs),
                    total_passengers=len(usernames),
                    signed_in=signed_in,
                    done=done,
                    ok=ok_count,
                    failed=failed_count,
                    skipped=skipped_count,
                    elapsed_minutes=round(elapsed / 60, 1),
                    est_remaining_minutes=round(remaining / 60, 1) if remaining else None,
                )
                print(f"[{time.strftime('%H:%M:%S')}] {done}/{len(jobs)} kész "
                      f"(ok={ok_count}, failed={failed_count}, skipped={skipped_count})")

            if done < len(jobs):
                time.sleep(random.uniform(sleep_min, sleep_max))

    write_status(
        phase="done",
        total_jobs=len(jobs),
        total_passengers=len(usernames),
        signed_in=signed_in,
        done=done,
        ok=ok_count,
        failed=failed_count,
        skipped=skipped_count,
        elapsed_minutes=round((time.time() - start_t) / 60, 1),
    )
    print(f"[{time.strftime('%H:%M:%S')}] KÉSZ. ok={ok_count} failed={failed_count} skipped={skipped_count}")


if __name__ == "__main__":
    main()
