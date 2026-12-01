import asyncio
import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import patch

from fastapi import UploadFile
from openpyxl import Workbook
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app import main
from app.database import Base
from app.models import Category, Template


PROJECT_ROOT = Path(__file__).resolve().parents[2]


class TemplateUploadTests(unittest.TestCase):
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

                    self.assertEqual(2, result['analysis']['version'])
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
