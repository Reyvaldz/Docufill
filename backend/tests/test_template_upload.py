import asyncio
import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException, UploadFile
from openpyxl import Workbook
from openpyxl.worksheet.formula import ArrayFormula, DataTableFormula
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app import main
from app.database import Base
from app.models import Category, Template


PROJECT_ROOT = Path(__file__).resolve().parents[2]


class TemplateUploadTests(unittest.TestCase):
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
