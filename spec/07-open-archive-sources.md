# 07 · Open music archive sources and licensing policy

This document defines the licensing policy, provenance, and ingestion status for every symbolic sheet music source considered for Chorale Online. It extends [02 · Catalog and rights](02-catalog-and-rights.md) and [06 · Backend catalog](06-backend.md).

## `license_conflict` Policy

PDMX / OpenMusic tracks whether a MuseScore upload's public web license metadata conflicts with the license metadata embedded inside its score file:

| Value | Meaning | Metadata import | Metadata reads / search | `.mxl` / ABC score-file import & serving |
| --- | --- | --- | --- | --- |
| `'true'` | **Conflict** (e.g., 31,221 of 254,077 PDMX uploads where web vs. embedded license disagree) | **Skipped** | **Excluded defensively** | **Blocked** (never imported or served) |
| `'false'` | **No conflict reported** (PDMX `no_license_conflict` subset: 222,856 scores, or explicitly verified CC0 / permissive corpora) | Allowed | Allowed | Allowed (per-score rights still noted) |
| `'unknown'` | **Unverified** (missing `license_conflict` column, such as legacy `openmusic/data/metadata.csv` derivative CSVs) | Allowed for private metadata discovery only | Allowed in discovery metadata only | **Blocked by default** (`getFile` and `import-archive-files.mjs` require `license_conflict = 'false'`) |

> A `license_conflict = 'false'` flag or dataset-level CC license does not independently clear third-party arrangements, lyrics, or editions. Always preserve source attribution and display edition notes when serving scores.

## Approved & Active Sources

### 1. Reviewed Playable Catalog (4 SHA-256-Pinned Excerpts)

Located in `chorale-online-ui/public/catalog.json` and pinned by SHA-256 digest in `reviewed.sha256`. Served separately from `archive_score` under `DOWNLOAD_RATE_LIMIT`.

| ID | Work | Composer | Historical Edition & Source | License / Status |
| --- | --- | --- | --- | --- |
| `bach-bwv846` | Prelude in C major, BWV 846 (mm. 1–8) | Johann Sebastian Bach | Bach-Gesellschaft Ausgabe, Vol. 14 · Franz Kroll · Breitkopf & Härtel, 1866 (IMSLP) | Public domain composition & 19th-c. edition |
| `mozart-k545` | Piano Sonata in C major, K. 545, I. Allegro (mm. 1–4) | Wolfgang Amadeus Mozart | Wolfgang Amadeus Mozarts Werke, Serie XX · Breitkopf & Härtel, 1878 (IMSLP) | Public domain composition & 19th-c. edition |
| `petzold-anh114` | Minuet in G major, BWV Anh. 114 (mm. 1–8) | Christian Petzold | Bach-Gesellschaft Ausgabe, Vol. 43.2 · Paul Waldersee · Breitkopf & Härtel, 1894 (IMSLP) | Public domain composition & 19th-c. edition |
| `beethoven-op125` | Ode to Joy, Op. 125, IV. Finale cello theme (mm. 1–8) | Ludwig van Beethoven | Ludwig van Beethovens Werke, Serie I, No. 9 · Breitkopf & Härtel, 1864, plate B.9 (IMSLP) | Public domain composition & 19th-c. edition |

### 2. Existing OpenMusic / PDMX Archive (`openmusic` / `pdmx`)

