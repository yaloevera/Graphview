#!/usr/bin/env python3
"""Robot du Volume Delta par taille d'ordre (historique).

Télécharge les fichiers publics et gratuits de tous les trades d'une journée (UTC) :
  - Binance perp  : data.binance.vision  futures/um/daily/aggTrades/BTCUSDT
  - Binance spot  : data.binance.vision  spot/daily/aggTrades/BTCUSDT
  - OKX perp      : static.okx.com       traderecords/trades/daily (BTC-USDT-SWAP, 1 contrat = 0,01 BTC)
  - Bybit perp    : public.bybit.com     trading/BTCUSDT
puis applique EXACTEMENT la règle de l'appli en direct :
  un ordre agressif = exécutions consécutives d'une même source, même milliseconde, même sens ;
  classé par montant en $ dans les tranches (qui se chevauchent) 100 k–10 M, 10 M et +, 10 k–1 M ;
  achat agressif = +montant, vente agressive = -montant, cumulé par minute.

Écrit data/szd/AAAA-MM-JJ.json et met à jour data/szd/index.json.

Usage :
  python tools/szd_build.py                 # rattrape les 10 derniers jours manquants ou incomplets
  python tools/szd_build.py --days 90       # remplit les 90 derniers jours
  python tools/szd_build.py --date 2026-12-05 --force
  python tools/szd_build.py --local DIR     # test : lit les fichiers dans DIR au lieu de les télécharger
"""
import argparse, datetime as dt, gzip, hashlib, io, json, os, subprocess, sys, time, urllib.request, zipfile

import numpy as np
import pandas as pd

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "data", "szd")
# mêmes tranches que SZB dans index.html (ordre identique)
BUCKETS = [(1e5, 1e7), (1e7, float("inf")), (1e4, 1e6)]
SOURCES = ["binance-perp", "binance-spot", "okx", "bybit"]
UA = {"User-Agent": "graphview-szd-robot"}


def url_for(src, d):
    s, c = d.strftime("%Y-%m-%d"), d.strftime("%Y%m%d")
    return {
        "binance-perp": f"https://data.binance.vision/data/futures/um/daily/aggTrades/BTCUSDT/BTCUSDT-aggTrades-{s}.zip",
        "binance-spot": f"https://data.binance.vision/data/spot/daily/aggTrades/BTCUSDT/BTCUSDT-aggTrades-{s}.zip",
        "okx": f"https://static.okx.com/cdn/okex/traderecords/trades/daily/{c}/BTC-USDT-SWAP-trades-{s}.zip",
        "bybit": f"https://public.bybit.com/trading/BTCUSDT/BTCUSDT{s}.csv.gz",
    }[src]


def fetch(url, tries=3):
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None  # pas encore publié
            err = e
        except Exception as e:  # réseau
            err = e
        time.sleep(5 * (i + 1))
    raise RuntimeError(f"{url}: {err}")


def open_csv(raw, name):
    if name.endswith(".gz"):
        return io.BytesIO(gzip.decompress(raw))
    z = zipfile.ZipFile(io.BytesIO(raw))
    return z.open([n for n in z.namelist() if n.endswith(".csv")][0])


