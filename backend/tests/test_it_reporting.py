from io import BytesIO
import json

from docx import Document
from fastapi import HTTPException, UploadFile
import pytest
from PIL import Image
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.database import Base
from app.it_word import inspect_template, render_template
from app.it_reporting import (
    MasterMapping, delete_master, download_master, generate_word, list_masters,
    map_master, owned_master, upload_master,
)



def word_fixture(expression='{{ report_title }}'):
    document = Document()
    document.add_paragraph(expression)
    document.sections[0].footer.paragraphs[0].text = '{{ report_title }}'
    document.add_paragraph('{%p for item in findings %}')
    document.add_paragraph('{{ loop.index }}. {{ item.name }}')
    document.add_paragraph('{{ item.photo_1 }}')
    document.add_paragraph('{%p endfor %}')
    output = BytesIO()
    document.save(output)
    return output.getvalue()


def test_split_word_runs_use_visible_label_and_preserve_surrounding_format():
    document = Document()
    paragraph = document.add_paragraph()
    paragraph.add_run('Nomor tiket: ').bold = True
    paragraph.add_run('{{ ticket_')
    paragraph.add_run('id }}')
    output = BytesIO()
    document.save(output)
    source = output.getvalue()

    fields = inspect_template(source)['fields']
    assert [(field['key'], field['label']) for field in fields] == [('ticket_id', 'Nomor tiket')]
    rendered = Document(BytesIO(render_template(source, {'ticket_id': 'IT-42'}, [])))
    assert rendered.paragraphs[0].text == 'Nomor tiket: IT-42'
    assert rendered.paragraphs[0].runs[0].bold


def test_word_upload_mapping_photo_render_and_owner_isolation():
    engine = create_engine('sqlite://', poolclass=StaticPool, connect_args={'check_same_thread': False})
    Base.metadata.create_all(engine)
    try:
        with Session(engine) as db:
            fixture = word_fixture()
            file = UploadFile(filename='test.docx', file=BytesIO(fixture))
            master = upload_master('owner', db, file, 'Contoh', 'Troubleshooting', 'Deskripsi dummy')
            template_id = master['id']
            assert list_masters('other', db) == []
            with pytest.raises(HTTPException) as forbidden:
                owned_master(template_id, 'other', db)
            assert forbidden.value.status_code == 404

            master['fields'][0]['required'] = True
            map_master(template_id, MasterMapping.model_validate(master), 'owner', db)
            assert list_masters('owner', db)[0]['description'] == 'Deskripsi dummy'
            with pytest.raises(HTTPException, match='Judul laporan') as missing:
                generate_word(template_id, 'owner', db, '{}')
            assert missing.value.status_code == 422

            image = BytesIO()
            Image.new('RGB', (30, 60), 'green').save(image, format='PNG')
            image.seek(0)
            payload = {'fields': {'report_title': 'Laporan & temuan'}, 'groups': {
                'findings': [{'name': 'Perangkat A', 'photo_1': 0}, {'name': 'Perangkat B'}],
            }}
            photos = [UploadFile(filename='Foto Ruang Server.png', file=image)]
            response = generate_word(template_id, 'owner', db, json.dumps(payload), photos)
            document = Document(BytesIO(response.body))
            text = [paragraph.text for paragraph in document.paragraphs]
            assert text[:2] == ['Laporan & temuan', '1. Perangkat A']
            assert '2. Perangkat B' in text
            assert document.sections[0].footer.paragraphs[0].text == 'Laporan & temuan'
            assert len(document.inline_shapes) == 1
            drawing = document.inline_shapes[0]._inline
            assert drawing.docPr.get('name') == 'Foto Ruang Server.png'
            assert drawing.graphic.graphicData.pic.nvPicPr.cNvPr.get('name') == 'Foto Ruang Server.png'

            master['fields'][0]['hidden'] = True
            master['groups'][0]['fields'][0]['hidden'] = True
            saved = map_master(template_id, MasterMapping.model_validate(master), 'owner', db)
            assert saved['fields'][0]['hidden']
            response = generate_word(template_id, 'owner', db, '{"groups":{"findings":[{}]}}')
            document = Document(BytesIO(response.body))
            assert document.sections[0].footer.paragraphs[0].text == ''
            assert document.paragraphs[1].text.strip() == '1.'

            master['groups'][0]['hidden'] = True
            map_master(template_id, MasterMapping.model_validate(master), 'owner', db)
            response = generate_word(template_id, 'owner', db, '{}')
            assert [paragraph.text for paragraph in Document(BytesIO(response.body)).paragraphs] == ['']
            assert download_master(template_id, 'owner', db).body == fixture

            master['fields'][0]['hidden'] = False
            map_master(template_id, MasterMapping.model_validate(master), 'owner', db)
            with pytest.raises(HTTPException, match='Judul laporan'):
                generate_word(template_id, 'owner', db, '{}')

            rejected = UploadFile(filename='test.docx', file=BytesIO(word_fixture('{{ report_title | upper }}')))
            with pytest.raises(HTTPException) as unsupported:
                upload_master('owner', db, rejected, 'Invalid', 'Test')
            assert unsupported.value.status_code == 422
            assert owned_master(template_id, 'owner', db).content == fixture
            delete_master(template_id, 'owner', db)
            assert list_masters('owner', db) == []
    finally:
        engine.dispose()
