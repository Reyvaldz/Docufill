import asyncio
import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch
from zipfile import ZipFile

from fastapi import HTTPException, UploadFile
from openpyxl import Workbook, load_workbook

from app.main import add_document_photos, download_document_folder, get_document_folder_preview


class DocumentPreviewTests(unittest.TestCase):
    def test_folder_accepts_thirty_photos_and_rejects_the_next_photo(self):
        document = SimpleNamespace(id=7, folder_name='Dokumentasi')
        db = Mock()
        db.query.return_value.filter.return_value.first.return_value = document

        def photo(number):
            return UploadFile(BytesIO(b'\xff\xd8\xffphoto'), filename=f'foto-{number}.jpg')

        with tempfile.TemporaryDirectory() as directory:
            with patch('app.main.GENERATED_DIR', Path(directory)):
                result = asyncio.run(add_document_photos(
                    document.id, [photo(number) for number in range(1, 31)], db,
                ))
                self.assertEqual(30, result['photo_count'])
                with self.assertRaises(HTTPException) as error:
                    asyncio.run(add_document_photos(document.id, [photo(31)], db))
                self.assertEqual(413, error.exception.status_code)
                self.assertEqual(30, len(list((Path(directory) / 'document-7').glob('*.jpg'))))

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
            (photos / 'arsip-lama.zip').write_bytes(b'not a photo')
            (photos / 'folder-lama').mkdir()
            first_photo = b'\xff\xd8\xfffirst'
            second_photo = b'\xff\xd8\xffsecond'

            with patch('app.main.GENERATED_DIR', generated):
                result = asyncio.run(add_document_photos(
                    document.id,
                    [
                        UploadFile(BytesIO(first_photo), filename='foto.jpg'),
                        UploadFile(BytesIO(second_photo), filename='baru.jpg'),
                    ],
                    db,
                ))
                self.assertEqual(2, result['photos_added'])
                self.assertEqual(3, result['photo_count'])
                response = download_document_folder(document.id, db)
            with ZipFile(BytesIO(response.body)) as archive:
                self.assertIsNone(archive.testzip())
                excel_entry, *photo_entries = archive.namelist()
                self.assertNotIn('/', excel_entry)
                self.assertLessEqual(len(excel_entry.encode('utf-8')), 77)
                self.assertTrue(excel_entry.startswith('Survei 12_21_ Lantai 1'))
                self.assertTrue(excel_entry.endswith('.xlsx'))
                self.assertEqual({'foto.jpg', 'foto (2).jpg', 'baru.jpg'}, set(photo_entries))
                self.assertEqual(b'photo fixture', archive.read('foto.jpg'))
                self.assertEqual(first_photo, archive.read('foto (2).jpg'))
                self.assertEqual(second_photo, archive.read('baru.jpg'))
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