def read_trades(src, raw, name):
    """-> DataFrame [t (ms UTC, int64), buy (bool), usd (float)] dans l'ordre des trades."""
    f = open_csv(raw, name)
    if src.startswith("binance"):
        has_header = f.read(1).isalpha()  # perp : ligne d'en-tête ; spot : aucune
        f = open_csv(raw, name)
        df = pd.read_csv(f, header=0 if has_header else None, usecols=[1, 2, 5, 6],
                         names=None if has_header else list(range(8)), engine="c")
        df.columns = ["p", "q", "t", "m"]
        t = df["t"].astype("int64").to_numpy()
        t = np.where(t > 10**14, t // 1000, t)  # Binance spot : microsecondes depuis 2025
        m = df["m"]
        maker = m.to_numpy() if m.dtype == bool else m.astype(str).str.lower().eq("true").to_numpy()
        return pd.DataFrame({"t": t, "buy": ~maker, "usd": df["p"].to_numpy(float) * df["q"].to_numpy(float)})
    if src == "okx":
        df = pd.read_csv(f, usecols=["side", "price", "size", "created_time"], engine="c")
        return pd.DataFrame({"t": df["created_time"].astype("int64").to_numpy(),
                             "buy": df["side"].str.lower().eq("buy").to_numpy(),
                             "usd": df["price"].to_numpy(float) * df["size"].to_numpy(float) * 0.01})
    if src == "bybit":
        df = pd.read_csv(f, usecols=["timestamp", "side", "size", "price"], engine="c")
        t = np.round(df["timestamp"].to_numpy(float) * 1000).astype("int64")  # secondes décimales -> ms
        return pd.DataFrame({"t": t, "buy": df["side"].str.lower().eq("buy").to_numpy(),
                             "usd": df["price"].to_numpy(float) * df["size"].to_numpy(float)})
    raise ValueError(src)


def per_minute(tr, day_ms):
    """Regroupe en ordres puis cumule par minute -> array (1440, 3) en $."""
    out = np.zeros((1440, 3))
    if tr.empty:
        return out
    # ordre chronologique stable (garde l'ordre des trades à l'intérieur d'une milliseconde)
    tr = tr.iloc[np.argsort(tr["t"].to_numpy(), kind="stable")]
    t, buy, usd = tr["t"].to_numpy(), tr["buy"].to_numpy(), tr["usd"].to_numpy()
    new = np.ones(len(t), bool)
    new[1:] = (t[1:] != t[:-1]) | (buy[1:] != buy[:-1])
    gid = np.cumsum(new) - 1
    o_usd = np.bincount(gid, weights=usd)
    o_t, o_buy = t[new], buy[new]
    mi = (o_t - day_ms) // 60000
    ok = (mi >= 0) & (mi < 1440)
    signed = np.where(o_buy, o_usd, -o_usd)
    for i, (lo, hi) in enumerate(BUCKETS):
        sel = ok & (o_usd >= lo) & (o_usd < hi)
        out[:, i] += np.bincount(mi[sel].astype(int), weights=signed[sel], minlength=1440)
    return out


def load_index():
    p = os.path.join(OUT, "index.json")
    if os.path.exists(p):
        with open(p) as f:
            return json.load(f)
    return {"v": 1, "buckets": ["100k-10M", "10M+", "10k-1M"], "days": {}}


def save_index(ix):
    ix["days"] = dict(sorted(ix["days"].items()))
    ix["updated"] = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    with open(os.path.join(OUT, "index.json"), "w") as f:
        json.dump(ix, f, separators=(",", ":"))


def build_day(d, local=None):
    day_ms = int(dt.datetime(d.year, d.month, d.day, tzinfo=dt.timezone.utc).timestamp() * 1000)
    tot, got, missing = np.zeros((1440, 3)), [], []
    for src in SOURCES:
        url = url_for(src, d)
        name = url.rsplit("/", 1)[1]
        t0 = time.time()
        try:
            if local:
                p = os.path.join(local, src, name)
                raw = open(p, "rb").read() if os.path.exists(p) else None
            else:
                raw = fetch(url)
            if raw is None:
                missing.append(src); print(f"  {src}: pas encore publié"); continue
            tr = read_trades(src, raw, name)
            tot += per_minute(tr, day_ms)
            got.append(src)
            print(f"  {src}: {len(tr):,} trades, {len(raw)/1e6:.0f} Mo, {time.time()-t0:.0f} s")
        except Exception as e:  # une source en panne ne bloque pas les autres
            missing.append(src); print(f"  {src}: ÉCHEC {e}", file=sys.stderr)
    return tot, got, missing


def write_day(d, tot, got):
    s = d.strftime("%Y-%m-%d")
    rows = [[i] + [int(round(v)) for v in tot[i]] for i in range(1440) if np.any(np.abs(tot[i]) >= 0.5)]
    doc = {"d": s, "src": got, "r": rows}
    body = json.dumps(doc, separators=(",", ":"))
    with open(os.path.join(OUT, s + ".json"), "w") as f:
        f.write(body)
    return hashlib.sha1(body.encode()).hexdigest()[:8]


def git_commit(msg):
    subprocess.run(["git", "add", "data/szd"], cwd=ROOT, check=True)
    if subprocess.run(["git", "diff", "--cached", "--quiet"], cwd=ROOT).returncode == 0:
        return
    subprocess.run(["git", "commit", "-q", "-m", msg], cwd=ROOT, check=True)
    for i in range(4):
        if subprocess.run(["git", "pull", "-q", "--rebase"], cwd=ROOT).returncode == 0 and \
           subprocess.run(["git", "push", "-q"], cwd=ROOT).returncode == 0:
            return
        time.sleep(5 * (i + 1))
    raise RuntimeError("git push impossible")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--days", type=int, default=10, help="nombre de jours à couvrir avant hier inclus")
    ap.add_argument("--date", help="une seule journée AAAA-MM-JJ")
    ap.add_argument("--force", action="store_true", help="refaire même les jours complets")
    ap.add_argument("--local", help="dossier de fichiers déjà téléchargés (test)")
    ap.add_argument("--commit-every", type=int, default=0, help="commit + push tous les N jours (robot)")
    a = ap.parse_args()
    os.makedirs(OUT, exist_ok=True)
    ix = load_index()
    today = dt.datetime.now(dt.timezone.utc).date()
    if a.date:
        days = [dt.date.fromisoformat(a.date)]
    else:  # du plus récent au plus ancien : le plus utile d'abord
        days = [today - dt.timedelta(days=k) for k in range(1, a.days + 1)]
    done = 0
    for d in days:
        s = d.strftime("%Y-%m-%d")
        have = ix["days"].get(s)
        if have and not a.force and len(have["src"]) == len(SOURCES):
            continue
        print(s)
        tot, got, missing = build_day(d, a.local)
        if not got:
            continue
        if have and not a.force and len(got) <= len(have["src"]):
            continue  # rien de mieux qu'avant
        ix["days"][s] = {"src": got, "rev": write_day(d, tot, got)}
        save_index(ix)
        done += 1
        if a.commit_every and done % a.commit_every == 0:
            git_commit(f"Volume Delta : historique jusqu'au {s}")
    if a.commit_every:
        git_commit("Volume Delta : historique mis à jour")
    print(f"{done} jour(s) écrit(s)")


if __name__ == "__main__":
    main()
