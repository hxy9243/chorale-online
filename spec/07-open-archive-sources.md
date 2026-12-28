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
- **Local derivative CSV:** `openmusic/data/metadata.csv` contains 254,035 rows with embedded `<rights>` text only and **no `license_conflict` column**. Under our strict policy, rows imported solely from that derivative CSV remain tagged `license_conflict = 'unknown'` and blocked from serving.
- **Verified `PDMX.csv` cross-reference workflow (Active):** Download the official **`PDMX.csv`** (225.4 MB / 215 MiB from Zenodo record `15571083` — no need to re-download the 1.9 GB `mxl.tar.gz` when local `openmusic/mxl/` is already present). Join on normalized relative `.mxl` path (`mxl/<dir>/<subd>/<Qm...>.mxl`), enrich metadata (`musical_key`, `instruments`, `year`, `time_signatures`, `movement_title`) from `openmusic/data/metadata.csv`, strictly exclude `license_conflict = 'true'` (31,221 rows), normalize approved licenses (`publicdomain` → `PDM-1.0`, `cc-zero` → `CC0-1.0`, `cc-by` → `CC-BY-4.0`, `cc-by-sa` → `CC-BY-SA-4.0`), and merge **additively** into Postgres so all curated CC corpora remain intact.
- **Conflict exclusion:** All 31,221 uploads with `license_conflict = 'true'` are strictly excluded. Note that `import-archive.mjs` replaces non-matching rows by default; use `backend/scripts/import-pdmx-verified.mjs` for additive PDMX imports alongside curated CC corpora.
- **Attribution:** Credit PDMX v9 (`https://zenodo.org/records/15571083`) and the upstream upload license (`PDM-1.0` / `CC0-1.0`) when displaying or exporting records; never expose raw filesystem paths, `sheet_key`, or upstream score URLs.

### 3. Approved Open & Creative Commons Symbolic Corpora (MusicXML & MuseScore → `.mxl`)

Owner policy: Chorale Online remains free and open-source, so **Creative Commons licenses (`CC0-1.0`, `CC-BY`, `CC-BY-SA-4.0`, `CC-BY-NC-SA-4.0`)** are approved provided every score carries exact `license`, `license_url`, `attribution`, and full upstream lineage (`source`, `source_url`, `source_ref` commit SHA, `source_path`, `imported_at`, `license_conflict = 'false'`). Unlicensed repositories are strictly skipped.

