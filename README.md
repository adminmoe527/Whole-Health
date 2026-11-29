# Whole Health

Private, single-user phone app (installable web app) that keeps stack, training, recovery,
nutrition, blood work and Apple Health data on one date line and reports across them.

- **Today** – one-tap dose logging (route, injection site), workout start, sauna / red light /
  Epsom sessions, 0–10 check-in (nasal congestion, energy, custom questions), macros, body.
- **Stack** – peptides, supplements, medications. Different forms are separate items so they can be compared.
- **Train** – programs are per-user data: build days in the app or import a program file. Set-by-set logging (left/right for one-sided moves) with last session shown.
- **Reports** – trends, period A vs B comparison, "N days in a row" patterns, correlations.
- **More** – Apple Health import (export.zip), blood work with attached files, backup/restore, CSV.

## Data

Everything is stored in the browser's on-device database (IndexedDB). No server, no account,
no analytics. Use **More → Backup & data** regularly: the backup file is the only copy.

## Run / host

Static files, no build step. Any HTTPS static host works (GitHub Pages: Settings → Pages →
Deploy from branch → root). Locally: `python3 -m http.server` and open the printed address.

On iPhone: open the hosted address in Safari → Share → **Add to Home Screen**. Always use the
home-screen icon afterwards; Safari and the home-screen app keep separate data.
