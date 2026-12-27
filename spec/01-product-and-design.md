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

## Studio workspace

Follow the Chorale Recital workspace. A full-height icon rail opens Files, Analysis, and editing History. Files contains score creation, import, and searchable browser drafts and bookmarks. The top bar centers the current title, with edit history actions at left and visibility controls for Sheet, ABC code, and Waterfall at right.

Place the main-page link at the top of Studio's sidebar. Main-page links into Studio and Studio's main-page link open a new tab. Switching files inside Studio uses the current tab.

Attach a closeable tab to each pane. The pane launcher offers rows, columns, and split stacks. Concentrate score metadata and zoom controls on the paper, with published study notes in its margin when the active draft matches the reviewed excerpt. Put Measure Source and Raw Source tabs inside the ABC pane. Use the shared score package's written measures for Measure Source and its metadata validators for header edits.

Sheet scrolls independently and follows the active system during playback. Manual scrolling pauses follow briefly. Drag the dividers to resize panes or focus a divider and use the arrow keys. Right-click a measure, file row, or pane tab to open its actions.

Sheet zoom scales the paper and its notation within the Sheet pane. Study-note cards keep their own width and scale. Measure highlights use the full staff bounds of each rendered measure fragment and stay inside its SVG view box. Dragging a tab uses Chorale's four edge targets for two panes and corner, edge, and neutral-center targets for three panes. Release in a target to commit the layout. Escape and drops outside the workspace leave the layout unchanged.

Center the playback capsule under the panes. Group play and stop, elapsed time and seek, the measure indicator, speed, and volume. Keep the current browser draft model, catalog links, and downloads available through the workspace.

| Option | Decision |
| --- | --- |
| Mirror the research archive | Keep local metadata search separate from publication and score delivery. |
| Editorial studies only | Useful starting library. Add a separate index so discovery has breadth. |
| Full desktop clone | Carry over score-centric behavior and color roles. |
| Read-only catalog with ABC editing | Open a private copy in Studio. |

## Review

Search for Bach on the home page and click a result to navigate to `/studio`. Verify the sheet is imported into My library and opened immediately. For a reviewed edition, switch to Piano and play at 75%, try a local edit, and export MusicXML. Search the optional archive by opus or creator and verify the results.
