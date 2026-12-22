"""Accept standard Excel workbook links without resolving their targets."""

import posixpath
import re
from zipfile import ZipFile
from urllib.parse import unquote, urlsplit

from lxml import etree


WORKBOOK = 'xl/workbook.xml'
WORKBOOK_RELS = 'xl/_rels/workbook.xml.rels'
CONTENT_TYPES = '[Content_Types].xml'
SHEET_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
OFFICE_RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
PACKAGE_RELS = 'http://schemas.openxmlformats.org/package/2006/relationships'
TYPES_NS = 'http://schemas.openxmlformats.org/package/2006/content-types'
LINK_ERROR = 'Tautan workbook lain memakai struktur yang tidak didukung.'
ACTIVE_LINK_ERROR = 'Template menggunakan tautan DDE atau objek tertaut (OLE). Jenis tautan ini tidak didukung.'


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
    link_relations = [
        relation for relation in workbook_rels
        if relation.tag == f'{{{PACKAGE_RELS}}}Relationship'
        and relation.get('Type') == f'{OFFICE_RELS}/externalLink'
    ]
    relations = {relation.get('Id'): relation for relation in link_relations}
    if len(relations) != len(link_relations):
        return None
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
        if link.find(f'{{{SHEET_NS}}}ddeLink') is not None or link.find(f'{{{SHEET_NS}}}oleLink') is not None:
            raise ValueError(ACTIVE_LINK_ERROR)
        if link.tag != f'{{{SHEET_NS}}}externalLink' or len(link) != 1 or link[0].tag != f'{{{SHEET_NS}}}externalBook':
            return None
        rel_part = f'xl/externalLinks/_rels/{posixpath.basename(normalized)}.rels'
        paths = _xml(package, rel_part)
        if len(paths) != 1 or paths[0].get('Type') != f'{OFFICE_RELS}/externalLinkPath':
            return None
        if paths[0].tag != f'{{{PACKAGE_RELS}}}Relationship' or paths[0].get('TargetMode') != 'External':
            return None
        target_path = unquote(paths[0].get('Target', ''))
        address = urlsplit(target_path)
        if address.scheme not in {'', 'file', 'https', 'http'} or not re.search(
            r'\.(?:xlsx|xlsm|xlsb|xls)$', address.path, re.I,
        ):
            raise ValueError('Tautan tersebut tidak mengarah ke file workbook Excel yang didukung.')
        if paths[0].get('Id') != link[0].get(f'{{{OFFICE_RELS}}}id'):
            return None
        parts.update((normalized, rel_part))
    if len(parts) != 2 * len(ids):
        return None
    return parts


def validate_workbook_links(package: ZipFile, workbook=None, workbook_rels=None) -> set[str]:
    """Return the checked link parts. Relationships are read as package data only."""
    members = {
        entry.filename for entry in package.infolist()
        if not entry.is_dir() and entry.filename.casefold().startswith('xl/externallinks/')
    }
    try:
        workbook = _xml(package, WORKBOOK) if workbook is None else workbook
        workbook_rels = _xml(package, WORKBOOK_RELS) if workbook_rels is None else workbook_rels
        refs = workbook.find(f'{{{SHEET_NS}}}externalReferences')
        if not members and refs is None:
            return set()
        parts = _link_parts(package, workbook, workbook_rels)
    except (KeyError, etree.XMLSyntaxError) as error:
        raise ValueError(LINK_ERROR) from error
    if not parts or parts != members:
        raise ValueError(LINK_ERROR)
    return parts
