# Backend catalog

From the repository root, run `npm ci` and start PostgreSQL with `docker compose -f backend/compose.yaml up -d --wait`. The named volume keeps the catalog across restarts. Compose binds the development database to loopback.

```sh
export DATABASE_URL=postgresql://chorale:chorale@127.0.0.1:55432/chorale_online
npm run import:archive -- /path/to/openmusic/data/metadata.csv \
  --enrichment /path/to/openmusic/data/classical_music.csv
```

The enrichment CSV is optional. It supplies canonical composer names and eras keyed by `sheet_key`. The importer also accepts a local PDMX CSV with `--source pdmx` and skips rows marked `license_conflict = 'true'`. Each successful import updates the archive atomically and preserves matching `archive_score_file` rows unless `--replace-files` is passed. Studio can open an archive score file when `license_conflict = 'false'`. See [07 · Open archive sources and licensing policy](07-open-archive-sources.md).

The metadata CSV accepts optional `source_name`, `source_format`, and `source_url` columns for Studio attribution. The single-record endpoint returns these fields in `attribution`. Use a public HTTP(S) citation page as the source URL. Local paths and upstream score file URLs stay outside discovery metadata.

Start the server with `npm start` from the repository root or `backend/`. It reads `DATABASE_URL` from the shell or the repository root’s `.env` file. The Archive tab calls `GET /api/archive?q=chopin+E+maj+op9no2&page=1`. It searches titles, composers, arrangers, instrumentation, era, year, meter, and musical keys. Postgres filters candidates through its [GIN text index](https://www.postgresql.org/docs/17/textsearch-indexes.html) and ranks matches using [BM25](https://www.elastic.co/blog/found-similarity-in-elasticsearch). The API returns 25 results per page in stable order. Catalog numbers and opus numbers match exactly. Names and titles are accent-insensitive and support prefixes.

The example query asks for E major. If an opus query has no exact key match, the server tries the same note name and mode with other accidentals. The UI identifies this fallback and shows the actual key for each result. Chopin’s Op. 9 No. 2 appears as E-flat major.

`GET /api/search?q=...&page=1` provides text search over the connected PostgreSQL or SQLite archive, falling back to the curated playable catalog when no archive is connected or if the database encounters a transient error. `GET /api/archive/shuffle?limit=8` (and `GET /api/discovery?limit=8`, clamped to 1–50) returns a random sample of archive records (using indexed dense `row_num` lookups on PostgreSQL with a `TABLESAMPLE SYSTEM` / `ORDER BY random()` fallback for legacy schemas without `row_num`, and `rowid` sampling on SQLite) and falls back to shuffled playable editions when no archive is connected. `GET /api/archive/<id>` fetches discovery metadata for a single archive record. `GET /api/archive/<id>/abc` converts compressed MusicXML (`.mxl`) bytes stored in the local `archive_score_file` table to ABC notation via `@educandu/abc-tools` and caches the result in Postgres so Studio can engrave and play archive scores immediately. Import local `.mxl` files into Postgres with `npm run import:files -- /path/to/openmusic/data/metadata.csv --mxl-dir /path/to/openmusic/mxl`. Archive API endpoints share a per-IP rate limit controlled by `ARCHIVE_RATE_LIMIT` (default `120`) and `ARCHIVE_RATE_WINDOW_SECONDS` (default `60`).

The redesigned Search page requests `GET /api/search?browse=1`, with optional `q`, `page`, and repeated `instrument`, `composer`, `form`, and `era` filters. Selections within a filter are alternatives, while filters combine across fields. Facet counts reflect the other active filters. PostgreSQL uses the existing text index and ranks text matches with BM25. Forms come from reviewed tags, verified collection matches, or recognizable form names in archive titles. Archive entries missing the selected metadata do not match that filter. The collections availability endpoint checks the configured OpenMusic records and reports whether their notation files are present locally.

Run `TEST_DATABASE_URL="$DATABASE_URL" npm test` from the repository root to test both packages, including the Postgres integration test. It creates and removes an isolated schema.

## Score downloads

The Node server sends reviewed scores through `GET /api/download/<id>.abc` and `GET /api/download/<id>.musicxml`. MusicXML exports carry the reviewed edition citation. Reader loads from `/scores/<id>.abc` count against the same per-IP quota. Defaults are `DOWNLOAD_RATE_LIMIT=30` and `DOWNLOAD_RATE_WINDOW_SECONDS=60`. The server returns HTTP `429` with `Retry-After` in seconds when the quota runs out.

The limiter uses the socket IP and keeps its counters in the Node process. The server binds to loopback. ABC Studio draft exports and the standalone reader generate their files in the browser.
