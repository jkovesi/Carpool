#!/usr/bin/env python3
"""Telekocsi – elosztott JMeter futás eredményeinek összefésülése.

Minden <hely>.jtl fájlt beolvas a megadott mappából (rekurzívan, így a letöltött
GitHub-artifact almappák is jók), és helyszínenkénti + összesített statisztikát ír:
  - a képernyőre,
  - <mappa>/osszesites.md   (Markdown táblázatok),
  - <mappa>/merged.jtl      (egyetlen JTL, a címkék elé írt helynévvel;
                             HTML-riport: jmeter -g merged.jtl -o report_dist)

Használat:  python merge_results.py [results\\dist]
Csak a Python standard könyvtárát használja.
"""
import csv
import math
import sys
from collections import defaultdict
from pathlib import Path


def pct(sorted_vals, p):
    if not sorted_vals:
        return 0
    k = max(0, math.ceil(p / 100 * len(sorted_vals)) - 1)
    return sorted_vals[k]


def stats(rows):
    el = sorted(int(r["elapsed"]) for r in rows)
    n = len(el)
    if n == 0:
        return None
    err = sum(1 for r in rows if r["success"].lower() != "true")
    t0 = min(int(r["timeStamp"]) for r in rows)
    t1 = max(int(r["timeStamp"]) + int(r["elapsed"]) for r in rows)
    span = max((t1 - t0) / 1000, 0.001)
    return {
        "n": n,
        "err": 100 * err / n,
        "avg": sum(el) / n,
        "p50": pct(el, 50),
        "p90": pct(el, 90),
        "p95": pct(el, 95),
        "p99": pct(el, 99),
        "max": el[-1],
        "tps": n / span,
        "start": t0,
        "end": t1,
    }


HEAD = "| {k} | Kérés | Hiba | Átlag | p50 | p90 | p95 | p99 | Max | Kérés/s |\n|---|---|---|---|---|---|---|---|---|---|"


def line(name, s):
    return (f"| {name} | {s['n']} | {s['err']:.2f}% | {s['avg']:.0f} ms | {s['p50']} ms | "
            f"{s['p90']} ms | {s['p95']} ms | {s['p99']} ms | {s['max']} ms | {s['tps']:.1f} |")


def main():
    try:
        sys.stdout.reconfigure(errors="replace")
    except Exception:
        pass
    folder = Path(sys.argv[1] if len(sys.argv) > 1 else "results/dist")
    files = sorted(p for p in folder.rglob("*.jtl") if p.name != "merged.jtl")
    if not files:
        print(f"Nincs .jtl fájl itt: {folder}")
        return 1

    by_loc = defaultdict(list)
    fieldnames = None
    for f in files:
        with f.open(encoding="utf-8", newline="") as fh:
            rd = csv.DictReader(fh)
            fieldnames = fieldnames or rd.fieldnames
            for r in rd:
                r["_loc"] = f.stem
                by_loc[f.stem].append(r)

    all_rows = [r for rows in by_loc.values() for r in rows]
    out = []

    out.append("## Helyszínenként\n")
    out.append(HEAD.format(k="Hely"))
    for loc in sorted(by_loc):
        out.append(line(loc, stats(by_loc[loc])))
    tot = stats(all_rows)
    out.append(line("**Összesen**", tot))

    starts = [stats(rows)["start"] for rows in by_loc.values()]
    out.append(f"\nAz indulások szórása: {(max(starts) - min(starts)) / 1000:.1f} s "
               f"(első és utolsó helyszín első kérése között).\n")

    out.append("## Műveletenként, összesítve\n")
    out.append(HEAD.format(k="Művelet"))
    by_label = defaultdict(list)
    for r in all_rows:
        by_label[r["label"]].append(r)
    for label in sorted(by_label):
        out.append(line(label, stats(by_label[label])))

    out.append("\n## p95 helyszínenként és műveletenként (ms)\n")
    locs = sorted(by_loc)
    out.append("| Művelet | " + " | ".join(locs) + " |")
    out.append("|---|" + "---|" * len(locs))
    for label in sorted(by_label):
        cells = []
        for loc in locs:
            s = stats([r for r in by_loc[loc] if r["label"] == label])
            cells.append(str(s["p95"]) if s else "–")
        out.append(f"| {label} | " + " | ".join(cells) + " |")

    errs = [r for r in all_rows if r["success"].lower() != "true"]
    if errs:
        out.append("\n## Hibák (első 20)\n")
        out.append("| Hely | Művelet | Kód | Üzenet |\n|---|---|---|---|")
        for r in errs[:20]:
            out.append(f"| {r['_loc']} | {r['label']} | {r['responseCode']} | "
                       f"{(r.get('failureMessage') or r.get('responseMessage') or '')[:80]} |")

    text = "\n".join(out)
    print(text)
    (folder / "osszesites.md").write_text("# Elosztott terheléses teszt – összesítés\n\n" + text + "\n",
                                          encoding="utf-8")

    with (folder / "merged.jtl").open("w", encoding="utf-8", newline="") as fh:
        wr = csv.DictWriter(fh, fieldnames=fieldnames, extrasaction="ignore")
        wr.writeheader()
        for r in sorted(all_rows, key=lambda r: int(r["timeStamp"])):
            r = dict(r)
            r["label"] = f"[{r['_loc']}] {r['label']}"
            wr.writerow(r)

    print(f"\nMentve: {folder / 'osszesites.md'} és {folder / 'merged.jtl'}")
    print(f"HTML-riport: jmeter -g {folder / 'merged.jtl'} -o {folder / 'report'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
