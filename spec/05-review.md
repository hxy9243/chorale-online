# 05 · Verification and morning review

## Review sequence

- Start on the Bach prelude. Select the second annotation and verify the playhead lands on measure 3. Switch to Piano, change speed, and play.
- Select **Edit ABC**, change the title, and use **Convert to MusicXML**. Import the result using the Files panel in desktop Chorale.
- Record a short excerpt in both score and piano modes. Verify the downloaded WebM has the expected view, audio and duration.
- In the private build, use the Archive tab to search Mozart or BWV 846, try the second page, and open a metadata result.

## Evidence from this pass

The local OpenMusic index imported 254,035 rows. Terminal tests cover exact score digests, four ABC-to-MusicXML conversions, seed timeline duration, SQLite prefix and accent search, archive pagination and the offline data path. A DOM-level integration check exercised the rendered notation, measure seek, piano selection, editing a local copy, XML download contents and full-archive browsing. The current Chorale MusicXML importer accepted all four exports and preserved their pitches. Browser audio/video codecs, visual layout and the desktop file picker were not exercised end to end in this environment. The environment rejected a localhost listener and browser automation rejected local file URLs. An owner-private Site was registered, but the source host did not resolve, so the Site remains unpublished.

## Next product decisions

1. Improve coverage through source-specific metadata adapters and batch review for neighboring historical editions, beginning with complete works around the starter pieces.
2. Make Chorale an explicit receiver for a user-confirmed score import. Add a versioned annotation sidecar after the basic open flow works.
3. Validate the first web export against the desktop export on repeats, pickups and tempo changes. Assess MP4 and accelerated render once playback parity is measured.
