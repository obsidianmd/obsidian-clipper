"""Check the CLI Markdown against the ordered blocks of its independent XML representation."""

import html
import re
import string
from xml.etree import ElementTree as ET


class BodyMismatch(ValueError):
    pass


def check(condition):
    if not condition:
        raise BodyMismatch("The Markdown body could not be matched to the complete document structure.")


class Inline:
    """Read syntax only where the XML identifies its meaning. Never discard arbitrary punctuation."""

    def __init__(self, markdown):
        self.text = markdown
        self.pos = 0

    def take(self, value):
        if self.text.startswith(value, self.pos):
            self.pos += len(value)
            return True
        return False

    def literal(self, value):
        if not value:
            return
        if self.text.startswith(value, self.pos) and not re.search(r"<[!/A-Za-z]", value):
            self.pos += len(value)
            return
        end = 0
        while end < len(value):
            if self.text.startswith("&", self.pos):
                entity = ENTITY.match(self.text, self.pos)
                if entity:
                    decoded = html.unescape(entity[0])
                    if decoded != entity[0] and value.startswith(decoded, end):
                        end += len(decoded)
                        self.pos = entity.end()
                        continue
            c = value[end]
            if c in string.punctuation and self.take("\\" + c):
                pass
            elif c == "\n" and any(self.take(x) for x in ("<br />", "<br/>", "<br>", "  \n", "\\\n", "\n")):
                pass
            else:
                check(not (c == "<" and re.match(r"<[!/A-Za-z]", value[end:end+2])) and self.take(c))
            end += 1

    def children(self, node):
        self.literal(node.text)
        i = 0
        while i < len(node):
            child = node[i]
            i += 1
            if child.tag in STYLES:
                # Several adjacent XML rich-text runs may share one Markdown delimiter pair.
                group = [child]
                while i < len(node) and not group[-1].tail and STYLES.get(node[i].tag) == STYLES[child.tag]:
                    group.append(node[i])
                    i += 1
                self.styled(group)
                self.literal(group[-1].tail)
            else:
                self.element(child)
                self.literal(child.tail)

    def styled(self, group):
        tag = group[0].tag
        markers = STYLES[tag]
        opening = next((token for token in markers if self.take(token)), None)
        # Some Markdown versions omit underline and font color.
        check(opening is not None or tag in ("u", "span", "mark"))
        closing = ("</" + opening[1:] if opening.startswith("<") else opening) if opening else None
        for i, child in enumerate(group):
            if i and opening:
                self.take(closing + opening)
            self.children(child)
        check(not closing or self.take(closing))

    def element(self, node):
        tag = node.tag
        if tag == "br":
            self.literal("\n")
        elif tag == "code":
            check(not len(node))
            ticks = TICKS.match(self.text, self.pos)
            check(ticks)
            self.pos = ticks.end()
            value = (node.text or "").replace("\n", " ")
            # A space on either side disambiguates literal backticks in CommonMark.
            check(self.take(value + ticks[0]) or self.take(" " + value + " " + ticks[0]))
        elif tag == "a":
            href = node.get("href")
            check(isinstance(href, str) and href)
            if not self.take("["):
                check(not len(node) and node.text == href)
                wrapped = self.take("<")
                self.literal(href)
                check(not wrapped or self.take(">"))
                return
            self.children(node)
            check(self.take("]("))
            wrapped = self.take("<")
            self.literal(href)
            check(not wrapped or self.take(">"))
            check(self.take(")"))
        else:
            check(False)


ENTITY = re.compile(r"&(?:#[0-9]{1,8}|#x[0-9a-fA-F]{1,8}|[a-zA-Z][a-zA-Z0-9]{1,31});")
TICKS = re.compile(r"`+")
STYLES = {
    "b": ("**", "__", "<b>", "<strong>"), "strong": ("**", "__", "<b>", "<strong>"),
    "i": ("*", "_", "<i>", "<em>"), "em": ("*", "_", "<i>", "<em>"),
    "s": ("~~", "<s>", "<del>"), "del": ("~~", "<s>", "<del>"),
    "u": ("<u>",), "mark": ("==", "<mark>"), "span": ("<span>",),
}
FENCE = re.compile(r" {0,3}(`{3,}|~{3,})([^\n]*)")
WRAPPERS = {"root", "doc", "document", "body", "section", "fragment", "view", "grid", "column"}


