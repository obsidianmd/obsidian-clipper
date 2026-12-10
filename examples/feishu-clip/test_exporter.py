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
        xml = '<title>Outline</title><pre><code>&lt;whiteboard token="Example"/&gt;</code></pre>' + BOARD + '<img token="Pic1"/>'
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
        warnings = export_document(URL, self.out, cli)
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
        cli = FakeCLI("<p>Example</p>", md)
        export_document(URL, self.out, cli)
        self.assertEqual((self.out / "note.md").read_bytes(), md.encode())

    def test_early_preview_precedes_downloads_and_contains_no_ready_links(self):
        preview = self.out.parent / "preview.md"
        fake = FakeCLI(BOARD, "Before\n"+BOARD+"\nAfter")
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
                fake = FakeCLI(xml if issue != "no-left" else block + f"<p>{right}</p>", md)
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
