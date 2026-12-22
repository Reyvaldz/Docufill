"""Conservatively remove unused workbook links from an explicitly approved copy."""

from dataclasses import dataclass
import posixpath
import re
from pathlib import Path
from zipfile import BadZipFile, ZipFile

from lxml import etree


WORKBOOK = 'xl/workbook.xml'
WORKBOOK_RELS = 'xl/_rels/workbook.xml.rels'
CONTENT_TYPES = '[Content_Types].xml'
SHEET_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
OFFICE_RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
PACKAGE_RELS = 'http://schemas.openxmlformats.org/package/2006/relationships'
TYPES_NS = 'http://schemas.openxmlformats.org/package/2006/content-types'
EXTERNAL_INDEX = re.compile(r'\[([0-9]+)\]')
DIRECT_EXTERNAL_NAME = re.compile(
    r"^'?\[([1-9][0-9]*)\][^\[\]!]+?!"
    r"(?:\$?[A-Z]{1,3}\$?[1-9][0-9]*(?::\$?[A-Z]{1,3}\$?[1-9][0-9]*)?"
    r"|\$?[1-9][0-9]*:\$?[1-9][0-9]*|\$?[A-Z]{1,3}:\$?[A-Z]{1,3})$",
    re.I,
)
OPAQUE_PART = re.compile(
    r'xl/(?:media/[^/]+\.(?:png|jpe?g|gif|bmp|tiff?|webp|emf|wmf)|printerSettings/printerSettings[0-9]+\.bin)',
    re.I,
)
UNPROVABLE_FORMULA = re.compile(r'\b(?:INDIRECT|EVALUATE|GET\.CELL|GET\.WORKBOOK)\s*\(', re.I)


@dataclass(frozen=True)
class CleanupPlan:
    replacements: dict[str, bytes]
    removed_parts: frozenset[str]

    def write(self, source: Path, destination: Path) -> None:
        with ZipFile(source) as original, ZipFile(destination, 'x') as copy:
            for entry in original.infolist():
                if entry.filename not in self.removed_parts:
                    if entry.filename in self.replacements:
                        data = self.replacements[entry.filename]
                    else:
                        data = original.read(entry)
                    copy.writestr(entry, data)


def _xml(package: ZipFile, member: str) -> etree._Element:
    parser = etree.XMLParser(resolve_entities=False, no_network=True)
    document = etree.fromstring(package.read(member), parser)
    if document.getroottree().docinfo.doctype:
        raise ValueError('Unsupported XML declaration')
    return document


def _link_parts(package: ZipFile, workbook, workbook_rels) -> set[str] | None:
    """Only recognize conventional externalBook links, including their own path relationship."""
    refs = workbook.find(f'{{{SHEET_NS}}}externalReferences')
    if refs is None or not len(refs):
        return None
    relations = {
        relation.get('Id'): relation for relation in workbook_rels
        if relation.tag == f'{{{PACKAGE_RELS}}}Relationship'
        and relation.get('Type') == f'{OFFICE_RELS}/externalLink'
    }
    ids = [ref.get(f'{{{OFFICE_RELS}}}id') for ref in refs if ref.tag == f'{{{SHEET_NS}}}externalReference']
    if len(ids) != len(refs) or len(ids) != len(set(ids)) or set(ids) != relations.keys():
        return None
    parts = set()
    for relation in relations.values():
        target = relation.get('Target', '')
        if relation.get('TargetMode', 'Internal') != 'Internal':
            return None
        normalized = target.lstrip('/') if target.startswith('/') else posixpath.join('xl', target)
        if not re.fullmatch(r'xl/externalLinks/externalLink[0-9]+\.xml', normalized):
            return None
        link = _xml(package, normalized)
        if link.tag != f'{{{SHEET_NS}}}externalLink' or len(link) != 1 or link[0].tag != f'{{{SHEET_NS}}}externalBook':
            return None
        rel_part = f'xl/externalLinks/_rels/{posixpath.basename(normalized)}.rels'
        paths = _xml(package, rel_part)
        if len(paths) != 1 or paths[0].get('Type') != f'{OFFICE_RELS}/externalLinkPath':
            return None
        if paths[0].get('TargetMode') != 'External' or not paths[0].get('Target'):
            return None
        if paths[0].get('Id') != link[0].get(f'{{{OFFICE_RELS}}}id'):
            return None
        parts.update((normalized, rel_part))
    if len(parts) != 2 * len(ids):
        return None
    return parts


