# 04 · ABC editing and Chorale handoff

The catalog stays read-only. ABC Studio keeps a draft in the current browser tab and provides a live score preview. Pasting ABC or opening a local ABC, MusicXML, or MXL file changes the draft. The shared Chorale package handles both conversion directions. ABC is the canonical draft. Uncompressed MusicXML is the interchange output, with edition provenance on exports derived from the catalog.

| Path | Status |
| --- | --- |
| Download the score, then use Chorale’s file picker | Supported today. The current file rail accepts ABC and MusicXML. |
| Edit a score in ABC Studio | Supported today. Edit your local copy. The online edition remains pinned to its source. |
| Open directly in desktop Chorale | Future. There is no verified protocol or URL import handler. An explicit receiver could accept a validated share URL and display a confirmation. |
| Carry annotations into the desktop app | Future. A portable annotation sidecar needs a versioned format and a desktop importer. |

Keep drafts out of server requests and URLs. Give users a direct install link and concrete import steps next to the actual download.

An opened ABC file must contain text and fit within 80,000 characters. ABC Studio lets users repair incomplete notation. MusicXML and MXL files must convert to one playable ABC tune within the same character limit. For MXL, the browser caps the decoded score at 4 MB and the manifest at 64 KB. An import that fails validation leaves the current draft available.
