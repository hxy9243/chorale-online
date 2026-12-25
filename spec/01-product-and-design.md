# 01 · Product and design

Build a standalone score library with a landing page, an About page, a reader, and a Studio that combines the ABC workspace with a personal library. Reuse the desktop Recital language and score conventions.

## Browse and study

- Center the Chorale Online title above a catalog search. Offer a shuffled grid of reviewed excerpts with thumbnails rendered from their notation.
- Search by work, composer, identifier, or instrument. Support accent-insensitive search. Clicking a landing-page score navigates to `/studio` (`/studio?score=<id>` for reviewed editions or `/studio?archive=<id>` for archive records), imports it into the browser's personal library, and opens it immediately.
- Keep Chorale Online on the left of the header and center Studio and About. Give the landing page, Studio, and About their own paths.
- Save bookmarked catalog scores and edited or imported ABC drafts in the current browser. Show both collections in Studio.
- Put search and results on the left, the score on a warm white page in the center, and annotations or edition details in the right rail. Bring search and notes into the normal reading order on a narrow screen.
- Keep playback in a persistent bottom dock. Vermilion is playback. Blue identifies measure selection and annotation context. Use Instrument Serif, DM Sans and DM Mono, carried over from Chorale.
- Distinguish excerpts from complete works. Separate the playable library from external discovery and local archive results. Label what a result can do before the user opens it.

| Option | Decision |
| --- | --- |
| Mirror the research archive | Keep local metadata search separate from publication and score delivery. |
| Editorial studies only | Useful starting library. Add a separate index so discovery has breadth. |
| Full desktop clone | Carry over score-centric behavior and color roles. |
| Read-only catalog with ABC editing | Open a private copy in Studio. |

## Review

Search for Bach on the home page and click a result to navigate to `/studio`. Verify the sheet is imported into My library and opened immediately. For a reviewed edition, switch to Piano and play at 75%, try a local edit, and export MusicXML. Search the optional archive by opus or creator and verify the results.
