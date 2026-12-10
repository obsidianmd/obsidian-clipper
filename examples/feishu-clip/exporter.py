"""Export one authorized Feishu/Lark document with local images and whiteboards."""

import argparse
from dataclasses import dataclass
import hashlib
import html
import json
import math
from pathlib import Path
import re
import os
import subprocess
import sys
import zlib
import tempfile
from urllib.parse import urlsplit
from xml.etree import ElementTree as ET

import legacy_diagrams
import document_body


class ExportError(Exception):
    """Messages of this type can be shown without disclosing document content."""


LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
DOMAIN = re.compile(rf"(?:{LABEL}\.)*(?:feishu\.cn|larksuite\.com)")
TOKEN = re.compile(r"[A-Za-z0-9_-]{1,128}")
MEDIA = {"img", "image", "source", "whiteboard"}
UNSUPPORTED = {"diagram", "flowchart", "uml", "file", "sheet", "bitable", "iframe", "isv", "mindnote",
               "slides", "embed", "video", "audio", "synced_block", "synced_reference", "vc-transcribe-tab",
               "excerpt", "unsupported", "readonly-block", "unknown"}
MEDIA_TAG = re.compile(r"<(?:" + "|".join(sorted(MEDIA | UNSUPPORTED)) + r")\b", re.I)
IMAGE_LINK = re.compile(r"(!\[(?:\\.|[^\[\]\\])*\])\((https://[^\s<>()]+)\)")
FENCE = re.compile(r"^ {0,3}(`{3,}|~{3,})(.*)$")
MAX_DOCUMENT = 8 * 1024 * 1024
MAX_FILE = 32 * 1024 * 1024
MAX_EXPORT = 128 * 1024 * 1024


def require(ok, message):
    if not ok:
        raise ExportError(message)


def document_url(value):
    message = "Expected a Feishu or Lark HTTPS document URL."
    require(isinstance(value, str) and value.isascii() and not re.search(r"[\x00-\x20\x7f\\]", value), message)
    try:
        url = urlsplit(value)
    except ValueError:
        raise ExportError(message) from None
    host = url.netloc.lower()
    require(url.scheme == "https" and DOMAIN.fullmatch(host)
            and re.fullmatch(r"/(?:wiki|docx|docs)/[A-Za-z0-9]{1,128}/?", url.path), message)
    return "https://" + host + url.path.rstrip("/")


def lark(args, work):
    try:
        result = subprocess.run(["lark-cli", *args], cwd=work, capture_output=True, timeout=90, check=True)
        if "--output" in args or "--output-dir" in args:
            return {}
        require(len(result.stdout) <= 2 * MAX_DOCUMENT, "Document exceeds the supported size.")
        envelope = json.loads(result.stdout)
        require(isinstance(envelope, dict) and envelope.get("ok") is True
                and isinstance(envelope.get("data"), dict), "The CLI did not return document data.")
        return envelope["data"]
    except (OSError, subprocess.SubprocessError, ValueError):
        raise ExportError("The read-only Lark CLI request failed. Check access and authentication.") from None


def fetch(url, fmt, revision, cli, work):
    args = ["docs", "+fetch", "--doc", url, "--doc-format", fmt, "--scope", "full", "--detail", "full", "--as", "user"]
    if revision:
        args.extend(["--revision-id", revision])
    response = cli(args, work)
    doc = response.get("document") if isinstance(response, dict) else None
    require(isinstance(doc, dict) and isinstance(doc.get("content"), str) and doc["content"].strip()
            and len(doc["content"].encode()) <= MAX_DOCUMENT, "Missing or oversized document data.")
    return doc


@dataclass(frozen=True)
class Media:
    kind: str
    token: str


