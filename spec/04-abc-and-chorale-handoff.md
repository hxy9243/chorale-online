# 04 · ABC editing and Chorale handoff

Studio saves ABC drafts and imported sheets in the current browser and provides a live score preview. Clicking a score on the landing page navigates to `/studio`, imports it into My library, and opens it immediately: reviewed editions (`/studio?score=<id>`) are bookmarked and saved as an editable ABC draft (preserving existing edits on revisit), while archive records (`/studio?archive=<id>`) save their metadata to My library, fetch converted ABC notation from `/api/archive/<id>/abc` (backed by `.mxl` bytes stored in PostgreSQL and lazily cached as ABC), save it as an editable draft, and open it for playback and editing. If an archive record has no stored file or fails conversion, Studio falls back to its metadata card. Opening an ABC file creates a draft. Pasting or editing ABC updates the current draft. Converting runs the same abc-utils converter family used by Chorale, then validates the XML. ABC is the editing input. Uncompressed MusicXML is the interchange output.

Studio’s **About** tab shows the source name, source format, and attribution URL when available. Reviewed editions also show the edition and excerpt range. Imported files retain the original filename, and an ABC `S:` field supplies a source label or URL. Archive drafts retain the dataset and record ID, and show compressed MusicXML as the source format alongside ABC as the Studio format. Studio saves provenance with the draft and restores available catalog metadata for older drafts.

| Path | Status |
| --- | --- |
| Download the score, then use Chorale’s file picker | Supported today. The current file rail accepts ABC and MusicXML. |
| Edit a score in Studio | Edit a local draft that records its source edition. |
| Open directly in desktop Chorale | Future. There is no verified protocol or URL import handler. An explicit receiver could accept a validated share URL and display a confirmation. |
| Carry annotations into the desktop app | Future. A portable annotation sidecar needs a versioned format and a desktop importer. |

Keep drafts out of server requests and URLs. Give users a direct install link and concrete import steps next to the actual download.
