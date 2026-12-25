# Backend catalog

Run `npm ci` and start the local PostgreSQL service with `docker compose up -d --wait`. The named volume keeps the catalog across restarts. Compose binds the development database to loopback.

```sh
export DATABASE_URL=postgresql://chorale:chorale@127.0.0.1:55432/chorale_online
npm run import:archive -- /path/to/openmusic/data/metadata.csv \
  --enrichment /path/to/openmusic/data/classical_music.csv
```

The enrichment CSV is optional. It supplies canonical composer names and eras keyed by `sheet_key`. The importer also accepts a local PDMX CSV with `--source pdmx`. Each successful import replaces the current archive in one transaction. The existing archive remains available while an import runs. The database stores discovery metadata and search statistics. Score paths, score URLs, and MusicXML files stay outside the archive database.

Start the server with `npm start`. It reads `DATABASE_URL` from the shell or a local `.env` file. The Archive tab calls `GET /api/archive?q=chopin+E+maj+op9no2&page=1`. It searches titles, composers, arrangers, instrumentation, era, year, meter, and musical keys. Postgres filters candidates through its [GIN text index](https://www.postgresql.org/docs/17/textsearch-indexes.html) and ranks matches using [BM25](https://www.elastic.co/blog/found-similarity-in-elasticsearch). The API returns 25 results per page in stable order. Catalog numbers and opus numbers match exactly. Names and titles are accent-insensitive and support prefixes.

The example query asks for E major. If an opus query has no exact key match, the server tries the same note name and mode with other accidentals. The UI identifies this fallback and shows the actual key for each result. Chopin’s Op. 9 No. 2 appears as E-flat major.

Run `TEST_DATABASE_URL="$DATABASE_URL" npm test` to include the Postgres integration test. It creates and removes an isolated schema.
