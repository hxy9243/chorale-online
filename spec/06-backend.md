# Backend catalog

Run `npm ci` and start the local PostgreSQL service with `docker compose up -d --wait`. The named volume keeps the catalog across restarts. Compose binds the development database to loopback.

```sh
export DATABASE_URL=postgresql://chorale:chorale@127.0.0.1:55432/chorale_online
npm run import:archive -- /path/to/openmusic/data/metadata.csv \
  --enrichment /path/to/openmusic/data/classical_music.csv
```

The enrichment CSV is optional. It supplies canonical composer names and eras keyed by `sheet_key`. The importer also accepts a local PDMX CSV with `--source pdmx`. Each successful import replaces the current archive in one transaction. The existing archive remains available while an import runs. The database stores discovery metadata and search statistics. Score paths, score URLs, and MusicXML files stay outside the archive database.