| Source | Repository | Format | License | Attribution / Requirements | Ingestion Status |
| --- | --- | --- | --- | --- | --- |
| **DCMLab/bach_chorales** | `github.com/DCMLab/bach_chorales` | `.mscx` / TSV → `.mxl` | **CC0-1.0** (`README.md`, `.zenodo.json`) | Public domain dedication; note README warns Capella→MuseScore conversion introduced incorrect accidentals requiring future pitch-class verification | **Imported (361/361)** |
| **OpenScore Lieder** | `github.com/OpenScore/Lieder` | `.mxl` | **CC0-1.0** (`LICENSE.txt`) | Credit OpenScore Lieder Corpus | **Imported (1,462/1,462)** |
| **OpenScore String Quartets** | `github.com/OpenScore/StringQuartets` | `.mxl` | **CC0-1.0** (`LICENSE.txt`) | Credit OpenScore String Quartets Corpus | **Imported (196/196)** |
| **fosfrancesco/asap-dataset** | `github.com/fosfrancesco/asap-dataset` | `.musicxml` (packed → `.mxl`) | **CC-BY-NC-SA-4.0** (`LICENSE.md`, `README.md`) | Cite Foscarin et al. (2020), ASAP Dataset v1.1; NonCommercial + ShareAlike | **Imported (235/235)** |
| **MarkGotham/When-in-Rome** | `github.com/MarkGotham/When-in-Rome` | `.mxl` + companion `.rntxt` | **CC-BY-SA-4.0** (`README.md`) | Credit Mark Gotham et al. & original subcorpus attributions; ShareAlike. Imported 4 non-duplicate subcorpora (`Keyboard_Other`, `Piano_Sonatas`, `Variations_and_Grounds`, `Orchestral`); skipped `OpenScore-LiederCorpus` & `Quartets` to avoid duplicating CC0 OpenScore imports | **Imported (86/86)** |
| **DCMLab/beethoven_piano_sonatas** | `github.com/DCMLab/beethoven_piano_sonatas` | `.mscx` / TSV → `.mxl` | **CC-BY-NC-SA-4.0** (`LICENSE`) | Cite Hentschel et al., Distant Listening Corpus; NonCommercial + ShareAlike | **Imported (90/91; 1 failed: `MS3/02-4.mscx`)** |
| **DCMLab/chopin_mazurkas** | `github.com/DCMLab/chopin_mazurkas` | `.mscx` / TSV → `.mxl` | **CC-BY-NC-SA-4.0** (`LICENSE`) | Cite Hentschel et al., Distant Listening Corpus; NonCommercial + ShareAlike | **Imported (56/56)** |
| **DCMLab/debussy_suite_bergamasque** | `github.com/DCMLab/debussy_suite_bergamasque` | `.mscx` / TSV → `.mxl` | **CC-BY-NC-SA-4.0** (`LICENSE`) | Cite Hentschel et al., Distant Listening Corpus; NonCommercial + ShareAlike | **Imported (4/4)** |
| **music21 Corpus** | `github.com/cuthbertLab/music21` | MusicXML / `**kern` | Code: BSD; corpus: mixed | Verify per-subcorpus encoder permissions before redistributing | Deferred pending per-subcorpus audit |

**Corpus metadata & companion annotations:**
- **`asap-dataset`** (235 solo piano scores across 16 composers: Beethoven 63, Bach 59 [29 WTC Prelude/Fugue pairs + Italian Concerto], Chopin 36 [Ballades 1–4, Barcarolle, Berceuse Op. 57, Études Op. 10/25, Polonaise Op. 53, Scherzos 1–3, Sonatas 2–3], Liszt 17, Schubert 15, Haydn 12, Schumann 11, Mozart 6, Rachmaninoff 4, Ravel 4, Debussy 2, Scriabin 2, Balakirev 1, Brahms 1, Glinka 1, Prokofiev 1). Note: raw `.musicxml` files lack `<work-title>`/`<creator>` tags, so metadata is enriched from `metadata.csv`. Upstream also provides aligned MIDI performances and beat/downbeat annotations.
- **`when-in-rome`** (86 non-duplicate `.mxl` scores: all 24 WTC Book I Preludes [BWV 846–869], Chopin Études Op. 10 No. 1/12 & Prelude Op. 28 No. 20, 54 Mozart Piano Sonata movements [K. 279–K. 576], Bach B-minor Mass *Crucifixus* & Partita No. 2 *Chaconne*, Purcell *Chacony* Z730 & Sonata Z807, Haydn Symphony No. 104 I). Companion `.rntxt` Roman numeral harmonic analyses exist in-repo for future analysis overlays.
- **DCMLab piano corpora** (`beethoven_piano_sonatas`, `chopin_mazurkas`, `debussy_suite_bergamasque`): expert-engraved `.mscx` converted via `MuseScore4 4.7.4` offscreen mode, with companion `harmonies/`, `chords/`, `measures/`, and `notes/` TSV annotations available upstream.

### 4. Native ABC Corpora (No MusicXML Conversion Needed)

