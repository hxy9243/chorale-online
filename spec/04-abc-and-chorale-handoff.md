# 04 · ABC editing and Chorale handoff

Studio saves ABC drafts in the current browser and provides a live score preview. Opening an ABC file creates a draft. Pasting or editing ABC updates the current draft. Converting runs the same abc-utils converter family used by Chorale, then validates the XML. ABC is the editing input. Uncompressed MusicXML is the interchange output.

| Path | Status |
| --- | --- |
| Download the score, then use Chorale’s file picker | Supported today. The current file rail accepts ABC and MusicXML. |
| Edit a score in Studio | Edit a local draft that records its source edition. |
| Open directly in desktop Chorale | Future. There is no verified protocol or URL import handler. An explicit receiver could accept a validated share URL and display a confirmation. |
| Carry annotations into the desktop app | Future. A portable annotation sidecar needs a versioned format and a desktop importer. |

Keep drafts out of server requests and URLs. Give users a direct install link and concrete import steps next to the actual download.
