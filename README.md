# finvoithos

## DFR-FV

A practice and reading tool for DFR (DataFirst reads): a candle chart with the day's levels marked, a plain-language dashboard, and a replay of past days for placing practice trades. It never places real orders.

- Site: `dfr-fv/` (static, served by GitHub Pages)
- Data: `dfr-fv/data/*.bin` are AES-256-GCM encrypted. They only open with the passphrase, which is not stored in this repo.

### Adding or refreshing days

Needs Node 20 or newer and the `datafirst-reads` folder.

```
DFRFV_PASS="the passphrase" node tools/build-data.mjs /path/to/datafirst-reads
```

PowerShell:

```
$env:DFRFV_PASS="the passphrase"; node tools/build-data.mjs C:\Users\alber\datafirst-reads
```

Then commit and push `dfr-fv/data`. Running it with a new passphrase re-encrypts every day; old files stay readable in git history to anyone who has the old passphrase.

Charts: TradingView Lightweight Charts (Apache-2.0), see `dfr-fv/vendor/`.
