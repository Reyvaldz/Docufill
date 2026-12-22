import asyncio
import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

from fastapi import HTTPException, UploadFile
from openpyxl import Workbook, load_workbook
from openpyxl.chart import BarChart, Reference
from openpyxl.worksheet.formula import ArrayFormula, DataTableFormula
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app import main
from app.database import Base
from app.models import Category, Template


PROJECT_ROOT = Path(__file__).resolve().parents[2]


class TemplateUploadTests(unittest.TestCase):
    def test_normal_workbook_with_vbaproject_in_logo_name_uploads_and_generates(self):
        engine = create_engine('sqlite://')
        Base.metadata.create_all(bind=engine)
        try:
            with sessionmaker(bind=engine)() as db, tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                category = Category(name='Kompatibilitas Excel')
                db.add(category)
                db.commit()
                workbook = load_workbook(PROJECT_ROOT / 'samples' / 'complex-template.xlsx')
                form = workbook['Form']
                support = workbook.create_sheet('Rekap uji')
                support['A1'] = '=Form!B3'
                support['A2'], support['A3'] = 10, 15
                chart = BarChart()
                chart.add_data(Reference(support, min_col=1, min_row=2, max_row=3))
                support.add_chart(chart, 'C2')
                standard = BytesIO()
                workbook.save(standard)
                workbook.close()

                fixture = BytesIO()
                logo = 'xl/media/vbaProject-logo.png'
                with ZipFile(standard) as original, ZipFile(fixture, 'w') as archive:
                    for name in original.namelist():
                        data = original.read(name)
                        if name.endswith('.rels'):
                            data = data.replace(b'/media/image1.png', b'/media/vbaProject-logo.png')
                        if name == 'xl/_rels/workbook.xml.rels':
                            data = data.replace(b'</Relationships>',
                                b'<Relationship Id="rIdConnections" Target="connections.xml" '
                                b'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/connections"/>'
                                b'</Relationships>')
                        if name == '[Content_Types].xml':
                            data = data.replace(b'</Types>',
                                b'<Override PartName="/xl/connections.xml" ContentType="application/'
                                b'vnd.openxmlformats-officedocument.spreadsheetml.connections+xml"/></Types>')
                        archive.writestr(logo if name == 'xl/media/image1.png' else name, data)
                    archive.writestr('xl/connections.xml',
                        '<connections xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"/>')
                fixture.seek(0)

                with patch.object(main, 'TEMPLATE_DIR', root):
                    uploaded = asyncio.run(main.upload_template(
                        file=UploadFile(filename='laporan.xlsx', file=fixture),
                        name='Laporan uji', category_id=category.id, db=db,
                        description='', version='1.0',
                    ))
                    self.assertEqual('Form', uploaded['analysis']['sheet_name'])
                    source = root / uploaded['file_name']
                    self.assertEqual(fixture.getvalue(), source.read_bytes())
                    output = root / 'hasil.xlsx'
                    main.generate_spreadsheet(source, output, uploaded['analysis'], {}, [{}])
                with ZipFile(source) as original, ZipFile(output) as generated:
                    self.assertEqual(original.read(logo), generated.read(logo))
                    self.assertEqual(set(original.namelist()), set(generated.namelist()))
                    for name in original.namelist():
                        if name.startswith('xl/charts/') or name == 'xl/connections.xml':
                            self.assertEqual(original.read(name), generated.read(name))
                result = load_workbook(output)
                try:
                    self.assertEqual('=Form!B3', result['Rekap uji']['A1'].value)
                finally:
                    result.close()
        finally:
            engine.dispose()

    def test_blocked_office_parts_use_specific_messages(self):
        sample = PROJECT_ROOT / 'samples' / 'complex-template.xlsx'
        cases = [
            ('xl/vbaProject.bin', b'dummy', 'makro VBA'),
            ('xl/activeX/control.xml', b'<dummy/>', 'kontrol ActiveX'),
            ('xl/embeddings/object.bin', b'dummy', 'objek atau file tertanam'),
            ('xl/externalLinks/externalLink1.xml', b'<dummy/>', 'workbook lain'),
            ('xl/connections.xml', b'<connections><connection id="1"/></connections>', 'koneksi data'),
        ]
        with tempfile.TemporaryDirectory() as directory:
            for index, (part, data, message) in enumerate(cases):
                with self.subTest(part=part):
                    path = Path(directory) / f'blocked-{index}.xlsx'
                    path.write_bytes(sample.read_bytes())
                    with ZipFile(path, 'a') as archive:
                        archive.writestr(part, data)
                    with self.assertRaisesRegex(main.InvalidOfficeUpload, message):
                        main._validate_office_upload(path)

    def test_duplicate_names_keep_each_workbook_and_invalid_upload_leaves_no_file(self):
        engine = create_engine('sqlite://')
        Base.metadata.create_all(bind=engine)
        try:
            with sessionmaker(bind=engine)() as db, tempfile.TemporaryDirectory() as directory:
                category = Category(name='Upload isolation')
                db.add(category)
                db.commit()
                with patch.object(main, 'TEMPLATE_DIR', Path(directory)):
                    results = []
                    for value in ['Pertama', 'Kedua']:
                        workbook = Workbook()
                        workbook.active['A1'] = value
                        source = BytesIO()
                        workbook.save(source)
                        source.seek(0)
                        result = asyncio.run(main.upload_template(
                            file=UploadFile(filename='sama.xlsx', file=source),
                            name=value, category_id=category.id, db=db,
                            description='', version='1.0',
                        ))
                        results.append((result['file_name'], source.getvalue()))

                    with self.assertRaises(HTTPException) as error:
                        asyncio.run(main.upload_template(
                            file=UploadFile(filename='salah.docx', file=BytesIO(b'plain text')),
                            name='Rusak', category_id=category.id, db=db,
                            description='', version='1.0',
                        ))
                    self.assertEqual(422, error.exception.status_code)
                    self.assertEqual(2, len(list(Path(directory).iterdir())))
                    self.assertNotEqual(results[0][0], results[1][0])
                    for filename, content in results:
                        self.assertEqual(content, (Path(directory) / filename).read_bytes())
        finally:
            engine.dispose()

    def test_uploaded_array_formula_is_saved_as_json_safe_analysis(self):
        engine = create_engine('sqlite://')
        Base.metadata.create_all(bind=engine)
        session = sessionmaker(bind=engine)()
        category = Category(name='Array formula upload test')
        session.add(category)
        session.commit()

        workbook = Workbook()
        worksheet = workbook.active
        worksheet.title = 'Form'
        worksheet['A1'] = 'Input'
        worksheet['B1'] = ArrayFormula(ref='B1:B2', text='=A1:A2*2')
        worksheet['D1'] = DataTableFormula(ref='D1:E2', dt2D=True, r1='A1', r2='A2')
        workbook_stream = BytesIO()
        workbook.save(workbook_stream)
        workbook_stream.seek(0)

        try:
            with tempfile.TemporaryDirectory() as temporary_directory:
                with patch.object(main, 'TEMPLATE_DIR', Path(temporary_directory)):
                    result = asyncio.run(
                        main.upload_template(
                            file=UploadFile(
                                filename='array-formula.xlsx',
                                file=workbook_stream,
                            ),
                            name='Array formula workbook',
                            category_id=category.id,
                            description='',
                            version='1.0',
                            db=session,
                        )
                    )

                formulas = result['analysis']['workbook']['sheet_structures']['Form']['formulas']
                self.assertEqual('=A1:A2*2', formulas[0]['formula'])
                self.assertEqual('array', formulas[0]['formula_type'])
                self.assertEqual('B1:B2', formulas[0]['ref'])
                self.assertEqual('data_table', formulas[1]['formula_type'])
                self.assertEqual('D1:E2', formulas[1]['ref'])
                self.assertTrue(formulas[1]['attributes']['dt2D'])
        finally:
            session.close()
            Base.metadata.drop_all(bind=engine)
            engine.dispose()

    def test_uploaded_spreadsheet_is_saved_and_returned_in_template_list(self):
        engine = create_engine('sqlite://')
        Base.metadata.create_all(bind=engine)
        session = sessionmaker(bind=engine)()
        category = Category(name='Upload test')
        session.add(category)
        session.commit()
        sample_path = PROJECT_ROOT / 'samples' / 'complex-template.xlsx'

        try:
            with tempfile.TemporaryDirectory() as temporary_directory:
                with patch.object(main, 'TEMPLATE_DIR', Path(temporary_directory)):
                    upload = UploadFile(
                        filename='uploaded-template.xlsx',
                        file=BytesIO(sample_path.read_bytes()),
                    )
                    result = asyncio.run(
                        main.upload_template(
                            file=upload,
                            name='Uploaded spreadsheet',
                            category_id=category.id,
                            description='',
                            version='1.0',
                            db=session,
                        )
                    )

                    templates = main.list_templates(session)

                    self.assertEqual(3, result['analysis']['version'])
                    self.assertTrue(
                        (Path(temporary_directory) / 'uploaded-template.xlsx').is_file()
                    )
                    self.assertEqual(result['id'], templates[0]['id'])
                    self.assertEqual('Uploaded spreadsheet', templates[0]['name'])
        finally:
            session.close()
            Base.metadata.drop_all(bind=engine)
            engine.dispose()

    def test_analysis_without_detected_form_does_not_block_template_save(self):
        engine = create_engine('sqlite://')
        Base.metadata.create_all(bind=engine)
        session = sessionmaker(bind=engine)()
        category = Category(name='Review test')
        session.add(category)
        session.flush()
        template = Template(
            name='Blank workbook',
            category_id=category.id,
            file_name='blank.xlsx',
        )
        session.add(template)
        session.commit()

        try:
            with tempfile.TemporaryDirectory() as temporary_directory:
                template_dir = Path(temporary_directory)
                Workbook().save(template_dir / 'blank.xlsx')
                with patch.object(main, 'TEMPLATE_DIR', template_dir):
                    result = main.update_template_fields(
                        template.id,
                        {
                            'review_analysis': {'fields': [], 'headers': []},
                            'custom_fields': [],
                            'field_options': {},
                            'hidden_fields': [],
                        },
                        session,
                    )

                self.assertEqual(template.id, result['id'])
                self.assertEqual([], result['custom_fields'])
        finally:
            session.close()
            Base.metadata.drop_all(bind=engine)
            engine.dispose()


if __name__ == '__main__':
    unittest.main()
