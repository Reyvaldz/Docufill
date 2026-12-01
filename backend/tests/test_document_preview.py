import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from app.main import get_document_folder_preview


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


if __name__ == '__main__':
    unittest.main()