| Source | Format | License | Attribution / Requirements | Notes |
| --- | --- | --- | --- | --- |
| **Nottingham Music Database** | ABC (with chord symbols) | Traditional PD melodies; **verify fork license** (e.g., GPLv3) before bundling | Credit original collectors / fork license terms if share-alike/copyleft applies | ~1,200 British/American folk tunes; verify exact fork LICENSE before import |
| **The Session** (`adactio/TheSession-data`) | ABC (CSV / JSON) | **ODbL 1.0** (share-alike) | Preserve share-alike obligations, individual composer credits (some living composers), and verify AI/LLM usage restrictions | Deferred until ODbL attribution & living-composer filtering are wired |
| **Essen Folksong Database** | EsAC / `**kern` → ABC bundles | PD melodies; converted bundles often **CC BY / CC BY-SA 4.0** | Verify exact bundle license and preserve attribution / share-alike | Mostly monophonic folk melodies |

## Evaluated & Skipped Sources (License or Conversion Blockers)

- **`humdrum-tools/bach-wtc`** (commit `0b4f4d84b90b254615e7ac09730ec473c9611cb6`): **Skipped** — no `LICENSE` file; `.krn` headers explicitly state `!!!YEC: Copyright (c) 1994, 2000 Center for Computer Assisted Research in the Humanities` and `!!!YEM: Rights to all derivative editions reserved`.
- **`humdrum-tools/bach-wtc-fugues`** (commit `5095752e0503c63663f28f4b8d21a5b6ea081a08`): **Skipped** — no `LICENSE` file; `.krn` headers explicitly state `!!!YEC: Copyright 1994, David Huron` and `!!!YEM: Rights to all derivative electronic formats reserved.` (Also no local `hum2xml` or `music21` converter installed.)
- **`musetrainer/library` & `yufanyufan/open_music_sheet`**: **Skipped** — no clear open license; excluded per policy.
- **Open Goldberg Variations (BWV 988, CC0-1.0)**: Checked Wikimedia Commons & Internet Archive (`OpenGoldbergVariations`, `cassetteur-open-goldberg-v1`, `The_Open_Goldberg_Variations-11823`). Those public mirrors host **PDF scores and audio recordings only** (no `.mscz`/`.mscx`/`.mxl`). GitHub `petal2020/petal_bach_goldberg-variations` (CC0-1.0) contains tempo/repeat TSV datasets only.
- **`ksnortum/bach-goldberg`** (commit `970dc7ccf194639ec97dddfb660fde3d775de35c`): Licensed **CC BY-SA 4.0** (declared in `README.md` and `includes/header-paper.ily`, derived in part from Open Goldberg Variations). Contains LilyPond `.ly` engraving sources only — `lilypond` 2.26.0 compiles to PDF/SVG/MIDI, not MusicXML/MXL, so clean `.mxl` conversion is not yet available.

## Remaining Repertoire Gaps

- **Chopin Nocturnes:** Now covered via verified PDMX v9 `no_license_conflict` uploads (**36** playable scores matching `nocturn` in Postgres; **38** matched during ingest including subtitle/composer tokens — covering Op. 9 No. 1, Op. 9 No. 2, Op. 15 No. 2, Op. 27 No. 2, Op. 48 No. 1, Op. 55 No. 2, Op. 72 No. 1, and No. 20 C♯ minor). Conflicting editions (such as the Paderewski 1938 and Urtext C minor posth. uploads flagged `license_conflict = 'true'`) remain excluded. Per-score edition/arrangement curation is still recommended before featuring individual uploads on Discover.
- **Bach Well-Tempered Clavier (BWV 846–893)**: **39/48 distinct BWV numbers present (82 playable scores)** — all 24/24 Book I Preludes (via When-in-Rome), 14/24 Book I Fugues (via ASAP), and 15/24 Book II Prelude+Fugue pairs (via ASAP). Missing BWVs: `871, 872, 877, 878, 879, 881, 882, 886, 890` (plus 10 Book I Fugues).
- **Bach Goldberg Variations (BWV 988)**: **Not yet present** — no direct, ungated CC0 `.mscz`/`.mscx`/`.mxl` source found; LilyPond `.ly` → `.mxl` conversion remains a future path for `ksnortum/bach-goldberg` (CC BY-SA 4.0).

