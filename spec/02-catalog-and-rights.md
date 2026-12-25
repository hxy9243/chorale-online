# 02 · Catalog and rights

Reviewed items identify the historical score or edition, show the excerpt scope and cite a source. Each bundled score file is checked against a pinned SHA-256 digest. Annotations are independent text sidecars tied to a measure range.

The optional private archive is a metadata-only PostgreSQL index. Import the existing OpenMusic CSV or official PDMX CSV. The index retains title, creator, instrumentation, key, catalog numbers and other discovery fields with an opaque ID. Reviewed files are eligible for reader access and downloads. The loopback-only server keeps archive sheet bytes, paths and URLs private.

## Sources

PDMX v9 is available from [Zenodo](https://zenodo.org/records/15571083) and documented in [PDMX on GitHub](https://github.com/pnlong/PDMX). The [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) dataset terms and a no-conflict flag do not settle rights in a particular arrangement, transcription, lyric, or annotation. The project-local CSV is a derivative index with incomplete acquisition records and is kept in private review.

## Scaling options

The [Postgres backend](06-backend.md) handles the local catalog. A portable review can use a local SQLite index. A public search across sources would ingest source-approved public metadata and keep work identities distinct from edition identities. Add approved entries from IMSLP, Mutopia and other independent repositories through adapters. Approve the exact historical source before adding a playable file. Keep independent approval fields for display, downloads and performance. The private database stays outside the public files and repository.
