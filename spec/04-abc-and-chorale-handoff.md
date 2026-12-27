# 04 · ABC editing and Chorale handoff

Studio saves ABC drafts in the current browser and provides a live score preview. Reviewed editions opened from the landing page are bookmarked and saved as editable drafts at `/studio?score=<id>`. Revisiting an edition restores the saved draft. For archive records, Studio fetches converted ABC from `/api/archive/<id>/abc` and saves it as a draft at `/studio?archive=<id>`. The backend converts stored MXL files on demand and caches the ABC in PostgreSQL. If no file is available or conversion fails, Studio shows the metadata card.

Opening a local ABC, MusicXML, or MXL file creates a draft. Pasting or editing ABC updates the current draft. The shared Chorale package converts local files and generates uncompressed MusicXML exports. Exports derived from the reviewed catalog carry edition provenance.

Studio’s **About** tab shows the source name, source format, and attribution URL when available. Reviewed editions also show the edition and excerpt range. Imported files retain the original filename, and an ABC `S:` field supplies a source label or URL. Archive drafts retain the dataset and record ID, and show compressed MusicXML as the source format alongside ABC as the Studio format. Studio saves provenance with the draft and restores available catalog metadata for older drafts.

| Path | Status |
| --- | --- |
| Download the score, then use Chorale’s file picker | Supported today. The current file rail accepts ABC and MusicXML. |
| Edit a score in Studio | Edit a local draft that records its source edition. |
| Open directly in desktop Chorale | Future. There is no verified protocol or URL import handler. An explicit receiver could accept a validated share URL and display a confirmation. |
| Carry annotations into the desktop app | Future. A portable annotation sidecar needs a versioned format and a desktop importer. |

Keep drafts out of server requests and URLs. Give users a direct install link and concrete import steps next to the actual download.

An opened ABC file must contain text and fit within 250,000 characters. ABC Studio lets users repair incomplete notation. MusicXML and MXL files must convert to one playable ABC tune within the same character limit. For MXL, the browser caps the decoded score at 4 MB and the manifest at 64 KB. An import that fails validation leaves the current draft available.
