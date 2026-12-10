# Clip a full Feishu or Lark document

Open a document in Chrome and click **Add to Obsidian** while still on the first screen. Web Clipper saves the visible content immediately. This optional Obsidian desktop companion uses the signed-in reader’s Lark CLI to recover the document in source order, including content the page has not rendered. The browser preview still shows the initial clip.

## Set up

1. In a local Obsidian desktop vault, create a folder named `Feishu Clips`.
2. Install Python 3.9 or newer and sign in to the [official Lark CLI](https://github.com/larksuite/cli) with an account allowed to read and export the document. Both `python3` and `lark-cli` must be on the PATH used by the Obsidian desktop process. If they are available only in a terminal, start Obsidian from that environment.
3. Copy `main.js`, `manifest.json`, `exporter.py`, `document_body.py` and `legacy_diagrams.py` into the vault’s `.obsidian/plugins/feishu-clip/` directory. Reload Obsidian and enable **Feishu Clip** under **Settings → Community plugins**.
4. Import [template.json](template.json) in Web Clipper settings. On a Feishu or Lark document, select **Feishu and Lark documents** if another template takes precedence. The template writes the source URL and clip scope and saves to the folder from step 1.

## What gets saved

The companion reads the structured document and its Markdown at the same revision. Before showing a full-text preview, it matches the Markdown against the ordered blocks in the source XML. If a section is missing or an unfamiliar block cannot be matched, it keeps the browser clip and shows a retry notice. Once the text matches, it displays it in the original note, with a placeholder at each pending image. You can read the rest of the document while attachments download. The companion then replaces those placeholders with local links in that same note. It preserves Markdown headings, lists, tables, fenced diagrams and paragraph order. Selected text and highlighted clips retain their original scope.

Images and whiteboards have local previews between the surrounding paragraphs. When a board supplies nodes, the companion links their original JSON and projects supported shapes, text and connections into an editable Obsidian Canvas. The exported image preserves its appearance. For supported legacy diagrams, the companion can recover a static image from an authorized Word export when the surrounding text identifies a unique match. Unmatched or unsupported media stop the import and leave the initial clip available for review.

The companion stores attachments in a subfolder beside the note. If access is denied, the command is unavailable, or the clip changes during the import, check the notice in Obsidian. The companion keeps a temporary copy of the initial clip in its plugin folder while the early text is visible. If you edit the note during import it keeps your edit. The notice indicates when the initial clip is available in the plugin’s recovery folder. After fixing the cause, open the note and run **Feishu Clip: Retry import of current clip** from the command palette.

## Run the synthetic checks

From the repository root, run:

```sh
npm test -- src/utils/feishu-clip-template.test.ts
node --test examples/feishu-clip/companion.test.cjs
python3 -B -m unittest discover -s examples/feishu-clip -p 'test_*.py'
```

The test documents, media and CLI responses are synthetic. They run without a Feishu account.
