# 06 · Shared score library

Chorale owns the versioned `@chorale/score` workspace package. Online consumes its built browser entries for shared score logic. The Node server serves the generated assets directly, and the standalone preview embeds them. Release updates use a pinned package artifact.

The reader keeps browser transport controls and WebM encoding in the UI. The shared package renders the waterfall and frames for both video modes. The browser uses the package to import local MusicXML and MXL files and generate printable score HTML.

Studio, the standalone preview, and the backend's rate-limited downloads all use the same MusicXML export and edition credit logic. The backend supplies the XML DOM through JSDOM when generating a download.