def only_children(node):
    check(not (node.text or "").strip() and all(not (c.tail or "").strip() for c in node))


def check_inline(line, node):
    reader = Inline(line)
    reader.children(node)
    check(reader.pos == len(line))


def cell_nodes(node):
    if any(c.tag == "p" for c in node):
        only_children(node)
        check(all(c.tag == "p" for c in node))
        paragraphs = [p for p in node if len(p) or (p.text or "").strip()]
        return paragraphs or list(node[:1])
    return [node]


def cells(line):
    text = line.strip()
    if text.startswith("|"):
        text = text[1:]
    if text.endswith("|") and not text.endswith("\\|"):
        text = text[:-1]
    # In a GFM table, an escaped pipe belongs to its cell even inside code spans.
    return [c.strip() for c in re.split(r"(?<!\\)\|", text)]


class Document:
    def __init__(self, markdown, media_slots):
        self.lines = markdown.replace("\r\n", "\n").replace("\r", "\n").split("\n")
        self.media_slots = media_slots
        self.i = 0
        self.has_body = False

    def line(self, quote=0, blanks=False):
        while self.i < len(self.lines):
            line = self.lines[self.i]
            self.i += 1
            if not blanks and not line.strip():
                continue
            for _ in range(quote):
                prefix = re.match(r" {0,3}> ?", line)
                check(prefix)
                line = line[prefix.end():]
            if not blanks and not line.strip():
                continue
            return line
        check(False)

    def block(self, node, quote=0):
        tag = node.tag
        if tag in WRAPPERS:
            only_children(node)
            for child in node:
                self.block(child, quote)
        elif tag in ("p", "title") or re.fullmatch(r"h[1-6]", tag):
            if not "".join(node.itertext()).strip() and not any(c.tag == "br" for c in node.iter()):
                # Empty paragraphs are omitted; non-text children could hold a media block.
                if len(node):
                    only_children(node)
                    for child in node:
                        self.block(child, quote)
                return
            line = self.line(quote)
            if tag != "title":
                self.has_body = True
            if tag != "p":
                level = 1 if tag == "title" else int(tag[1])
                heading = re.fullmatch(r" {0,3}(#{1,6})[ \t]+(.*)", line)
                check(heading and len(heading[1]) == level)
                line = heading[2]
            count = sum((t or "").count("\n") for t in node.itertext()) + sum(c.tag == "br" for c in node.iter())
            if count:
                # HTML hard breaks can be inline. Consume additional physical lines only as needed.
                count -= len(re.findall(r"<br ?/?>", line))
                for _ in range(max(count, 0)):
                    line += "\n" + self.line(quote, blanks=True)
            check_inline(line, node)
        elif tag in ("quote", "blockquote"):
            if any(c.tag in ("p", "blockquote", "quote", "pre", "ul", "ol") for c in node):
                only_children(node)
                for child in node:
                    self.block(child, quote + 1)
            else:
                check_inline(self.line(quote + 1), node)
                self.has_body |= bool("".join(node.itertext()).strip())
        elif tag == "callout":
            only_children(node)
            line = self.line(quote)
            check(re.fullmatch(r'<callout(?: emoji="[^"<>]*")?>', line))
            start = ET.fromstring(line + "</callout>")
            check(start.get("emoji", "") == node.get("emoji", ""))
            for child in node:
                self.block(child, quote)
            check(self.line(quote) == "</callout>")
        elif tag in ("ul", "ol"):
            self.items(node, quote)
            self.has_body |= bool("".join(node.itertext()).strip())
        elif tag == "table":
            self.table(node, quote)
            self.has_body |= bool("".join(node.itertext()).strip())
        elif tag == "pre":
            only_children(node)
            check(len(node) == 1 and node[0].tag == "code" and not len(node[0]))
            opening = FENCE.fullmatch(self.line(quote))
            check(opening)
            lang = node.get("lang") or node[0].get("lang") or node[0].get("class", "").removeprefix("language-")
            check(opening[2].strip().casefold() == lang.casefold())
            close = re.compile(r" {0,3}" + opening[1][0] + "{" + str(len(opening[1])) + r",}[ \t]*")
            content = []
            while True:
                line = self.line(quote, blanks=True)
                if close.fullmatch(line):
                    break
                content.append(line)
            body = "\n".join(content)
            check((node[0].text or "") in (body, body + "\n"))
            self.has_body |= bool(body.strip())
        elif tag == "hr":
            check(re.fullmatch(r" {0,3}(?:-\s*){3,}| {0,3}(?:\*\s*){3,}| {0,3}(?:_\s*){3,}", self.line(quote)))
        else:
            # media_slots was checked separately against the complete XML media identity sequence.
            check(tag in ("img", "image", "source", "whiteboard", "diagram", "flowchart", "uml", "block", "readonly-block"))
            self.line(quote)
            check(self.i - 1 in self.media_slots)
            self.has_body = True
            slot = self.media_slots[self.i - 1]
            labels = {v for v in (node.get("caption"), node.get("alt")) if v}
            if labels:
                displayed = slot[1][2:-1]
                check(any(displayed == v.replace("\\", "\\\\").replace("[", "\\[").replace("]", "\\]") for v in labels))
            else:
                check(slot[1] in ("![]", "![Image]", "![Whiteboard]", "![Diagram]"))

    def items(self, node, quote, parent_indent=-1):
        only_children(node)
        indent = None
        for index, item in enumerate(node, int(node.get("start", "1"))):
            check(item.tag == "li")
            marker = re.fullmatch(r"( *)([-+*]|[0-9]+[.)])[ \t]+(.*)", self.line(quote))
            check(marker and len(marker[1]) > parent_indent)
            if indent is None:
                indent = len(marker[1])
            check(len(marker[1]) == indent)
            if node.tag == "ol":
                expected = item.get("seq-marker", str(index) + ".").strip()
                check(marker[2] == expected)
            else:
                check(marker[2] in ("+", "*", "-"))
            nested = [c for c in item if c.tag in ("ol", "ul")]
            content = [c for c in item if c.tag not in ("ol", "ul")]
            if nested and not any(c.tag == "p" for c in content):
                check(list(item) == content + nested and all(not (c.tail or "").strip() for c in nested))
                label = ET.Element("li")
                label.text = item.text
                label.extend(content)
                check_inline(marker[3], label)
                for group in nested:
                    self.items(group, quote, indent)
            elif any(c.tag == "p" for c in content):
                only_children(item)
                check(list(item) == content + nested and all(c.tag == "p" for c in content))
                check_inline(marker[3], content[0])
                for para in content[1:]:
                    check_inline(self.line(quote).lstrip(" "), para)
                for group in nested:
                    self.items(group, quote, indent)
            else:
                check_inline(marker[3], item)

    def table(self, table, quote):
        only_children(table)
        rows = []
        for child in table:
            if child.tag == "colgroup":
                only_children(child)
                check(all(c.tag == "col" and not len(c) and not (c.text or "").strip() for c in child))
            elif child.tag in ("thead", "tbody"):
                only_children(child)
                rows.extend(child)
            else:
                rows.append(child)
        check(rows)
        width = len(rows[0])
        for index, row in enumerate(rows):
            only_children(row)
            check(row.tag == "tr" and width > 0 and len(row) == width)
            values = cells(self.line(quote))
            check(len(values) == width)
            for cell, value in zip(row, values):
                check(cell.tag in ("td", "th") and cell.get("rowspan", "1") == cell.get("colspan", "1") == "1")
                paras = cell_nodes(cell)
                pieces = re.split(r"<br ?/?>", value) if len(paras) > 1 else [value]
                check(len(paras) == len(pieces))
                for part, para in zip(pieces, paras):
                    check_inline(part, para)
            if index == 0:
                rule = cells(self.line(quote))
                check(len(rule) == width and all(re.fullmatch(r":?-+:?", s) for s in rule))


def verify_body(root, markdown, slots):
    doc = Document(markdown, slots)
    doc.block(root)
    check(doc.has_body and not any(line.strip() for line in doc.lines[doc.i:]))