- **Upstream:** [PDMX v9 on Zenodo](https://zenodo.org/records/15571083) (`pnlong/PDMX`, CC BY 4.0 dataset metadata; 254,077 total scores, 254,035 compiled `.mxl` files).
- **Local derivative CSV:** `openmusic/data/metadata.csv` contains 254,035 rows with embedded `<rights>` text only and **no `license_conflict` column**. Under our strict policy, all rows imported from this CSV are tagged `license_conflict = 'unknown'`.
- **Conflict exclusion:** When importing from official PDMX CSVs (`--source pdmx`), the 31,221 uploads with `license_conflict = 'true'` are strictly excluded; only the `no_license_conflict` subset (222,856 scores) is eligible for `license_conflict = 'false'` score-file serving.
- **Attribution:** Credit PDMX / OpenMusic when displaying or exporting records; never expose raw filesystem paths, `sheet_key`, or upstream score URLs.

### 3. Clean CC0 / Verified Symbolic Corpora (MusicXML & MuseScore → `.mxl`)

| Source | Repository | Format | License | Attribution / Requirements | Ingestion Status |
| --- | --- | --- | --- | --- | --- |
| **DCMLab/bach_chorales** | `github.com/DCMLab/bach_chorales` | `.mscx` / TSV → `.mxl` | **CC0 1.0** (verified in `README.md` and `.zenodo.json`) | Public domain dedication; note README warns Capella→MuseScore conversion introduced incorrect accidentals requiring future pitch-class verification | **Imported (361/361 `.mxl`)** |
| **OpenScore Lieder** | `github.com/OpenScore/Lieder` | `.mxl` (verified pre-exported) | **CC0 1.0** (verified in `LICENSE.txt`) | Public domain dedication; credit OpenScore Lieder Corpus | **Imported (1,462/1,462 `.mxl`)** |
| **OpenScore String Quartets** | `github.com/OpenScore/StringQuartets` | `.mxl` (verified pre-exported) | **CC0 1.0** (verified in `LICENSE.txt`) | Public domain dedication; credit OpenScore String Quartets Corpus | **Imported (196/196 `.mxl`)** |
| **When-in-Rome** | `github.com/MarkGotham/When-in-Rome` (~193 MB) | `.mxl` / `.musicxml` + RomanText | **Per-subcorpus** (no top-level repo license; mostly CC BY / CC BY-SA 4.0 / CC0) | Must verify **per-subcorpus** license file before import; preserve attribution & share-alike terms | Candidate / selected verified subcorpora |
| **ASAP Dataset** | `github.com/fosfrancesco/asap-dataset` | MusicXML + MIDI | Open research / CC variants (**verify per file**) | Verify component/file terms before redistribution; keep aligned performance attribution | Deferred pending per-file audit |
| **music21 Corpus** | `github.com/cuthbertLab/music21` | MusicXML / `**kern` | Code: BSD; corpus: mostly PD + encoder permission | Verify per-subcorpus encoder permissions before redistributing | Deferred pending per-subcorpus audit |

### 4. Native ABC Corpora (No MusicXML Conversion Needed)

| Source | Format | License | Attribution / Requirements | Notes |
| --- | --- | --- | --- | --- |
| **Nottingham Music Database** | ABC (with chord symbols) | Traditional PD melodies; **verify fork license** (e.g., GPLv3) before bundling | Credit original collectors / fork license terms if share-alike/copyleft applies | ~1,200 British/American folk tunes; verify exact fork LICENSE before import |
| **The Session** (`adactio/TheSession-data`) | ABC (CSV / JSON) | **ODbL 1.0** (share-alike) | Preserve share-alike obligations, individual composer credits (some living composers), and verify AI/LLM usage restrictions | Deferred until ODbL attribution & living-composer filtering are wired |
| **Essen Folksong Database** | EsAC / `**kern` → ABC bundles | PD melodies; converted bundles often **CC BY / CC BY-SA 4.0** | Verify exact bundle license and preserve attribution / share-alike | Mostly monophonic folk melodies |

## Restricted / Non-Commercial Sources (Do Not Enable for Commercial Redistribution)

- **DCML Mozart / Beethoven / Chopin corpora** (and other DCML corpora outside `bach_chorales`): Expert harmony, phrase, and cadence annotations (`.mscx` + `.tsv`), typically licensed **CC BY-NC-SA 4.0** (NonCommercial + ShareAlike). **Do not redistribute commercially** without separate legal review and explicit per-repo license verification.

## Explicitly Excluded Sources

- **PDMX `license_conflict = 'true'`** (31,221 MuseScore uploads with conflicting web vs. embedded license metadata): excluded by all importers and read queries.
- **CPDL (ChoralWiki) bulk ingestion:** Mixed per-edition contributor licenses (including some all-rights-reserved editions); curate individually only.
- **IMSLP bulk ingestion:** Public-domain PDF scans with sparse MusicXML and no unrestricted bulk API; curate individual editions only.
- **Mutopia Project bulk ingestion:** Native LilyPond source makes bulk conversion to ABC/MusicXML noisy; curate individually only.

## Lineage & Provenance Schema

`archive_score` tracks full upstream provenance for every imported score (added idempotently via `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`):

- `source`: Corpus identifier (`dcml-bach-chorales`, `openscore-lieder`, `openscore-string-quartets`, etc.)
- `license`: SPDX license identifier (`CC0-1.0`)
- `source_url`: Upstream repository URL
- `source_ref`: Exact Git commit SHA at import time
- `source_path`: Relative file path inside the upstream repository
- `license_url`: Canonical license URL
- `attribution`: Required or recommended attribution note
- `imported_at`: Timestamp (`timestamptz`) when the record/lineage was imported

`archive_info.source` allows `'openmusic'`, `'pdmx'`, `'mixed'`, and `'curated'`.

## Local PostgreSQL Snapshot (Dec 26, 2026 — Verified CC0 Archive)

Database: `chorale_online` on `127.0.0.1:55432` (PostgreSQL 17).

- **Purged stale rows (`source = 'openmusic'`, `license_conflict IN ('unknown', 'true')`):** `254,034` rows from `archive_score` and `254,034` matching rows from `archive_score_file` deleted inside a single transaction.
- **Active verified CC0 corpora (`license_conflict = 'false'`, `CC0-1.0`):**
  - **`dcml-bach-chorales`**: `361/361` `.mxl` blobs (`0` failed, `0` skipped) · `github.com/DCMLab/bach_chorales` · commit `b8169ca06d9e183c59f317cce3b3b1e369f70d78` · full lineage backfilled for all `361/361` rows.
  - **`openscore-lieder`**: `1,462/1,462` `.mxl` blobs (`0` failed, `0` skipped oversize) · `github.com/OpenScore/Lieder` · commit `38c5db510224d9facdc4b08d741fc788cfb58ea8` · `LICENSE.txt` verified `CC0 1.0 Universal` · `0` empty composers after XML metadata extraction.
  - **`openscore-string-quartets`**: `196/196` `.mxl` blobs (`0` failed, `0` skipped oversize) · `github.com/OpenScore/StringQuartets` · commit `2614b0b2958dd1ce3f52e172a43e5f4d0e29570f` · `LICENSE.txt` verified `CC0 1.0 Universal`.
- **Recomputed index stats:** `archive_info.source = 'mixed'`, `archive_info.count = 2,019`, `archive_info.average_length = 28.899950470529966`. All `row_num` values are compacted densely `1..2019`.
- **Repeatable command:** `npm --prefix backend run import:corpus -- --dir <path> --subdir <subpath> --extensions .mxl --source <name> --license <spdx> --source-url <url> --license-url <url> --attribution <text> --verify-license-file <relpath>`.

Note: `archive_score` includes `source`, `license`, `source_url`, `source_ref`, `source_path`, `license_url`, `attribution`, and `imported_at`, and `import-archive.mjs` preserves matching `archive_score_file` rows by default unless `--replace-files` is explicitly passed.
