import unittest
from pathlib import Path

from app.main import _apply_review_analysis
from app.spreadsheets import analyze_spreadsheet


PROJECT_ROOT = Path(__file__).resolve().parents[2]


class TemplateAnalysisReviewTests(unittest.TestCase):
    def test_review_edits_update_primary_sheet_snapshot(self):
        source = analyze_spreadsheet(
            PROJECT_ROOT / 'samples' / 'complex-template.xlsx'
        )
        review = {
            'fields': [
                {
                    'key': field['key'],
                    'label': 'Applicant' if field['label'] == 'Employee name' else field['label'],
                    'input_type': field['input_type'],
                }
                for field in source['fields']
            ],
            'headers': [
                {
                    'key': header['key'],
                    'label': 'Item category' if header['label'] == 'Kategori' else header['label'],
                    'input_type': header['input_type'],
                }
                for header in source['headers']
            ],
        }

        updated = _apply_review_analysis(source, review)

        self.assertEqual('Applicant', updated['fields'][0]['label'])
        self.assertEqual('Item category', updated['headers'][2]['label'])
        primary_sheet = next(
            sheet for sheet in updated['sheets'] if sheet['sheet_name'] == 'Form'
        )
        self.assertEqual('Applicant', primary_sheet['fields'][0]['label'])
        self.assertEqual('Item category', primary_sheet['headers'][2]['label'])
        self.assertEqual('Employee name', source['fields'][0]['label'])

    def test_review_rejects_unknown_or_missing_detected_fields(self):
        source = analyze_spreadsheet(
            PROJECT_ROOT / 'samples' / 'complex-template.xlsx'
        )
        review = {'fields': [], 'headers': []}

        with self.assertRaisesRegex(ValueError, 'Daftar fields'):
            _apply_review_analysis(source, review)


if __name__ == '__main__':
    unittest.main()
