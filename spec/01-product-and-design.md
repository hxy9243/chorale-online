# 01 · Product and design

Build a standalone score library with a landing page, an About page, a reader, and a Studio that combines the ABC workspace with a personal library. Reuse the desktop Recital language and score conventions.

## Browse and study

- Center the Chorale Online title above the search bar on a warm paper surface. Feature two square collection cards above shuffled picks.
- Give Collections an index and shareable pages for Bach, Chopin, Mozart, Beethoven, and Debussy. Show the suggested reading order and link each work to an identified edition or a search for editions.
- Search text by title, composer, or work number. Combine it with instrument, composer, genre and form, or era filters. Keep active filters and pagination in the URL. Score links open `/studio?score=<id>` for reviewed excerpts and `/studio?archive=<id>` for archive items.
- Keep Chorale Online on the left of the header and link to Discover, Collections, Studio, and About.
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