## Commercial / Non-Commercial Note

Corpora tagged `CC-BY-NC-SA-4.0` (`asap-dataset`, `dcml-beethoven-sonatas`, `dcml-chopin-mazurkas`, `dcml-debussy-bergamasque`) are approved for Chorale Online's free, open-source deployment with full attribution and lineage. **Do not redistribute these NC-licensed corpora commercially** without separate licensing clearance.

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

## Local PostgreSQL Snapshot (Dec 28, 2026 — Verified CC + PDMX v9 Archive)

Database: `chorale_online` on `127.0.0.1:55432` (PostgreSQL 17).

- **PDMX v9 cross-reference & additive import (`backend/scripts/import-pdmx-verified.mjs`):**
  1. Downloaded official `PDMX.csv` (`225,399,738` bytes, `254,077` rows) from `https://zenodo.org/api/records/15571083/files/PDMX.csv/content` (keep outside git).
  2. Verified dry-run audit against `/home/kevin/Workspace/openmusic/data/metadata.csv` and `/home/kevin/Workspace/openmusic/mxl/`:
     - `totalRows`: `254,077`
     - `skippedConflict` (`license_conflict = 'true'`): `31,221`
     - `skippedUnsupportedLicense`: `0`
     - `skippedMissingMxl`: `36`
     - `skippedOversize` (> 2 MB): `0`
     - `eligibleRows`: `222,820` (`PDM-1.0`: `189,704`; `CC0-1.0`: `33,116`)
     - `chopinTotal`: `248` (`202` eligible) · `chopinNocturnesTotal`: `46` (`38` eligible during ingest; `36` matching `nocturn` in SQL search)
  3. Ran additive import preserving all `2,490` existing curated CC corpus scores and inserting `222,820 / 222,820` PDMX `.mxl` binaries.
- **Active verified database totals (`license_conflict = 'false'` for `225,310 / 225,310` rows):**
  - **`pdmx`** (`PDM-1.0`): `189,704` `.mxl` · `zenodo.org/records/15571083` (`pdmx-v9`)
  - **`pdmx`** (`CC0-1.0`): `33,116` `.mxl` · `zenodo.org/records/15571083` (`pdmx-v9`)
  - **`openscore-lieder`** (`CC0-1.0`): `1,462` `.mxl`
  - **`dcml-bach-chorales`** (`CC0-1.0`): `361` `.mxl`
  - **`asap-dataset`** (`CC-BY-NC-SA-4.0`): `235` `.mxl`
  - **`openscore-string-quartets`** (`CC0-1.0`): `196` `.mxl`
  - **`dcml-beethoven-sonatas`** (`CC-BY-NC-SA-4.0`): `90` `.mxl`
  - **`when-in-rome`** (`CC-BY-SA-4.0`): `86` `.mxl`
  - **`dcml-chopin-mazurkas`** (`CC-BY-NC-SA-4.0`): `56` `.mxl`
  - **`dcml-debussy-bergamasque`** (`CC-BY-NC-SA-4.0`): `4` `.mxl`
- **Recomputed index stats:** `archive_info.source = 'mixed'`, `archive_info.count = 225,310`, `archive_info.average_length = 13.140215702809462`, `archive_score_file` = `225,310`, `archive_term` = `89,242` terms.
- **Repeatable commands:**

  ```sh
  # Dry-run audit (no database mutation)
  node backend/scripts/import-pdmx-verified.mjs \
    --pdmx-csv /path/to/PDMX.csv \
    --local-csv /path/to/openmusic/data/metadata.csv \
    --mxl-dir /path/to/openmusic/mxl \
    --dry-run

  # Additive import (preserves curated CC corpora)
  node --env-file-if-exists=.env backend/scripts/import-pdmx-verified.mjs \
    --pdmx-csv /path/to/PDMX.csv \
    --local-csv /path/to/openmusic/data/metadata.csv \
    --mxl-dir /path/to/openmusic/mxl \
    --batch-size 500
  ```