def media_ref(node):
    if legacy_diagrams.diagram_id(node) is not None:
        key = legacy_diagrams.diagram_id(node)
        require(TOKEN.fullmatch(key) and not list(node) and not (node.text or "").strip(),
                "Unsupported legacy diagram identifier.")
        return Media("diagram", key)
    kind = "board" if node.tag == "whiteboard" else "image"
    token = node.get("token") or node.get("src") or ""
    require(TOKEN.fullmatch(token) and not list(node) and not (node.text or "").strip()
            and (node.tag != "source" or node.get("mime", "").startswith("image/")),
            "Unsupported media representation.")
    return Media(kind, token)


def authorized_media(xml):
    require(not re.search(r"<!DOCTYPE|<!ENTITY", xml, re.I), "Unsupported document XML.")
    try:
        root = ET.fromstring("<root>" + xml + "</root>")
    except ET.ParseError:
        raise ExportError("Could not read the document structure.") from None
    result = []

    def visit(node):
        if node.tag in ("pre", "code"):
            return
        if node.tag == "fragment":
            require(node.get("scope") == "full", "The CLI returned a document excerpt.")
        if node.tag in MEDIA or legacy_diagrams.diagram_id(node) is not None:
            result.append(media_ref(node))
            return
        kind = node.get("block-type") or node.get("block_type") or node.get("data-block-type")
        require(node.tag not in UNSUPPORTED and node.tag != "block" and kind not in ("21", "diagram")
                and not (node.tag == "view" and not len(node)), "Document contains unsupported embedded media.")
        for child in node:
            visit(child)

    visit(root)
    return root, result


def markdown_slot(line):
    """Accept only standalone, unambiguous CLI representations. Preserve existing alt text."""
    image = IMAGE_LINK.fullmatch(line)
    if image:
        url = urlsplit(image[2])
        match = re.fullmatch(r"/(?:file/([A-Za-z0-9_-]+)|open-apis/drive/v1/medias/([A-Za-z0-9_-]+)/download)", url.path)
        require(url.netloc in ("feishu.cn", "larksuite.com", "open.feishu.cn", "open.larksuite.com")
                and match and not url.query and not url.fragment, "Unsupported image link.")
        token = match[1] or match[2]
        require(TOKEN.fullmatch(token), "Unsupported media identifier.")
        return Media("image", token), image[1]
    if line.startswith("<") and (MEDIA_TAG.match(line) or re.match(r"<block\b", line)):
        try:
            node = ET.fromstring(line)
        except ET.ParseError:
            raise ExportError("Unsupported media markup.") from None
        require(node.tag in MEDIA or legacy_diagrams.diagram_id(node) is not None, "Document contains unsupported embedded media.")
        media = media_ref(node)
        alt = node.get("caption") or node.get("alt") or {"board": "Whiteboard", "image": "Image", "diagram": "Diagram"}[media.kind]
        require(not re.search(r"[\r\n]", alt), "Unsupported image caption.")
        escaped = alt.replace("\\", "\\\\").replace("[", "\\[").replace("]", "\\]")
        return media, "![" + escaped + "]"
    return None


def media_slots(markdown, authorized):
    slots = {}
    fence = ""
    in_comment = False
    for i, raw in enumerate(markdown.splitlines(keepends=True)):
        line = raw.rstrip("\r\n")
        # A container prefix belongs to Markdown; this example does not rewrite nested media.
        mark = FENCE.match(line)
        if fence:
            if mark and mark[1].startswith(fence) and not mark[2].strip():
                fence = ""
            continue
        if in_comment:
            in_comment = "-->" not in line
            continue
        if line.lstrip().startswith("<!--"):
            in_comment = "-->" not in line
            continue
        if mark:
            fence = mark[1]
            continue
        if line.startswith(("    ", "\t")):
            continue
        slot = markdown_slot(line.strip())
        if slot:
            slots[i] = slot
        else:
            # A literal inline code span can show an example of the converter's own syntax.
            plain = re.sub(r"(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)", "", line)
            require(not MEDIA_TAG.search(plain) and not re.search(r"(?<!\\)!\[", plain),
                    "Inline or nested media are not supported.")
    require([slot[0] for slot in slots.values()] == authorized,
            "The ordered media in Markdown did not match the authorized document revision.")
    return slots


