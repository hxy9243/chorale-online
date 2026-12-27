# 02 · Catalog and rights

Reviewed items identify the historical score or edition, show the excerpt scope and cite a source. Each bundled score file is checked against a pinned SHA-256 digest. Annotations are independent text sidecars tied to a measure range.

The optional private archive is stored in a local PostgreSQL database. Import the existing OpenMusic CSV or official PDMX CSV for discovery metadata (`archive_score`), and optionally import local compressed MusicXML (`.mxl`) bytes into `archive_score_file` so the loopback-only Studio server can convert and lazily cache ABC notation for playback and editing. The record can include an explicitly supplied public attribution URL. Local paths and score delivery URLs stay outside the record.

## Sources

PDMX v9 is available from [Zenodo](https://zenodo.org/records/15571083) and documented in [PDMX on GitHub](https://github.com/pnlong/PDMX). The [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) dataset terms and a no-conflict flag do not settle rights in a particular arrangement, transcription, lyric, or annotation. The project-local CSV is a derivative index with incomplete acquisition records and is kept in private review.

## Scaling options

The [Postgres backend](06-backend.md) handles the local catalog. A portable review can use a local SQLite index. A public search across sources would ingest source-approved public metadata and keep work identities distinct from edition identities. Add approved entries from IMSLP, Mutopia and other independent repositories through adapters. Approve the exact historical source before adding a playable file. Keep independent approval fields for display, downloads and performance. The private database stays outside the public files and repository.
