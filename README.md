# Chorale Online

A Recital-style score library, reader, and ABC workspace for Chorale. The starter collection contains four excerpts from named public-domain historical editions.

## Repository layout

- [`chorale-online-ui/`](chorale-online-ui/) contains the browser app, reviewed scores, and offline preview builder. Serve `chorale-online-ui/public/` for a static viewer.
- [`backend/`](backend/) contains the Node server, Postgres configuration, catalog import, and download limits. The server mounts the UI and API on the same address.

## Run locally

Use Node.js 22.13 or newer. Run these commands from the repository root.

```sh
npm ci
npm start
```

`npm start` launches the Node server (`backend/src/server.mjs`), which serves both the frontend UI and `/api/*` endpoints together on `http://127.0.0.1:4178/` (override with `PORT`). At startup it logs which archive backend is active (Postgres, SQLite fallback, or curated-only) without printing credentials.

To debug the backend or frontend separately:

```sh
# Backend server only (defaults to PORT=4178)
npm run start-backend

# Standalone UI server (defaults to UI_PORT=4179; optional API proxy)
npm run start-ui
API_URL=http://127.0.0.1:4178 UI_PORT=4179 npm run start-ui
```

Open [the local website](http://127.0.0.1:4178/). Set PORT to use a different local port. The preview binds to loopback.

Discover is at `/`, with `/search`, `/collections`, and collection pages such as `/collections/bach`. About is at `/about`, and Studio is at `/studio`. Reader links use `/?score=…`. On a static host, serve `chorale-online-ui/public/index.html` for these page routes.

## Landing page catalog

Discover features Bach and Schubert. Collections also lists Mozart, Beethoven, and Debussy, with a suggested reading order for each. Every entry links directly to a reviewed excerpt in `catalog.json` or a verified playable score in the Postgres archive.

Search combines title, composer, or work number with Instrument, Composer, Genre & form, and Era filters. Results distinguish reviewed excerpts, archive scores, and catalog records. The filters and page number are shareable in the URL. With no archive connected, search uses `chorale-online-ui/public/catalog.json`.

## Add an archive

The Postgres archive supports a local OpenMusic metadata CSV and the official PDMX metadata CSV. The Archive tab searches discovery metadata. The Playable tab serves edition-reviewed scores.

```sh
docker compose -f backend/compose.yaml up -d --wait
export DATABASE_URL=postgresql://chorale:chorale@127.0.0.1:55432/chorale_online
npm run import:archive -- /path/to/openmusic/data/metadata.csv
npm start
```

See [Backend catalog](spec/06-backend.md) for enrichment, search behavior, and download limit settings. Existing SQLite indexes remain available for local inspection through `CHORALE_ARCHIVE` when `DATABASE_URL` is unset.

## Browser workflow

1. Search or browse the home page. Open a reviewed edition in a new tab, pick a study note, then play, scrub or view the notes on the piano.
2. Use **Bookmark score** to save an edition in **Studio**. Use **Edit ABC** to start or resume a draft of that score. Studio also accepts pasted ABC and local ABC, MusicXML, or MXL files. Bookmarks and drafts are saved in the current browser. Download ABC to keep a separate copy.
3. Use **Convert to MusicXML** or **Download**. In desktop Chorale, choose **Import score** in the Files panel and open the downloaded ABC or MusicXML. In the Online download dialog, **Print / PDF** opens the browser print dialog with the engraved score and its study notes.
4. Use **Video** for a real-time 720p WebM of the score or piano waterfall. Start the export in a browser with canvas capture, Web Audio and WebM MediaRecorder support. Keep the recording tab in view. The preview limits recordings to ten minutes after applying the playback speed.

## Standalone review build

When localhost is unavailable, build a single HTML file that runs without network access.

```sh
npm ci
npm run build:preview
```

The output is `.state/Chorale-Online.html`.

For a private local review only, pass your SQLite index as the final argument to the preview builder. The resulting HTML carries the searchable metadata inside the document. Keep that version local. The portable deliverable contains just the four reviewed scores.

## Design and implementation

- [Product and design](spec/01-product-and-design.md)
- [Catalog and rights](spec/02-catalog-and-rights.md)
- [Reader and video export](spec/03-reader-and-export.md)
- [ABC workspace and Chorale handoff](spec/04-abc-and-chorale-handoff.md)
- [Verification and review](spec/05-review.md)
- [Backend catalog](spec/06-backend.md)
- [Shared score library](spec/07-shared-score-library.md)

The UI follows Chorale’s Recital tokens and uses its logo, Instrument Serif, DM Sans, DM Mono, and bright score stage. abcjs 6.7.2 renders notation. The shared `@chorale/score` browser entry supplies notation preparation, score timing, waterfall and video rendering, MusicXML conversion, and print layout. The checked-in bundle identifies its package version. License notices live alongside the assets.

## Update the shared library

Run `npm pack --workspace @chorale/score` in a Chorale checkout that contains the package. The initial bundle comes from Chorale commit `1d0f789` on `define-libraries`. From this checkout, run these commands with the resulting archive path.

```sh
npm run vendor:score -- /path/to/chorale-score-VERSION.tgz
npm ci
npm test
npm run build:preview
```

Commit the generated module and its license notice together. Static hosting and the standalone preview read the same module.

The Studio also imports Chorale's `@chorale/workspace` package for pane dividers, score scrolling and playback follow, and context-menu positioning. To update it, pack `@chorale/workspace` from Chorale and pass the archive to `npm run vendor:workspace -- /path/to/chorale-workspace-VERSION.tgz`.
