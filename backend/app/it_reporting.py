"""IT Reporting endpoints and additive SQLite tables."""

from datetime import date, time
from decimal import Decimal, InvalidOperation
from hashlib import sha256
import json
import re
from typing import Annotated
from uuid import uuid4
from zipfile import BadZipFile

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import Response
from jinja2 import TemplateError
from lxml import etree
from PIL import Image
from pydantic import BaseModel, Field
from sqlalchemy import JSON, LargeBinary, String, select
from sqlalchemy.orm import Mapped, Session, mapped_column

from .config import MAX_UPLOAD_BYTES
from .database import Base, SessionLocal
from .it_word import inspect_template, render_template

router = APIRouter(prefix='/api/it-reporting', tags=['IT Reporting'])
WORD_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
KINDS = {'text', 'textarea', 'number', 'date', 'time', 'select', 'radio', 'checkbox', 'multiselect', 'image'}
MAX_PHOTO_BYTES = 3 * 1024 * 1024
MAX_PHOTOS_BYTES = 9 * 1024 * 1024


class WordMaster(Base):
    __tablename__ = 'it_word_masters'

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    owner: Mapped[str] = mapped_column(String(64), index=True)
    name: Mapped[str] = mapped_column(String(120))
    category: Mapped[str] = mapped_column(String(80))
    definition: Mapped[dict] = mapped_column(JSON)
    content: Mapped[bytes] = mapped_column(LargeBinary)


class FieldMapping(BaseModel):
    key: str
    label: str = Field(min_length=1, max_length=120)
    section: str = Field(min_length=1, max_length=100)
    kind: str
    required: bool
    hidden: bool = False
    options: list[Annotated[str, Field(min_length=1, max_length=120)]] = Field(max_length=50)


class GroupMapping(BaseModel):
    key: str
    label: str = Field(min_length=1, max_length=120)
    fields: list[FieldMapping]
    hidden: bool = False


class MasterMapping(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    category: str = Field(min_length=1, max_length=80)
    fields: list[FieldMapping]
    groups: list[GroupMapping]


def database_session():
    with SessionLocal() as session:
        yield session


def workspace_owner(key: Annotated[str, Header(alias='X-IT-Workspace')]):
    if not re.fullmatch(r'[a-f0-9]{64}', key):
        raise HTTPException(403, 'Akses ruang kerja IT tidak valid.')
    return sha256(key.encode()).hexdigest()


Db = Annotated[Session, Depends(database_session)]
Owner = Annotated[str, Depends(workspace_owner)]


def owned_master(template_id, owner, db):
    master = db.scalar(select(WordMaster).where(WordMaster.id == template_id, WordMaster.owner == owner))
    if master is None:
        raise HTTPException(404, 'Template Word tidak ditemukan.')
    return master


def public_master(master):
    return {'id': master.id, 'name': master.name, 'category': master.category, **master.definition}


def download(content, filename):
    return Response(content, media_type=WORD_TYPE,
                             headers={'Cache-Control': 'private, no-store', 'Content-Disposition': f'attachment; filename="{filename}"'})


@router.get('/templates')
def list_masters(owner: Owner, db: Db):
    columns = select(
        WordMaster.id, WordMaster.name, WordMaster.category,
        WordMaster.definition['description'].as_string().label('description'),
    ).where(WordMaster.owner == owner)
    return [dict(row) for row in db.execute(columns.order_by(WordMaster.name)).mappings()]


@router.post('/templates', status_code=201)
def upload_master(owner: Owner, db: Db, file: Annotated[UploadFile, File()],
                  name: Annotated[str, Form(min_length=1, max_length=120)],
                  category: Annotated[str, Form(min_length=1, max_length=80)],
                  description: Annotated[str, Form(max_length=2000)] = ''):
    if not (file.filename or '').lower().endswith('.docx'):
        raise HTTPException(415, 'Pilih template Microsoft Word (.docx).')
    content = file.file.read(MAX_UPLOAD_BYTES + 1)
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, 'Ukuran template melebihi batas unggah.')
    try:
        definition = inspect_template(content)
        placeholder_count = len(definition['fields']) + sum(len(group['fields']) for group in definition['groups'])
        if placeholder_count > 200 or len(definition['groups']) > 25:
            raise ValueError('Template memuat terlalu banyak field atau kelompok.')
    except (BadZipFile, etree.XMLSyntaxError, RuntimeError, NotImplementedError) as error:
        raise HTTPException(422, 'File Word rusak atau menggunakan format paket yang tidak didukung.') from error
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    if not name.strip() or not category.strip():
        raise HTTPException(422, 'Isi nama dan kategori template.')
    definition['description'] = description.strip()
    master = WordMaster(id=uuid4().hex, owner=owner, name=name.strip(), category=category.strip(),
                        definition=definition, content=content)
    db.add(master)
    db.commit()
    return public_master(master)


@router.get('/templates/{template_id}')
def read_master(template_id: str, owner: Owner, db: Db):
    return public_master(owned_master(template_id, owner, db))


