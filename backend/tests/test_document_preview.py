import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch
from zipfile import ZipFile

from openpyxl import Workbook, load_workbook

from app.main import download_document_folder, get_document_folder_preview


class DocumentPreviewTests(unittest.TestCase):
    def test_previews_a_regular_document_without_folder_photos(self):
        document = SimpleNamespace(
            id=7,
            folder_name=None,
            template_id=3,
            name='Reimbursement',
            template_name='Reimbursement Form',
        )
        db = Mock()
        db.query.return_value.filter.return_value.first.return_value = document
        analysis = {'sheet_name': 'Form', 'fields': [], 'headers': []}
        data = {'fields': {}, 'custom_fields': [], 'items': []}

        with tempfile.TemporaryDirectory() as temporary_directory:
            output_path = Path(temporary_directory) / 'reimbursement.xlsx'
            with patch(
                'app.main._spreadsheet_document_source',
                return_value=(None, None, output_path, analysis, data),
            ):
                with patch('app.main.GENERATED_DIR', Path(temporary_directory)):
                    preview = get_document_folder_preview(document.id, db)

        self.assertIsNone(preview['folder_name'])
        self.assertEqual('Reimbursement', preview['document_name'])
        self.assertEqual([], preview['photos'])
        self.assertEqual('/api/files/reimbursement.xlsx', preview['excel_url'])

    def test_folder_download_extracts_a_readable_workbook_with_a_portable_path(self):
        document = SimpleNamespace(
            id=7,
            folder_name='Laporan IT ' + 'é' * 90,
            name='Survei 12/21: Lantai 1 ' + 'A' * 150 + '.XLSX',
            file_path='/api/files/survey.xlsx',
        )
        db = Mock()
        db.query.return_value.filter.return_value.first.return_value = document

        with tempfile.TemporaryDirectory() as temporary_directory:
            generated = Path(temporary_directory)
            workbook = Workbook()
            workbook.active['A1'] = 'Hasil survei'
            workbook.save(generated / 'survey.xlsx')
            workbook.close()
            photos = generated / 'document-7'
            photos.mkdir()
            (photos / 'foto.jpg').write_bytes(b'photo fixture')

            with patch('app.main.GENERATED_DIR', generated):
                response = download_document_folder(document.id, db)
            with ZipFile(BytesIO(response.body)) as archive:
                self.assertIsNone(archive.testzip())
                excel_entry, photo_entry = archive.namelist()
                folder, excel_name = excel_entry.split('/')
                self.assertLessEqual(len(folder.encode('utf-8')), 40)
                self.assertLessEqual(len(excel_name.encode('utf-8')), 77)
                self.assertTrue(excel_name.startswith('Survei 12_21_ Lantai 1'))
                self.assertTrue(excel_name.endswith('.xlsx'))
                self.assertEqual(folder + '/foto.jpg', photo_entry)
                self.assertEqual(b'photo fixture', archive.read(photo_entry))
                extracted = archive.extract(excel_entry, generated / 'extracted')
            with open(extracted, 'rb') as excel:
                self.assertEqual((generated / 'survey.xlsx').read_bytes(), excel.read())
            result = load_workbook(extracted)
            try:
                self.assertEqual('Hasil survei', result.active['A1'].value)
            finally:
                result.close()


if __name__ == '__main__':
    unittest.main()