def _plan(package: ZipFile) -> CleanupPlan | None:
    entries = package.infolist()
    if len(entries) > 1500 or sum(entry.file_size for entry in entries) > 64 * 1024**2:
        return None
    paths = set()
    for entry in entries:
        name = entry.filename.rstrip('/').casefold()
        if (
            entry.flag_bits & 1
            or entry.file_size > 24 * 1024**2
            or name in paths
            or re.search(r'[\\:\x00-\x1f]', name)
            or any(segment in {'', '.', '..'} for segment in name.split('/'))
        ):
            return None
        paths.add(name)

    workbook = _xml(package, WORKBOOK)
    workbook_rels = _xml(package, WORKBOOK_RELS)
    types = _xml(package, CONTENT_TYPES)
    removed_parts = _link_parts(package, workbook, workbook_rels)
    if not removed_parts:
        return None
    declared = {
        override.get('PartName', '').lstrip('/')
        for override in types
        if override.tag == f'{{{TYPES_NS}}}Override'
        and override.get('ContentType') ==
        'application/vnd.openxmlformats-officedocument.spreadsheetml.externalLink+xml'
    }
    if declared != {part for part in removed_parts if not part.endswith('.rels')}:
        return None
    if {entry.filename for entry in entries if entry.filename.casefold().startswith('xl/externallinks/')
        and not entry.is_dir()} != removed_parts:
        return None

    definitions = workbook.find(f'{{{SHEET_NS}}}definedNames')
    external_names = []
    link_count = len(removed_parts) // 2
    for node in definitions if definitions is not None else []:
        expression = (node.text or '').strip()
        if EXTERNAL_INDEX.search(expression):
            match = DIRECT_EXTERNAL_NAME.fullmatch(expression)
            if (
                node.tag != f'{{{SHEET_NS}}}definedName'
                or match is None or int(match[1]) > link_count
                or not re.fullmatch(r'[A-Za-z_][\w.]{0,254}', node.get('name', ''))
                or node.get('name').casefold().startswith('_xlnm.')
                or 'localSheetId' in node.attrib
            ):
                return None
            external_names.append(node)
    names = '|'.join(re.escape(node.get('name')) for node in external_names)
    named_reference = re.compile(rf'(?<![\w.])(?:{names})(?![\w.])', re.I) if names else None
    external_path = re.compile(r'externalLinks[/\\]|(?:externalLinkPath|externalLink)$', re.I)

    original_xml = {WORKBOOK: workbook, WORKBOOK_RELS: workbook_rels, CONTENT_TYPES: types}
    for node in external_names:
        definitions.remove(node)
    if definitions is not None and not len(definitions):
        workbook.remove(definitions)
    workbook.remove(workbook.find(f'{{{SHEET_NS}}}externalReferences'))
    for relation in list(workbook_rels):
        if relation.get('Type') == f'{OFFICE_RELS}/externalLink':
            workbook_rels.remove(relation)
    for override in list(types):
        if override.get('PartName', '').lstrip('/') in declared:
            types.remove(override)

    for entry in entries:
        part = entry.filename
        if entry.is_dir() or part in removed_parts:
            continue
        if not part.lower().endswith(('.xml', '.rels', '.vml')):
            if not OPAQUE_PART.fullmatch(part):
                return None
            continue
        document = original_xml.get(part)
        if document is None:
            document = _xml(package, part)
        # Scan beyond sheet formulas, including charts, validation, print names and attributes.
        for element in document.iter():
            if not isinstance(element.tag, str):
                continue
            for value in [element.text or '', *element.attrib.values()]:
                if (
                    EXTERNAL_INDEX.search(value)
                    or external_path.search(value)
                    or UNPROVABLE_FORMULA.search(value)
                    or (named_reference is not None and named_reference.search(value))
                ):
                    return None
    return CleanupPlan(
        {part: etree.tostring(document, encoding='UTF-8', xml_declaration=True) for part, document in original_xml.items()},
        frozenset(removed_parts),
    )


def find_stale_workbook_links(path: Path) -> CleanupPlan | None:
    try:
        with ZipFile(path) as package:
            return _plan(package)
    except (BadZipFile, KeyError, OSError, ValueError, RuntimeError, etree.XMLSyntaxError):
        return None
