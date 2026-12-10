import base64
import json
from contextlib import redirect_stdout
import io
import zipfile
from pathlib import Path
import tempfile
import unittest

from exporter import ExportError, canvas_layout, document_url, export_document


PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGOoBwAAgQCA05RTSgAAAABJRU5ErkJggg==")
URL = "https://example.feishu.cn/wiki/Example1"
BOARD = '<whiteboard token="Board1"/>'
NODES = [
    {"id": "a", "type": "text_shape", "x": 2, "y": 3, "width": 80, "height": 20,
     "text": {"text": "Review"}, "style": {"fill_color": "#ccddaa"}},
    {"id": "b", "type": "basic_shape", "x": 200, "y": 3, "width": 70, "height": 20},
    {"id": "edge", "type": "connector", "connector": {
        "start": {"attached_object": {"id": "a", "side": "right"}},
        "end": {"attached_object": {"id": "b", "side": "left"}, "arrow_style": "triangle"}}},
]


class FakeCLI:
    def __init__(self, xml, markdown):
        self.xml, self.markdown = xml, markdown
        self.raw = json.dumps({"nodes": NODES}).encode()
        self.picture = PNG
        self.calls = []
        self.markdown_revision = 5

    def __call__(self, args, work):
        self.calls.append(args)
        if args[:2] == ["docs", "+fetch"]:
            xml = args[args.index("--doc-format") + 1] == "xml"
            return {"document": {"content": self.xml if xml else self.markdown,
                                 "document_id": "Doc1", "revision_id": 5 if xml else self.markdown_revision}}
        name = args[args.index("--output") + 1]
        if "raw" in args:
            if self.raw is None:
                raise ExportError("Optional source unavailable.")
            (work / name).write_bytes(self.raw)
        else:
            (work / (name + ".png")).write_bytes(self.picture)
        return {}


class ExportTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.out = Path(temp.name) / "export"

    def test_authorized_blocks_stay_in_order(self):
        xml = ('<title>Outline</title><pre lang="xml"><code>&lt;whiteboard token="Example"/&gt;\n```</code></pre>'
               + BOARD + '<img token="Pic1" alt="Tea"/><p><a href="https://example.org/">Site</a></p>')
        before = '# Outline\n\n````xml\n' + '<whiteboard token="Example"/>\n```\n````\n\n'
        md = before + BOARD + '\n\n![Tea](https://open.feishu.cn/open-apis/drive/v1/medias/Pic1/download)\n\n[Site](https://example.org/)\n'
        cli = FakeCLI(xml, md)
        export_document(URL + "?from=example#heading", self.out, cli)
        result = (self.out / "note.md").read_bytes().decode()
        self.assertTrue(result.startswith(before + "![Whiteboard](assets/feishu-board-0001.png)"))
        self.assertTrue(result.endswith("![Tea](assets/feishu-image-0002.png)\n\n[Site](https://example.org/)\n"))
        self.assertIn("[Edit layout](assets/feishu-board-0001.canvas)", result)
        self.assertIn("[Original nodes](assets/feishu-board-0001.json)", result)
        self.assertEqual((self.out / "assets/feishu-board-0001.json").read_bytes(), cli.raw)
        canvas = json.loads((self.out / "assets/feishu-board-0001.canvas").read_bytes())
        self.assertEqual([n["text"] for n in canvas["nodes"] if "text" in n], ["Review"])
        self.assertEqual(canvas["edges"][0]["toEnd"], "arrow")
        self.assertTrue(all("--as" in args and args[args.index("--as") + 1] == "user" for args in cli.calls))
        self.assertEqual(cli.calls[1][cli.calls[1].index("--revision-id") + 1], "5")

    def test_unverified_or_unsupported_media_never_trigger_download(self):
        for xml, md in [
            (BOARD, '<whiteboard token="NotInDocument"/>'),
            (BOARD, "A paragraph only"),
            ("<sheet/>", "A paragraph only"),
            ('<fragment scope="range"><p>Partial</p></fragment>', "Partial"),
            ("<p>Safe</p>", '<img token="../other"/>'),
            (BOARD, "> " + BOARD),
            ("<p>Words</p>", 'text <video src="https://example.org/v"/> end'),
            ("<p>Words</p>", "text ![Hi](https://example.org/remote.png)"),
            (BOARD, BOARD + "\n" + BOARD),
            (BOARD, BOARD + "\n[original](assets/feishu-board-0001.png)"),
        ]:
            with self.subTest(xml=xml, md=md):
                cli = FakeCLI(xml, md)
                with self.assertRaises(ExportError):
                    export_document(URL, self.out, cli)
                self.assertFalse((self.out / "note.md").exists())
                self.assertFalse(any(a[1] != "+fetch" for a in cli.calls))

    def test_unavailable_optional_nodes_still_leave_a_faithful_preview(self):
        cli = FakeCLI(BOARD, BOARD)
        cli.raw = None
        preview = self.out.parent / "preview.md"
        signal = io.StringIO()
        with redirect_stdout(signal):
            warnings = export_document(URL, self.out, cli, preview=preview)
        self.assertEqual(signal.getvalue(), "FEISHU_CLIP_PREVIEW_READY\n")
        self.assertEqual(preview.read_text(), "[Whiteboard preview pending]")
        self.assertTrue(warnings)
        self.assertEqual((self.out / "note.md").read_text(), "![Whiteboard](assets/feishu-board-0001.png)")
        self.assertEqual(list((self.out / "assets").glob("*.canvas")), [])

    def test_revision_wrong_image_and_existing_path(self):
        cli = FakeCLI(BOARD, BOARD)
        cli.markdown_revision = 6
        with self.assertRaises(ExportError):
            export_document(URL, self.out, cli)
        cli.markdown_revision = 5
        cli.picture = b"<html>not an image</html>"
        with self.assertRaises(ExportError):
            export_document(URL, self.out, cli)
        self.assertFalse(self.out.exists())
        self.out.mkdir()
        (self.out / "note.md").write_text("user text")
        with self.assertRaises((ExportError, FileExistsError)):
            export_document(URL, self.out, cli)
        self.assertEqual((self.out / "note.md").read_text(), "user text")

    def test_url_scope_and_literal_markup(self):
        self.assertEqual(document_url(URL + "/?tracking=yes"), URL)
        for raw in ["file:///etc/example", URL.replace("https:", "http:"), URL.replace(".cn", ".cn.invalid"),
                    URL.replace("example.", "someone@example."), URL.replace(".cn", ".cn:443"),
                    URL.replace("/wiki/", "/wiki/../"), URL + "/other", "--help"]:
            with self.subTest(raw=raw), self.assertRaises(ExportError):
                document_url(raw)
        md = 'Use `<whiteboard token="Sample"/>` here.\r\n~~~\r\n<diagram/>\r\n~~~\r\n'
        md += "```mermaid\r\nflowchart LR\r\n  First --> Next\r\n```\r\n"
        xml = ('<p>Use <code>&lt;whiteboard token="Sample"/&gt;</code> here.</p>'
               '<pre><code>&lt;diagram/&gt;</code></pre>'
               '<pre lang="mermaid"><code>flowchart LR\n  First --&gt; Next</code></pre>')
        cli = FakeCLI(xml, md)
        export_document(URL, self.out, cli)
        self.assertEqual((self.out / "note.md").read_bytes(), md.encode())

    def test_early_preview_precedes_downloads_and_contains_no_ready_links(self):
        preview = self.out.parent / "preview.md"
        fake = FakeCLI("<p>Before</p>" + BOARD + "<p>After</p>", "Before\n"+BOARD+"\nAfter")
        def cli(args, work):
            if args[0] == "whiteboard":
                self.assertEqual(preview.read_text(), "Before\n[Whiteboard preview pending]\nAfter")
                self.assertFalse(self.out.exists())
            return fake(args, work)
        signal = io.StringIO()
        with redirect_stdout(signal):
            export_document(URL, self.out, cli, preview=preview)
        self.assertEqual(signal.getvalue(), "FEISHU_CLIP_PREVIEW_READY\n")
        self.assertIn("feishu-board-0001.png", (self.out / "note.md").read_text())
        for call in fake.calls[:2]:
            self.assertEqual(call[call.index("--detail") + 1], "full")
            self.assertEqual(call[call.index("--scope") + 1], "full")

    def assert_body_rejected(self, xml, markdown):
        cli = FakeCLI(xml, markdown)
        with tempfile.TemporaryDirectory() as tmp:
            preview = Path(tmp) / "preview.md"
            output = Path(tmp) / "result"
            signal = io.StringIO()
            with redirect_stdout(signal), self.assertRaises(ExportError):
                export_document(URL, output, cli, preview=preview)
            self.assertEqual(signal.getvalue(), "")
            self.assertFalse(preview.exists())
            self.assertFalse(output.exists())
            self.assertEqual([args[:2] for args in cli.calls], [["docs", "+fetch"], ["docs", "+fetch"]])

    def test_matching_revision_and_whiteboard_do_not_prove_body_coverage(self):
        xml = ("<title>Workshop</title><p>Doors open.</p>" + BOARD
               + "<p>Check the map.</p><p>Keep the ticket.</p>"
                 "<h2>Return trip</h2><p>Take the ferry.</p>")
        blocks = ["# Workshop", "Doors open.", BOARD, "Check the map.", "Keep the ticket.",
                  "## Return trip", "Take the ferry."]
        for name, indices in {
            "missing final section": [0, 1, 2, 3, 4],
            "missing middle paragraph": [0, 1, 2, 4, 5, 6],
            "reordered paragraphs": [0, 1, 2, 4, 3, 5, 6],
            "duplicated paragraph": [0, 1, 2, 3, 3, 4, 5, 6],
            "board moved relative to text": [0, 1, 3, 2, 4, 5, 6],
        }.items():
            with self.subTest(name=name):
                self.assert_body_rejected(xml, "\n\n".join(blocks[i] for i in indices))

    def test_text_only_first_screen_and_lost_repeated_paragraph_are_rejected(self):
        xml = "<p>Open.</p><p>Repeat.</p><p>Repeat.</p><p>Finish.</p>"
        for markdown in ("Open.", "Open.\n\nRepeat.\n\nFinish.",
                         "Open.\n\nRepeat.\n\nRepeat.\n\n<!-- Finish. -->"):
            with self.subTest(markdown=markdown):
                self.assert_body_rejected(xml, markdown)

    def test_changed_link_destination_table_boundaries_or_code_are_rejected(self):
        cases = [
            ("same label, different destination",
             '<p><a href="https://example.org/guide">Read the guide</a></p>',
             "[Read the guide](https://example.org/other)"),
            ("same concatenated text, different cells",
             "<table><tr><th>Left</th><th>Right</th></tr><tr><td>AB</td><td>C</td></tr></table>",
             "| Left | Right |\n| --- | --- |\n| A | BC |"),
            ("changed whitespace inside code",
             '<pre lang="text"><code>keep  gap\nnext</code></pre>',
             "```text\nkeep gap\nnext\n```"),
        ]
        for name, xml, markdown in cases:
            with self.subTest(name=name):
                self.assert_body_rejected(xml, markdown)

    def test_equivalent_rich_formats_keep_original_markdown_and_real_repetition(self):
        xml = ('<title>Workshop</title><h2>Packing</h2>'
               '<p>Bring <strong>ro</strong><strong>pe</strong> &amp; <em>water</em>. Use <code>x_y</code>. '
               '<a href="https://example.org/guide">Read the guide</a>.</p>'
               '<ul><li>Map</li><li>Ticket</li></ul>'
               '<table><tr><th>Item</th><th>Count</th></tr><tr><td>Map</td><td><p>Two</p><p/></td></tr></table>'
               '<pre lang="text"><code>keep  gap\nnext</code></pre><p>Check.</p><p>Check.</p>')
        markdown = ("# Workshop\n\n## Packing\n\nBring **rope** & *water*. Use `x_y`. "
                    "[Read the guide](https://example.org/guide).\n\n- Map\n- Ticket\n\n"
                    "| Item | Count |\n| --- | --- |\n| Map | Two |\n\n"
                    "```text\nkeep  gap\nnext\n```\n\nCheck.\n\nCheck.\n")
        preview = self.out.parent / "preview.md"
        signal = io.StringIO()
        with redirect_stdout(signal):
            export_document(URL, self.out, FakeCLI(xml, markdown), preview=preview)
        self.assertEqual(signal.getvalue(), "FEISHU_CLIP_PREVIEW_READY\n")
        self.assertEqual(preview.read_bytes(), markdown.encode())
        self.assertEqual((self.out / "note.md").read_bytes(), markdown.encode())

    def test_title_and_empty_paragraphs_do_not_prove_a_body(self):
        self.assert_body_rejected("<title>Workshop</title><p/>", "# Workshop\n")

    def test_nested_list_preserves_direct_parent_text_and_child_order(self):
        xml = "<ul><li>Pack<ul><li>Map</li><li>Ticket</li></ul></li><li>Leave</li></ul>"
        markdown = "- Pack\n  - Map\n  - Ticket\n- Leave\n"
        export_document(URL, self.out, FakeCLI(xml, markdown))
        self.assertEqual((self.out / "note.md").read_text(), markdown)
        self.assert_body_rejected(xml, markdown.replace("Pack", ""))
        self.assert_body_rejected(xml, markdown.replace("  - Map\n  - Ticket", "  - Ticket\n  - Map"))

    def test_legacy_figure_needs_two_distinct_neighbors_and_internal_relationship(self):
        left, right = "Before the diagram", "After the diagram"
        block = '<readonly-block id="Diagram1" type="diagram"/>'
        xml = f"<p>{left}</p>{block}<p>{right}</p>"
        md = "\n\n".join((left, block, right))
        w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
        a = "http://schemas.openxmlformats.org/drawingml/2006/main"
        r = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
        pr = "http://schemas.openxmlformats.org/package/2006/relationships"
        wp = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"
        for issue in ("repeated-context", "two-images", "external", "revision", "no-left", "success"):
            with self.subTest(issue=issue):
                if issue == "no-left":
                    fake = FakeCLI(block + f"<p>{right}</p>", block + "\n\n" + right)
                else:
                    fake = FakeCLI(xml, md)
                calls = []
                def cli(args, work):
                    calls.append(args)
                    if args[:2] != ["drive", "+export"]:
                        result = fake(args, work)
                        if issue == "revision" and len(calls) == 4:
                            result["document"]["revision_id"] = 6
                        return result
                    self.assertIn("Doc1", args)
                    self.assertIn("--as", args)
                    pic = '<a:blip r:embed="rId1"/>'
                    paragraphs = (f"<w:p><w:r><w:t>{left}</w:t></w:r></w:p>" +
                                  "<w:p><w:r><w:drawing><wp:inline>"+pic*(2 if issue == "two-images" else 1)+
                                  "</wp:inline></w:drawing></w:r></w:p>"+f"<w:p><w:r><w:t>{right}</w:t></w:r></w:p>")
                    mode = ' TargetMode="External"' if issue == "external" else ""
                    with zipfile.ZipFile(work / "document.docx", "w") as z:
                        z.writestr("word/document.xml", f'<w:document xmlns:w="{w}" xmlns:a="{a}" xmlns:r="{r}" xmlns:wp="{wp}"><w:body>'+
                                   paragraphs*(2 if issue == "repeated-context" else 1)+"</w:body></w:document>")
                        z.writestr("word/_rels/document.xml.rels", f'<Relationships xmlns="{pr}"><Relationship '+
                                   f'Id="rId1" Type="{r}/image" Target="media/figure.png"{mode}/></Relationships>')
                        z.writestr("word/media/figure.png", PNG)
                    return {}
                if issue == "success":
                    export_document(URL, self.out, cli)
                    self.assertEqual((self.out / "note.md").read_text(), md.replace(block, "![Diagram](assets/feishu-image-0001.png)"))
                    self.assertEqual((self.out / "assets/feishu-image-0001.png").read_bytes(), PNG)
                else:
                    with self.assertRaises(ExportError):
                        export_document(URL, self.out, cli)
                    self.assertFalse(self.out.exists())

    def test_canvas_follows_real_endpoints_and_ignores_unknown_geometry(self):
        self.assertIsNone(canvas_layout([{"type": "new-shape", "id": "x"}]))
        raw = [NODES[0], {"id": "line", "type": "connector", "connector": {
            "start": {"attached_object": {"id": "a"}}, "end": {"position": {"x": 22, "y": 45}}}}]
        result = canvas_layout(raw)
        self.assertEqual(len(result["nodes"]), 2)
        self.assertEqual(result["edges"][0]["toNode"], result["nodes"][1]["id"])


if __name__ == "__main__":
    unittest.main()