@router.put('/templates/{template_id}/mapping')
def map_master(template_id: str, mapping: MasterMapping, owner: Owner, db: Db):
    master = owned_master(template_id, owner, db)
    definition = mapping.model_dump(exclude={'name', 'category'})
    existing = master.definition
    definition['description'] = existing.get('description', '')
    if [field['key'] for field in definition['fields']] != [field['key'] for field in existing['fields']] or [
        (group['key'], [field['key'] for field in group['fields']]) for group in definition['groups']
    ] != [(group['key'], [field['key'] for field in group['fields']]) for group in existing['groups']]:
        raise HTTPException(422, 'Pemetaan harus sesuai dengan placeholder yang terdeteksi.')
    all_fields = definition['fields'] + [
        field for group in definition['groups'] if not group['hidden'] for field in group['fields']
    ]
    for field in all_fields:
        if field['hidden']:
            continue
        if field['kind'] not in KINDS or not field['label'].strip() or not field['section'].strip():
            raise HTTPException(422, 'Isi label, bagian, dan tipe input yang valid.')
        field['options'] = list(dict.fromkeys(option.strip() for option in field['options'] if option.strip()))
        if field['kind'] in {'select', 'radio', 'multiselect'} and not field['options']:
            raise HTTPException(422, 'Isi pilihan untuk dropdown, radio, dan multi-select.')
    if not mapping.name.strip() or not mapping.category.strip() or any(
        not group['label'].strip() for group in definition['groups'] if not group['hidden']
    ):
        raise HTTPException(422, 'Isi nama, kategori, dan label kelompok.')
    master.name, master.category, master.definition = mapping.name.strip(), mapping.category.strip(), definition
    db.commit()
    return public_master(master)


@router.get('/templates/{template_id}/download')
def download_master(template_id: str, owner: Owner, db: Db):
    return download(owned_master(template_id, owner, db).content, 'template-it.docx')


@router.delete('/templates/{template_id}', status_code=204)
def delete_master(template_id: str, owner: Owner, db: Db):
    db.delete(owned_master(template_id, owner, db))
    db.commit()


def validated_fields(definitions, values, photos, used_photos):
    if not isinstance(values, dict) or set(values) - {field['key'] for field in definitions if not field.get('hidden')}:
        raise ValueError('Data formulir tidak sesuai dengan pemetaan.')
    cleaned = {}
    for field in definitions:
        key, kind, label = field['key'], field['kind'], field['label']
        if field.get('hidden'):
            cleaned[key] = ''
            continue
        value = values.get(key)
        if value is None or value == '' or value == [] or (kind == 'checkbox' and value is False):
            if field['required']:
                raise ValueError(f'Isi field wajib: {label}.')
            cleaned[key] = ''
            continue
        if kind == 'image':
            if type(value) is not int or not 0 <= value < len(photos):
                raise ValueError(f'Foto tidak valid: {label}.')
            if value in used_photos:
                raise ValueError('Setiap slot foto harus mempunyai lampiran sendiri.')
            used_photos.add(value)
            cleaned[key] = {'image': value}
            continue
        if kind == 'checkbox' and value is True:
            cleaned[key] = 'Ya'
            continue
        if kind == 'multiselect' and isinstance(value, list) and all(
            isinstance(option, str) and option in field['options'] for option in value
        ):
            cleaned[key] = ', '.join(dict.fromkeys(value))
            continue
        if kind in {'checkbox', 'multiselect'} or not isinstance(value, str) or len(value) > 12000:
            raise ValueError(f'Nilai tidak valid: {label}.')
        value = value.strip()
        if not value and not field['required']:
            cleaned[key] = ''
            continue
        if not value or (kind in {'select', 'radio'} and value not in field['options']):
            raise ValueError(f'Nilai tidak valid: {label}.')
        try:
            if kind == 'date':
                date.fromisoformat(value)
            elif kind == 'time':
                time.fromisoformat(value)
            elif kind == 'number' and not Decimal(value).is_finite():
                raise ValueError('Non-finite number')
        except (ValueError, InvalidOperation) as error:
            raise ValueError(f'Nilai tidak valid: {label}.') from error
        if any(ord(char) < 32 and char not in '\n\r\t' for char in value):
            raise ValueError(f'Karakter tidak valid: {label}.')
        cleaned[key] = value
    return cleaned


@router.post('/templates/{template_id}/generate')
def generate_word(template_id: str, owner: Owner, db: Db,
                  payload: Annotated[str, Form(max_length=500_000)],
                  photos: Annotated[list[UploadFile], File()] = ()):
    master = owned_master(template_id, owner, db)
    files = []
    total = 0
    for photo in photos:
        data = photo.file.read(MAX_PHOTO_BYTES + 1)
        total += len(data)
        if len(data) > MAX_PHOTO_BYTES or total > MAX_PHOTOS_BYTES:
            raise HTTPException(413, 'Batas foto 3 MiB per file dan 9 MiB total.')
        files.append(data)
    try:
        body = json.loads(payload)
        if not isinstance(body, dict) or not isinstance(body.get('groups', {}), dict):
            raise ValueError('Data laporan tidak valid.')
        group_values = body.get('groups', {})
        if set(group_values) - {group['key'] for group in master.definition['groups'] if not group.get('hidden')}:
            raise ValueError('Kelompok data tidak sesuai dengan template.')
        used_photos = set()
        context = validated_fields(master.definition['fields'], body.get('fields', {}), files, used_photos)
        for group in master.definition['groups']:
            if group.get('hidden'):
                context[group['key']] = []
                continue
            rows = group_values.get(group['key'], [])
            if not isinstance(rows, list) or len(rows) > 100:
                raise ValueError('Terlalu banyak entri untuk satu kelompok.')
            context[group['key']] = [validated_fields(group['fields'], row, files, used_photos) for row in rows]
        content = render_template(master.content, context, files)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    except (TemplateError, OSError, Image.DecompressionBombError, etree.XMLSyntaxError, KeyError) as error:
        raise HTTPException(422, 'Template atau foto tidak dapat diproses. Periksa kembali tag dan format file.') from error
    return download(content, 'laporan-it.docx')
