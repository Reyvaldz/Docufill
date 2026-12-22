"""Analyze and render the supported Word template syntax for IT reports."""

from io import BytesIO
from pathlib import PurePosixPath
import re
from zipfile import ZipFile

from docx.shared import Mm
from docxtpl import DocxTemplate, InlineImage
from jinja2 import StrictUndefined
from jinja2.runtime import LoopContext
from jinja2.sandbox import SandboxedEnvironment
from lxml import etree
from PIL import Image, ImageOps

WORD_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
NS = {'w': WORD_NS}
TOKEN = re.compile(r'{{.*?}}|{%.*?%}|{#.*?#}', re.DOTALL)
KEY = r'[a-zA-Z][a-zA-Z0-9_]{0,63}'
VARIABLE = re.compile(rf'{{{{\s*({KEY}(?:\.{KEY})?)\s*}}}}')
LOOP = re.compile(rf'{{%p\s+for\s+({KEY})\s+in\s+({KEY})\s*%}}')
END_LOOP = re.compile(r'{%p\s+endfor\s*%}')
PART = re.compile(r'word/(?:document|header\d+|footer\d+)\.xml')
NAME_TYPES = {
    'report_title': ('Judul laporan', 'text'),
    'report_number': ('Nomor laporan', 'text'),
    'client_name': ('Nama klien', 'text'),
    'summary': ('Kesimpulan', 'textarea'),
}

MAX_PACKAGE_BYTES = 48 * 1024 * 1024
MAX_IMAGE_PIXELS = 25_000_000
RESERVED_KEYS = {
    'constructor', 'prototype', 'loop', 'hasOwnProperty', 'isPrototypeOf',
    'propertyIsEnumerable', 'toLocaleString', 'toString', 'valueOf',
}
ALLOWED_WORD_FIELDS = {'PAGE', 'NUMPAGES', 'SECTIONPAGES', 'TOC', 'PAGEREF', 'REF'}


class WordEnvironment(SandboxedEnvironment):
    def getattr(self, obj, attribute):
        if isinstance(obj, dict) and attribute in obj:
            return obj[attribute]
        return super().getattr(obj, attribute)

    def is_safe_attribute(self, obj, attr, value):
        return isinstance(obj, LoopContext) and attr == 'index'

    def is_safe_callable(self, obj):
        return False


def paragraph_text(node):
    return ''.join(node.xpath('./w:r/w:t/text()|./w:hyperlink/w:r/w:t/text()', namespaces=NS))


def cell_label(paragraph, key):
    cell = next(paragraph.iterancestors(f'{{{WORD_NS}}}tc'), None)
    if cell is None:
        return ''
    if key.startswith(('photo_', 'caption_')):
        row = cell.getparent()
        column = row.findall('w:tc', NS).index(cell)
        previous = row.getprevious()
        while previous is not None and previous.tag == f'{{{WORD_NS}}}tr':
            cells = previous.findall('w:tc', NS)
            if column < len(cells):
                title = ' '.join(cells[column].xpath('.//w:t/text()', namespaces=NS)).strip()
                if title and not TOKEN.search(title):
                    prefix = 'Foto ' if key.startswith('photo_') else 'Keterangan '
                    return (prefix + title.lower())[:120]
            previous = previous.getprevious()

    previous = cell.getprevious()
    if previous is None or previous.tag != f'{{{WORD_NS}}}tc':
        return ''
    label = ' '.join(previous.xpath('.//w:t/text()', namespaces=NS)).strip()
    return label[:120] if not TOKEN.search(label) else ''


def field_definition(key, section, label):
    default_label, kind = NAME_TYPES.get(key, (key.replace('_', ' ').capitalize(), 'text'))
    if key == 'image' or key.startswith('photo_'):
        kind = 'image'
    elif key.endswith('_date') or key == 'date':
        kind = 'date'
    elif key.endswith('_time'):
        kind = 'text' if key == 'visit_time' else 'time'
    elif key in {'cost', 'quantity', 'count'}:
        kind = 'number'
    elif key in {'issue', 'diagnosis', 'before', 'after', 'action', 'test_result', 'agenda', 'scope', 'next_steps', 'pending_items', 'client_notes'}:
        kind = 'textarea'
    return {'key': key, 'label': label or default_label, 'section': section,
            'kind': kind, 'required': False, 'options': []}


