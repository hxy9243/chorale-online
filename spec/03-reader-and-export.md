# 03 · Reader and export

Use abcjs for engraving and scheduled score events. Keep one score-time model for play/pause, scrubbing, notation focus, annotation selection, piano waterfall and export.

- Start with notation. Switch to Piano without changing the playhead. Adjust tempo or mute in the bottom dock. Space toggles playback outside form controls.
- Click a measure to seek. Clicking an annotation seeks to the start of its range. The context rail follows the active measure.
- Export the score or waterfall as a 720p WebM with score audio. The browser records in real time with progress and cancel. A browser without WebM support can still play and export the notation files.
- The keyboard visualizes sounding notes. Live piano input, offline video acceleration, MP4, and multichannel mixing are later ports. Print / PDF opens the browser print dialog.

Consume the versioned shared Chorale package for score timing, waterfall and sheet video rendering, and print layout. Both the reader and shared module use the same abcjs instance. MediaRecorder keeps the initial web port usable without a server encoder. Limit video to clips up to 10 minutes.
