"""Resolve isolated diagram blocks to internal raster pictures in an official DOCX export."""

from pathlib import PurePosixPath
import re
from xml.etree import ElementTree as ET
import zipfile


class AmbiguousDiagram(ValueError):
    pass


def check(ok):
    if not ok:
        raise AmbiguousDiagram("The Word export could not uniquely identify a legacy diagram.")


def diagram_id(node):
    if node.tag in ("diagram", "flowchart", "uml") or (
            node.tag in ("readonly-block", "block") and node.get("type") in ("diagram", "flowchart", "uml", "21")):
        return node.get("id") or node.get("block-id") or node.get("token", "")
    return None


def normalized(parts):
    return "".join("".join(parts).split())


def contexts(xml_root):
    words = normalized(xml_root.itertext())
    anchors = {}
    for parent in xml_root.iter():
        children = list(parent)
        for i, child in enumerate(children):
            key = diagram_id(child)
            if key is None:
                continue
            check(key and key not in anchors and 0 < i < len(children)-1)
            neighbors = [children[i-1], children[i+1]]
            check(all(re.fullmatch(r"p|h[1-6]", n.tag) for n in neighbors))
            left, right = (normalized(n.itertext()) for n in neighbors)
            check(left and right and len(left + right) >= 10 and words.count(left + right) == 1)
            anchors[key] = (left, right)
    return anchors


W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
A = "{http://schemas.openxmlformats.org/drawingml/2006/main}"
WP = "{http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing}"
R = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
PR = "{http://schemas.openxmlformats.org/package/2006/relationships}"


def zip_bytes(archive, name, limit):
    members = [item for item in archive.infolist() if item.filename == name]
    check(len(members) == 1 and 0 < members[0].file_size <= limit)
    return archive.read(members[0])


def read_xml(archive, name):
    data = zip_bytes(archive, name, 8 * 1024 * 1024)
    check(not re.search(br"<!DOCTYPE|<!ENTITY", data, re.I))
    return ET.fromstring(data)


def extract(path, xml_root, save_picture):
    """Only accept a lone inline image bounded by exact, unique source paragraphs."""
    try:
        anchors = contexts(xml_root)
        with zipfile.ZipFile(path) as archive:
            check(len(archive.infolist()) <= 10000)
            body = read_xml(archive, "word/document.xml").find(W + "body")
            check(body is not None)
            rels = read_xml(archive, "word/_rels/document.xml.rels")
            def text(el):
                return normalized(t.text or "" for t in el.iter(W + "t"))
            paragraphs = list(body)
            words = text(body)
            used = set()
            for key, (left, right) in anchors.items():
                check(words.count(left + right) == 1)
                candidates = [p for i, p in enumerate(paragraphs[1:-1], 1)
                              if all(el.tag == W + "p" for el in paragraphs[i-1:i+2])
                              and text(paragraphs[i-1]) == left and not text(p) and text(paragraphs[i+1]) == right]
                check(len(candidates) == 1)
                paragraph = candidates[0]
                pictures = list(paragraph.iter(A + "blip"))
                inlines = paragraph.findall(".//" + W + "drawing/" + WP + "inline")
                check(len(inlines) == 1 and len(pictures) == 1 and pictures[0] in list(inlines[0].iter(A + "blip")))
                excluded = {"imagedata", "AlternateContent", "anchor", "object", "del", "ins", "moveFrom", "moveTo"}
                check(not any(el.tag.rsplit("}", 1)[-1] in excluded for el in paragraph.iter()))
                rid = pictures[0].get(R + "embed")
                check(rid and not pictures[0].get(R + "link"))
                rel = [entry for entry in rels.findall(PR + "Relationship") if entry.get("Id") == rid]
                check(len(rel) == 1 and rel[0].get("Type") == R[1:-1] + "/image"
                      and rel[0].get("TargetMode", "Internal") == "Internal")
                target = rel[0].get("Target", "")
                check(re.fullmatch(r"media/[A-Za-z0-9_.-]+", target)
                      and PurePosixPath(target).name not in (".", "..") and target not in used)
                used.add(target)
                save_picture(key, zip_bytes(archive, "word/" + target, 32 * 1024 * 1024))
    except (ET.ParseError, zipfile.BadZipFile, ValueError, OSError, RuntimeError, NotImplementedError):
        raise AmbiguousDiagram("The Word export could not uniquely identify a legacy diagram.") from None