def inspect_template(content):
    parser = etree.XMLParser(resolve_entities=False, no_network=True)
    fields, groups = {}, {}
    with ZipFile(BytesIO(content)) as package:
        members = package.infolist()
        names = {member.filename for member in members}
        if len(members) > 1000 or len(members) != len(names):
            raise ValueError('Paket Word terlalu besar atau memuat bagian duplikat.')
        if sum(member.file_size for member in members) > MAX_PACKAGE_BYTES:
            raise ValueError('Isi paket Word terlalu besar setelah diekstrak.')
        if not {'[Content_Types].xml', 'word/document.xml', '_rels/.rels'} <= names:
            raise ValueError('File bukan dokumen Word yang valid.')
        types = etree.fromstring(package.read('[Content_Types].xml'), parser)
        if not any(entry.get('PartName') == '/word/document.xml' and
                   entry.get('ContentType') == 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'
                   for entry in types):
            raise ValueError('Gunakan dokumen DOCX tanpa macro.')
        for name in names:
            path = PurePosixPath(name)
            lowered = name.lower()
            if path.is_absolute() or '..' in path.parts or '\\' in name or any(
                marker in lowered for marker in ('vbaproject', 'activex/', 'embeddings/', 'customui/')
            ):
                raise ValueError('Paket Word memuat bagian yang tidak didukung.')
            if name.endswith('.xml') and name != '[Content_Types].xml':
                root = etree.fromstring(package.read(name), parser)
                instructions = root.xpath('//w:instrText/text()|//w:fldSimple/@w:instr', namespaces=NS)
                if any(instruction.strip() and instruction.strip().split()[0].upper() not in ALLOWED_WORD_FIELDS
                       for instruction in instructions):
                    raise ValueError('Dokumen memuat field otomatis Word yang tidak didukung.')
                for element in root.iter():
                    raw_values = list(element.attrib.values()) + [element.tail or '']
                    if not PART.fullmatch(name) or element.tag != f'{{{WORD_NS}}}t':
                        raw_values.append(element.text or '')
                    if any(marker in value for value in raw_values for marker in ('{{', '{%', '{#')):
                        raise ValueError('Tag hanya didukung pada teks dokumen, header, atau footer.')
            if name.endswith('.rels'):
                root = etree.fromstring(package.read(name), parser)
                if any(entry.get('TargetMode', '').lower() == 'external' for entry in root):
                    raise ValueError('Hapus tautan eksternal dari template Word sebelum mengunggah.')
        parts = sorted((name for name in names if PART.fullmatch(name)),
                       key=lambda name: (name != 'word/document.xml', name))
        for name in parts:
            root = etree.fromstring(package.read(name), parser)
            section = 'Informasi umum'
            active = None
            for paragraph in root.xpath('.//w:p', namespaces=NS):
                text = paragraph_text(paragraph).strip()
                style = paragraph.xpath('./w:pPr/w:pStyle/@w:val', namespaces=NS)
                if style and style[0] == 'Heading1' and text and not TOKEN.search(text):
                    section = text[:100]
                if any(marker in TOKEN.sub('', text) for marker in ('{{', '{%', '{#', '}}', '%}')):
                    raise ValueError('Setiap tag template harus lengkap dalam satu paragraf.')
                if match := LOOP.fullmatch(text):
                    alias, group_key = match.groups()
                    if active or group_key in groups or RESERVED_KEYS.intersection((alias, group_key)):
                        raise ValueError('Gunakan satu blok perulangan untuk setiap kelompok, tanpa loop bersarang.')
                    groups[group_key] = {'key': group_key, 'label': {
                        'findings': 'Perangkat dan temuan', 'follow_ups': 'Tindak lanjut',
                        'attachments': 'Lampiran',
                    }.get(group_key, group_key.replace('_', ' ').capitalize()), 'fields': {}}
                    active = (alias, group_key)
                    continue
                if END_LOOP.fullmatch(text):
                    if not active:
                        raise ValueError('Tag penutup perulangan tidak memiliki pasangan.')
                    active = None
                    continue
                for token in TOKEN.findall(text):
                    variable = VARIABLE.fullmatch(token)
                    if not variable:
                        raise ValueError('Gunakan placeholder sederhana atau tag perulangan paragraf Word.')
                    expression = variable[1]
                    prefix, _, child = expression.partition('.')
                    if child:
                        if active and expression == 'loop.index':
                            continue
                        if not active or prefix != active[0]:
                            raise ValueError('Placeholder berulang harus berada di blok perulangannya.')
                        target, key = groups[active[1]]['fields'], child
                    else:
                        target, key = fields, prefix
                    if key in RESERVED_KEYS:
                        raise ValueError('Nama placeholder dicadangkan.')
                    label = cell_label(paragraph, key)
                    if not label:
                        # Use a visible label on a simple label/value line, including split runs.
                        inline = re.fullmatch(r'([^:{}]{1,100}):\s*' + re.escape(token), text)
                        if inline and not key.startswith(('photo_', 'caption_')):
                            label = inline[1].strip()
                    if key not in target:
                        target[key] = field_definition(key, section, label)
                    elif label and target[key]['label'] == field_definition(key, section, '')['label']:
                        target[key]['label'] = label
            if active:
                raise ValueError('Tambahkan tag penutup untuk perulangan yang masih terbuka.')
    if fields.keys() & groups.keys() or any(not group['fields'] for group in groups.values()):
        raise ValueError('Nama field dan kelompok harus berbeda, dan setiap kelompok harus memiliki field.')
    if not fields and not groups:
        raise ValueError('Tidak ditemukan placeholder Word.')
    for group in groups.values():
        group['fields'] = list(group['fields'].values())
    return {'fields': list(fields.values()), 'groups': list(groups.values())}


