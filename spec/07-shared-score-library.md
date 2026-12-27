# 06 · Shared score library

Chorale owns the versioned `@chorale/score` workspace package. Online consumes its built browser entries for shared score logic. The Node server serves the generated assets directly, and the standalone preview embeds them. Release updates use a pinned package artifact.

The reader keeps browser transport controls and WebM encoding in the UI. The shared package renders the waterfall and frames for both video modes. The browser uses the package to import local MusicXML and MXL files and generate printable score HTML.

Studio, the standalone preview, and the backend's rate-limited downloads all use the same MusicXML export and edition credit logic. The backend supplies the XML DOM through JSDOM when generating a download.

Studio uses the package's structure APIs to map Measure Source cells to raw ABC, its editing APIs to update metadata, and its engraving geometry to position measure highlights. Online vendors `@chorale/score@0.4.0` from Chorale commit `d7d7d0e` on `define-libraries`. Studio, the reader, progressive rendering, thumbnails, and print use its shared engraving. The archive server uses the same MusicXML importer as Desktop (emitting per-voice `%%MIDI program` numbers) and supplies headless XML validation and edition metadata. Studio also uses Chorale's Recital tokens from `ddd2bb1`. The shared score license notice includes Chorale's MIT license.

Online vendors `@chorale/workspace@0.2.0` from Chorale commit `014c438`. Desktop Chorale uses the same CSS and browser functions for pane dividers and snapping, scroll viewports, sheet wheel zoom, playback follow, and context-menu placement. Online supplies its own pane state, file actions, and playback cursor.
