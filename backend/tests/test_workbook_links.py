import asyncio
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

from fastapi import UploadFile
from lxml import etree
from openpyxl import Workbook, load_workbook
import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

from app import main
from app.database import Base
from app.models import Category
from app.spreadsheet_package import write_spreadsheet_package
from app.workbook_links import (
    CONTENT_TYPES, OFFICE_RELS, PACKAGE_RELS, SHEET_NS, TYPES_NS, WORKBOOK,
    WORKBOOK_RELS, validate_workbook_links,
)


EXTERNAL_PART = 'xl/externalLinks/externalLink1.xml'
EXTERNAL_RELS = 'xl/externalLinks/_rels/externalLink1.xml.rels'


def make_workbook(path: Path, usage: str = '') -> None:
    base = BytesIO()
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = 'Form'
    sheet['A2'] = 'Nama'
    sheet.append(['Barang', 'Jumlah'])
    workbook.create_sheet('Referensi')['A1'] = 7
    sheet['D1'] = '=Referensi!A1'
    if usage == 'formula':
        sheet['D2'] = '=LegacyRange'
    if usage == 'indirect':
        sheet['D2'] = '=INDIRECT(A1)'
    workbook.save(base)
    with ZipFile(base) as original, ZipFile(path, 'w') as output:
        for part in original.namelist():
            data = original.read(part)
            if part == WORKBOOK:
                root = etree.fromstring(data)
                refs = etree.Element(f'{{{SHEET_NS}}}externalReferences')
                etree.SubElement(refs, f'{{{SHEET_NS}}}externalReference', {
                    f'{{{OFFICE_RELS}}}id': 'rIdFixtureLink',
                })
                names = root.find(f'{{{SHEET_NS}}}definedNames')
                root.insert(root.index(names), refs)
                etree.SubElement(names, f'{{{SHEET_NS}}}definedName', name='LegacyRange').text = '[1]Sheet!$1:$30'
                if usage == 'name':
                    etree.SubElement(names, f'{{{SHEET_NS}}}definedName', name='OtherRange').text = 'LegacyRange'
                if usage == 'print':
                    etree.SubElement(names, f'{{{SHEET_NS}}}definedName', name='_xlnm.Print_Area').text = 'LegacyRange'
                data = etree.tostring(root)
            if part == WORKBOOK_RELS:
                root = etree.fromstring(data)
                etree.SubElement(root, f'{{{PACKAGE_RELS}}}Relationship',
                    Id='rIdFixtureLink', Type=f'{OFFICE_RELS}/externalLink',
                    Target='externalLinks/externalLink1.xml')
                data = etree.tostring(root)
            if part == CONTENT_TYPES:
                root = etree.fromstring(data)
                etree.SubElement(root, f'{{{TYPES_NS}}}Override', PartName=f'/{EXTERNAL_PART}',
                    ContentType='application/vnd.openxmlformats-officedocument.spreadsheetml.externalLink+xml')
                data = etree.tostring(root)
            if part == 'xl/worksheets/sheet1.xml' and usage in {'validation', 'conditional'}:
                root = etree.fromstring(data)
                if usage == 'validation':
                    group = etree.SubElement(root, f'{{{SHEET_NS}}}dataValidations', count='1')
                    rule = etree.SubElement(group, f'{{{SHEET_NS}}}dataValidation', type='list', sqref='B2')
                    etree.SubElement(rule, f'{{{SHEET_NS}}}formula1').text = 'LegacyRange'
                else:
                    group = etree.SubElement(root, f'{{{SHEET_NS}}}conditionalFormatting', sqref='B2')
                    rule = etree.SubElement(group, f'{{{SHEET_NS}}}cfRule', type='expression', priority='1')
                    etree.SubElement(rule, f'{{{SHEET_NS}}}formula').text = 'LegacyRange'
                data = etree.tostring(root)
            output.writestr(part, data)
        link = '<ddeLink/>' if usage == 'dde' else '<externalBook r:id="rId1"/>'
        output.writestr(EXTERNAL_PART, f'<externalLink xmlns="{SHEET_NS}" xmlns:r="{OFFICE_RELS}">{link}</externalLink>')
        output.writestr(EXTERNAL_RELS,
            f'<Relationships xmlns="{PACKAGE_RELS}"><Relationship Id="rId1" '
            f'Type="{OFFICE_RELS}/externalLinkPath" TargetMode="External" Target="file:///fixture.xlsx"/></Relationships>')
        if usage == 'chart':
            output.writestr('xl/charts/chart1.xml',
                '<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart">'
                '<c:f>LegacyRange</c:f></c:chartSpace>')


@pytest.mark.parametrize('usage', ['', 'formula', 'name', 'print', 'validation', 'conditional', 'chart', 'indirect'])
def test_standard_workbook_links_are_preserved_with_refresh_off(tmp_path, usage):
    source = tmp_path / 'fixture.xlsx'
    make_workbook(source, usage)
    main._validate_office_upload(source)
    output = tmp_path / 'result.xlsx'
    write_spreadsheet_package(source, output, {}, {})
    with ZipFile(source) as before, ZipFile(output) as after:
        assert validate_workbook_links(after) == {EXTERNAL_PART, EXTERNAL_RELS}
        assert set(before.namelist()) == set(after.namelist())
        for part in before.namelist():
            if part != WORKBOOK:
                assert before.read(part) == after.read(part)
        workbook = etree.fromstring(after.read(WORKBOOK))
        assert workbook.find(f'{{{SHEET_NS}}}workbookPr').get('updateLinks') == 'never'
        assert workbook.find(f'.//{{{SHEET_NS}}}definedName[@name="LegacyRange"]').text == '[1]Sheet!$1:$30'


def test_upload_stores_workbook_with_links_unchanged(tmp_path, monkeypatch):
    source = tmp_path / 'fixture.xlsx'
    make_workbook(source)
    original = source.read_bytes()
    templates = tmp_path / 'templates'
    templates.mkdir()
    monkeypatch.setattr(main, 'TEMPLATE_DIR', templates)
    engine = create_engine('sqlite://')
    try:
        Base.metadata.create_all(engine)
        with Session(engine) as db:
            category = Category(name='QA')
            db.add(category)
            db.commit()
            record = asyncio.run(main.upload_template(
                UploadFile(BytesIO(original), filename=source.name),
                'Template uji', category.id, '', '1.0', db,
            ))
            saved = templates / record['file_name']
            assert saved.read_bytes() == original == source.read_bytes()
            result = load_workbook(saved)
            try:
                assert result.sheetnames == ['Form', 'Referensi']
                assert result['Form']['D1'].value == '=Referensi!A1'
                assert 'LegacyRange' in result.defined_names
            finally:
                result.close()
    finally:
        engine.dispose()


def test_dde_link_is_rejected(tmp_path):
    source = tmp_path / 'fixture.xlsx'
    make_workbook(source, 'dde')
    with pytest.raises(main.InvalidOfficeUpload, match='DDE'):
        main._validate_office_upload(source)