class NamedInlineImage(InlineImage):
    def __init__(self, template, descriptor, name, *, width, height):
        super().__init__(template, descriptor, width=width, height=height)
        self.name = name

    def _insert_image(self):
        picture = self.tpl.current_rendering_part.new_pic_inline(
            self.image_descriptor, self.width, self.height,
        )
        if self.name:
            picture.docPr.set('name', self.name)
            picture.graphic.graphicData.pic.nvPicPr.cNvPr.set('name', self.name)
        return (
            f'</w:t></w:r><w:r><w:drawing>{picture.xml}</w:drawing></w:r><w:r>'
            '<w:t xml:space="preserve">'
        )


def inline_image(template, photo):
    content, filename = photo
    name = PurePosixPath(filename.replace('\\', '/')).name
    name = re.sub(r'[\x00-\x1f]', '', name)[:255]
    with Image.open(BytesIO(content)) as original:
        if original.format not in {'JPEG', 'PNG', 'WEBP'} or original.width * original.height > MAX_IMAGE_PIXELS:
            raise ValueError('Foto harus berupa JPG, PNG, atau WebP dengan dimensi yang wajar.')
        source = ImageOps.exif_transpose(original).convert('RGBA')
        source.thumbnail((1600, 1600))
        image = Image.new('RGB', source.size, 'white')
        image.paste(source, mask=source.getchannel('A'))
        width, height = image.size
        scale = min(60 / width, 75 / height)
        buffer = BytesIO()
        image.save(buffer, format='JPEG', quality=85, optimize=True)
        buffer.seek(0)
    return NamedInlineImage(template, buffer, name, width=Mm(width * scale), height=Mm(height * scale))


def render_template(content, context, photos):
    template = DocxTemplate(BytesIO(content))

    def prepare(values):
        return {key: inline_image(template, photos[value['image']]) if isinstance(value, dict) else value
                for key, value in values.items()}

    prepared = {
        key: [prepare(row) for row in value] if isinstance(value, list) else
        inline_image(template, photos[value['image']]) if isinstance(value, dict) else value
        for key, value in context.items()
    }
    environment = WordEnvironment(undefined=StrictUndefined, autoescape=True)
    template.render(prepared, jinja_env=environment)
    output = BytesIO()
    template.save(output)
    return output.getvalue()