## Local PostgreSQL Snapshot (Dec 26, 2026 — Verified CC Archive)

Database: `chorale_online` on `127.0.0.1:55432` (PostgreSQL 17/18).

- **Purged stale rows (`source = 'openmusic'`, `license_conflict IN ('unknown', 'true')`):** `254,034` rows from `archive_score` and `254,034` matching rows from `archive_score_file` deleted inside a single transaction.
- **Active verified corpora (`license_conflict = 'false'`, `0` missing lineage fields):**
  - **`openscore-lieder`** (`CC0-1.0`): `1,462/1,462` `.mxl` · `github.com/OpenScore/Lieder` · `38c5db510224d9facdc4b08d741fc788cfb58ea8`
  - **`dcml-bach-chorales`** (`CC0-1.0`): `361/361` `.mxl` · `github.com/DCMLab/bach_chorales` · `b8169ca06d9e183c59f317cce3b3b1e369f70d78`
  - **`asap-dataset`** (`CC-BY-NC-SA-4.0`): `235/235` `.musicxml`→`.mxl` (`0` failed, `0` skipped) · `github.com/fosfrancesco/asap-dataset` · `afc815c75c42e83a79c03feb6da8a35e77d4c6b8`
  - **`openscore-string-quartets`** (`CC0-1.0`): `196/196` `.mxl` · `github.com/OpenScore/StringQuartets` · `2614b0b2958dd1ce3f52e172a43e5f4d0e29570f`
  - **`dcml-beethoven-sonatas`** (`CC-BY-NC-SA-4.0`): `90/91` `.mscx`→`.mxl` (`1` failed: `MS3/02-4.mscx`, `0` skipped) · `github.com/DCMLab/beethoven_piano_sonatas` · `ea7181bff88abc8713257234f7ec4033178c57a9`
  - **`when-in-rome`** (`CC-BY-SA-4.0`): `86/86` `.mxl` (`Keyboard_Other` 27, `Piano_Sonatas` 54, `Variations_and_Grounds` 4, `Orchestral` 1; `0` failed, `0` skipped) · `github.com/MarkGotham/When-in-Rome` · `1c61fe41b8c2910296d7d2bcbf6476c7c1f2fe35`
  - **`dcml-chopin-mazurkas`** (`CC-BY-NC-SA-4.0`): `56/56` `.mscx`→`.mxl` (`0` failed, `0` skipped) · `github.com/DCMLab/chopin_mazurkas` · `5931135e614985023b96de2a291c74b7ef90b287`
  - **`dcml-debussy-bergamasque`** (`CC-BY-NC-SA-4.0`): `4/4` `.mscx`→`.mxl` (`0` failed, `0` skipped) · `github.com/DCMLab/debussy_suite_bergamasque` · `322ece590e536924308a551a69d9c1520248d3d5`
- **Recomputed index stats:** `archive_info.source = 'mixed'`, `archive_info.count = 2,490`, `archive_info.average_length = 26.353413654618475`, `archive_term` = `4,985` terms, dense `row_num` `1..2490`, max `.mxl` size `824,652` bytes.
- **Repeatable command:** `npm --prefix backend run import:corpus -- --dir <path> [--subdir <subpath>] --extensions <.mxl|.musicxml|.mscx> [--metadata-tsv <file>] --source <name> --license <spdx> --source-url <url> --license-url <url> --attribution <text> --verify-license-file <relpath>`.

Note: `archive_score` includes `source`, `license`, `source_url`, `source_ref`, `source_path`, `license_url`, `attribution`, and `imported_at`, and `import-archive.mjs` preserves matching `archive_score_file` rows by default unless `--replace-files` is explicitly passed.
