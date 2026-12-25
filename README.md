# Chorale Online

A Recital-style score library, reader, and ABC workspace for Chorale. The starter collection contains four excerpts from named public-domain historical editions.

## Run locally

Use Node.js 22.13 or newer. Runtime assets, including the built Chorale score library, are checked in. The server starts without a package installation.

```sh
node src/server.mjs
```

Open [the local website](http://127.0.0.1:4178/). Set PORT to use a different local port. The preview binds to loopback.

## Add an archive

The website supports a local OpenMusic metadata CSV and the official PDMX metadata CSV. In either case, the index contains discovery fields. Playable scores come from a separate edition-reviewed catalog.

```sh
python3 scripts/index-archive.py /path/to/openmusic/data/metadata.csv --source openmusic
# Or index a CSV from the official PDMX release
python3 scripts/index-archive.py /path/to/PDMX.csv --source pdmx
node src/server.mjs
```

Restart the process after rebuilding the index. Data stays in the ignored .state directory. CHORALE_ARCHIVE can point to a different SQLite index. The archive search normalizes accents, matches word prefixes and paginates. Composer or instrument search depends on source metadata availability. The deployed static reader can serve the checked-in public directory without this private database.

## Browser workflow

1. Open a reviewed edition, pick a study note, then play, scrub or view the notes on the piano.
2. Use **Edit ABC** to start or resume a local copy of that score. **ABC Studio** also accepts pasted ABC and local ABC, MusicXML, or MXL files. Drafts are scoped to a browser tab. Save ABC to keep a copy outside the tab.
3. Use **Convert to MusicXML** or **Download**. In desktop Chorale, choose **Import score** in the Files panel and open the downloaded ABC or MusicXML. In the Online download dialog, **Print / PDF** opens the browser print dialog with the engraved score and its study notes.
4. Use **Video** for a real-time 720p WebM of the score or piano waterfall. Start the export in a browser with canvas capture, Web Audio and WebM MediaRecorder support. Keep the recording tab in view. The preview limits recordings to ten minutes after applying the playback speed.

## Standalone review build

When localhost is unavailable, build a single HTML file that runs without network access. Building and testing use Node.js 22.22.2+, 24.15.0+, or 26+ on the major versions specified in `package.json`.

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
- [Shared score library](spec/06-shared-score-library.md)

The UI follows Chorale’s Recital tokens and uses its logo, Instrument Serif, DM Sans, DM Mono, and bright score stage. abcjs 6.7.2 renders notation. The shared `@chorale/score` browser entry supplies notation preparation, score timing, waterfall and video rendering, MusicXML conversion, and print layout. The checked-in bundle identifies its package version. License notices live alongside the assets.

## Update the shared library

Run `npm pack --workspace @chorale/score` in a Chorale checkout. From this checkout, run these commands with the resulting archive path.

```sh
npm run vendor:score -- /path/to/chorale-score-VERSION.tgz
npm ci
npm test
npm run build:preview
```

Commit the generated module and its license notice together. Static hosting and the standalone preview read the same module.