def coordinate(value):
    return type(value) in (float, int) and -10**8 < value < 10**8 and math.isfinite(value)


def canvas_layout(raw):
    """Project editable geometry; retain the original JSON and raster for full fidelity."""
    def key(kind, identity):
        return hashlib.sha256(f"{kind}:{identity}".encode()).hexdigest()[:16]

    nodes, edges, targets, anchors = [], [], {}, {}
    ids = [n.get("id") for n in raw if isinstance(n, dict)]
    if len(ids) != len(raw) or not all(isinstance(v, str) and v for v in ids) or len(set(ids)) != len(ids):
        return None
    for node in sorted(raw, key=lambda n: n["z_index"] if coordinate(n.get("z_index")) else 0):
        kind = node.get("type")
        if kind not in ("text_shape", "basic_shape", "composite_shape", "group", "image"):
            continue
        if not all(coordinate(node.get(k)) for k in ("x", "y", "width", "height")):
            continue
        card = {k: round(2 * node[k]) for k in ("x", "y", "width", "height")}
        card["id"] = targets[node["id"]] = key("node", node["id"])
        text = node.get("text")
        text = text.get("text") if isinstance(text, dict) else None
        if isinstance(text, str) and text.strip():
            card.update(type="text", text=html.escape(text, quote=False).replace("![", "!\\["))
        else:
            card["type"] = "group"
            if kind == "image":
                card["label"] = "Image (see preview)"
        card["width"] = max(64 if card["type"] == "text" else 2, card["width"])
        card["height"] = max(52 if card["type"] == "text" else 2, card["height"])
        style = node.get("style")
        color = style.get("fill_color") if isinstance(style, dict) else None
        if isinstance(color, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", color):
            card["color"] = color
        nodes.append(card)
    if not nodes:
        return None

    def endpoint(end):
        attached = end.get("attached_object")
        if isinstance(attached, dict) and isinstance(attached.get("id"), str) and attached["id"] in targets:
            return targets[attached["id"]], attached.get("side")
        pos = end.get("position")
        if not isinstance(pos, dict) or not all(coordinate(pos.get(axis)) for axis in ("x", "y")):
            return None
        x, y = round(2 * pos["x"]), round(2 * pos["y"])
        if (x, y) not in anchors:
            ident = anchors[x, y] = key("point", f"{x},{y}")
            nodes.append(dict(id=ident, type="group", x=x-1, y=y-1, width=2, height=2))
        return anchors[x, y], None

    for node in raw:
        line = node.get("connector")
        if node.get("type") != "connector" or not isinstance(line, dict):
            continue
        start, end = line.get("start"), line.get("end")
        if not isinstance(start, dict) or not isinstance(end, dict):
            continue
        a, b = endpoint(start), endpoint(end)
        if not a or not b:
            continue
        edge = {"id": key("edge", node["id"]), "fromNode": a[0], "toNode": b[0]}
        for prefix, point, side in (("from", start, a[1]), ("to", end, b[1])):
            if side in ("top", "bottom", "left", "right"):
                edge[prefix + "Side"] = side
            edge[prefix + "End"] = "arrow" if point.get("arrow_style") not in (None, "none") else "none"
        label = node.get("text")
        if isinstance(label, dict) and isinstance(label.get("text"), str):
            edge["label"] = label["text"]
        edges.append(edge)
    return {"nodes": nodes, "edges": edges}


def exported_file(cli, args, work, filename):
    with tempfile.TemporaryDirectory(dir=work) as temp:
        folder = Path(temp)
        cli([*args, "--as", "user", "--output", filename], folder)
        files = list(folder.iterdir())
        require(len(files) == 1 and not files[0].is_symlink() and files[0].is_file()
                and 0 < files[0].stat().st_size <= MAX_FILE, "Missing or oversized media export.")
        return files[0].read_bytes()


def picture_type(data):
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        offset, has_image = 8, False
        while offset + 12 <= len(data):
            size = int.from_bytes(data[offset:offset + 4], "big")
            kind = data[offset + 4:offset + 8]
            end = offset + 8 + size
            require(end + 4 <= len(data) and zlib.crc32(data[offset + 4:end]) ==
                    int.from_bytes(data[end:end + 4], "big"), "Incomplete PNG export.")
            if offset == 8:
                require(kind == b"IHDR" and size == 13 and all(int.from_bytes(data[i:i + 4], "big")
                        for i in (16, 20)), "Invalid PNG header.")
            has_image |= kind == b"IDAT" and size > 0
            offset = end + 4
            if kind == b"IEND":
                require(size == 0 and has_image and offset == len(data), "Incomplete PNG export.")
                return "png"
        raise ExportError("Incomplete PNG export.")
    if data.startswith(b"\xff\xd8\xff") and data.rstrip(b"\0\r\n").endswith(b"\xff\xd9"):
        return "jpg"
    if data[:6] in (b"GIF87a", b"GIF89a") and data.endswith(b";"):
        return "gif"
    if (data[:4] == b"RIFF" and data[8:12] == b"WEBP" and data[12:16] in (b"VP8 ", b"VP8L", b"VP8X")
            and int.from_bytes(data[4:8], "little") + 8 == len(data)):
        return "webp"
    raise ExportError("The media export was not a supported image.")


def write_board_sources(cli, args, work, assets, stem, warnings):
    try:
        raw = exported_file(cli, [*args, "--output-type", "raw"], work, "nodes.json")
        obj = json.loads(raw)
        nodes = obj.get("nodes") if isinstance(obj, dict) else None
        require(isinstance(nodes, list), "Board nodes unavailable.")
    except (ExportError, ValueError, RecursionError):
        warnings.append("A whiteboard preview was saved without editable nodes.")
        return []
    (assets / (stem + ".json")).write_bytes(raw)
    layout = canvas_layout(nodes)
    links = []
    if layout:
        (assets / (stem + ".canvas")).write_bytes(json.dumps(layout, ensure_ascii=False).encode())
        links.append(f"[Edit layout](assets/{stem}.canvas)")
    else:
        warnings.append("Some board geometry could not be projected into an editable layout.")
    links.append(f"[Original nodes](assets/{stem}.json)")
    return links


def publish_text_preview(path, lines, slots):
    texts = list(lines)
    for index, (media, _) in slots.items():
        line = lines[index]
        ending = line[len(line.rstrip("\r\n")):]
        name = {"board": "Whiteboard", "image": "Image", "diagram": "Diagram"}[media.kind]
        texts[index] = f"[{name} preview pending]" + ending
    # The caller supplies an unused path in its private directory. Link a complete file
    # into place without clobbering an existing file, then signal the waiting reader.
    with tempfile.TemporaryDirectory(dir=path.parent) as temp:
        source = Path(temp) / "preview"
        source.write_bytes("".join(texts).encode())
        os.link(source, path)
    print("FEISHU_CLIP_PREVIEW_READY", flush=True)


def export_document(url, output, cli=lark, preview=None):
    url = document_url(url)
    require(not output.exists() and not output.is_symlink(), "Choose a new output directory.")
    if preview is not None:
        require(not preview.exists() and not preview.is_symlink() and preview != output and output not in preview.parents,
                "Choose an unused preview path outside the export directory.")
    warnings = []
    with tempfile.TemporaryDirectory(dir=output.parent) as temp:
        work = Path(temp)
        xml = fetch(url, "xml", None, cli, work)
        rev, ident = str(xml.get("revision_id", "")), xml.get("document_id")
        require(re.fullmatch(r"[1-9][0-9]{0,17}", rev) and isinstance(ident, str) and TOKEN.fullmatch(ident),
                "The document revision could not be identified.")
        root, authorized = authorized_media(xml["content"])
        doc = fetch(url, "markdown", rev, cli, work)
        require(str(doc.get("revision_id")) == rev and doc.get("document_id") == ident,
                "The document changed during export.")
        markdown = doc["content"]
        slots = media_slots(markdown, authorized)
        try:
            document_body.verify_body(root, markdown, slots)
        except (document_body.BodyMismatch, ET.ParseError, RecursionError, ValueError):
            raise ExportError("The Markdown body did not match the complete Feishu document.") from None
        lines = markdown.splitlines(keepends=True)
        assets = work / "assets"
        assets.mkdir()
        size = 0
        original_names = set(re.findall(r"assets/(feishu-(?:board|image)-[0-9]+)\.", markdown))
        names = [f"feishu-{'board' if media.kind == 'board' else 'image'}-{ordinal:04d}"
                 for ordinal, (media, _) in enumerate(slots.values(), 1)]
        require(not original_names.intersection(names), "An original link collides with a local asset name.")
        if preview is not None:
            publish_text_preview(preview, lines, slots)

        diagram_names = {}
        if any(media.kind == "diagram" for media in authorized):
            cli(["drive", "+export", "--as", "user", "--token", ident, "--doc-type", "docx",
                 "--file-extension", "docx", "--file-name", "document.docx", "--output-dir", "."], work)
            docx = work / "document.docx"
            require(not docx.is_symlink() and docx.is_file() and docx.stat().st_size <= MAX_EXPORT,
                    "The CLI did not produce a supported Word export.")
            current = fetch(url, "xml", None, cli, work)
            require(current["content"] == xml["content"] and current.get("document_id") == ident
                    and str(current.get("revision_id")) == rev, "The document changed during diagram export.")
            stems = {media.token: stem for stem, (media, _) in zip(names, slots.values()) if media.kind == "diagram"}

            def save_diagram(key, data):
                nonlocal size
                size += len(data)
                require(size <= MAX_EXPORT, "Document media exceed the supported size.")
                name = stems[key] + "." + picture_type(data)
                (assets / name).write_bytes(data)
                diagram_names[key] = name

            try:
                legacy_diagrams.extract(docx, root, save_diagram)
            except legacy_diagrams.AmbiguousDiagram as exc:
                raise ExportError(str(exc)) from None
        for stem, (index, (media, alt)) in zip(names, slots.items()):
            board = media.kind == "board"
            if media.kind == "diagram":
                name, links = diagram_names[media.token], []
            else:
                args = (["whiteboard", "+export", "--whiteboard-token", media.token] if board else
                        ["docs", "+media-download", "--token", media.token])
                data = exported_file(cli, args + (["--output-type", "preview"] if board else []), work, "preview")
                name = stem + "." + picture_type(data)
                (assets / name).write_bytes(data)
                links = write_board_sources(cli, args, work, assets, stem, warnings) if board else []
                size += sum(p.stat().st_size for p in assets.glob(stem + ".*"))
                require(size <= MAX_EXPORT, "Document media exceed the supported size.")
            raw = lines[index]
            ending = raw[len(raw.rstrip("\r\n")):]
            newline = ending or "\n"
            indent = raw[:len(raw) - len(raw.lstrip(" "))]
            lines[index] = indent + f"{alt}(assets/{name})" + (newline * 2 + " · ".join(links) if links else "") + ending
        (work / "note.md").write_bytes("".join(lines).encode("utf-8"))
        # Reserve a new directory exclusively. Only a completely built export gets a note.md.
        output.mkdir(mode=0o700)
        try:
            (work / "assets").rename(output / "assets")
            os.link(work / "note.md", output / "note.md")
        except OSError:
            # The caller owns this new private directory. Leave any already moved files
            # for inspection, and never remove files another process may have created.
            raise ExportError("Could not publish the new output directory.") from None
    return warnings


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("document")
    parser.add_argument("output", type=Path)
    parser.add_argument("--preview", type=Path, help="unused file for an early text-only preview")
    args = parser.parse_args()
    try:
        for warning in export_document(args.document, args.output, preview=args.preview):
            print(warning, file=sys.stderr)
    except ExportError as exc:
        print(str(exc), file=sys.stderr)
        return 1
    except (OSError, ValueError, TypeError, RecursionError):
        print("The export could not be completed.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
