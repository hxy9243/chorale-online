# 06 · Shared score library

Chorale owns the versioned `@chorale/score` workspace package. Online consumes its built browser entries for shared score logic. The Node server serves the generated assets directly, and the standalone preview embeds them. Release updates use a pinned package artifact.

The reader keeps catalog provenance and browser transport controls. Use the shared waterfall renderer for the reader and the shared frame renderer for both video modes. Use the shared MusicXML conversion pipeline for export, keeping the edition credit. Print uses the shared printable HTML and the browser's print dialog. Video encoding follows the reader's browser capabilities.
