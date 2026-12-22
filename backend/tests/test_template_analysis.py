import unittest
from pathlib import Path
from tempfile import TemporaryDirectory

from openpyxl import Workbook, load_workbook
from openpyxl.styles import Border, Side

from app.main import _apply_review_analysis
from app.spreadsheets import analyze_spreadsheet, generate_spreadsheet


PROJECT_ROOT = Path(__file__).resolve().parents[2]


class TemplateAnalysisReviewTests(unittest.TestCase):
    def test_workbook_keeps_other_form_candidate_and_ignores_hidden_form(self):
        workbook = Workbook()
        workbook.active.title = 'Panduan'
        hidden = workbook.create_sheet('Form cadangan')
        hidden.sheet_state = 'hidden'
        for sheet in [hidden, workbook.create_sheet('Form'), workbook.create_sheet('Input')]:
            sheet['A2'] = 'Nama karyawan'
            sheet['A5'], sheet['B5'] = 'Barang', 'Jumlah'
        workbook['Form']['D3'] = '=Input!B2'
        with TemporaryDirectory() as directory:
            path = Path(directory) / 'lembars.xlsx'
            workbook.save(path)
            result = analyze_spreadsheet(path)
            input_sheet = next(sheet for sheet in result['sheets'] if sheet['sheet_name'] == 'Input')
            review = {
                'sheet_name': 'Input',
                'fields': input_sheet['fields'],
                'headers': input_sheet['headers'],
            }
            selected = _apply_review_analysis(result, review)
            self.assertEqual('Input', selected['sheet_name'])
            with self.assertRaisesRegex(ValueError, 'Pilih worksheet'):
                _apply_review_analysis(result, {**review, 'sheet_name': 'Form cadangan'})
            output = Path(directory) / 'hasil.xlsx'
            field = next(field for field in selected['fields'] if field['label_cell'] == 'A2')
            generate_spreadsheet(path, output, selected, {field['key']: 'QA worksheet'}, [{}])
            generated = load_workbook(output)
            try:
                self.assertEqual('QA worksheet', generated['Input'][field['input_cell']].value)
                self.assertIsNone(generated['Form']['B2'].value)
                self.assertEqual('=Input!B2', generated['Form']['D3'].value)
            finally:
                generated.close()
        self.assertEqual('Form', result['sheet_name'])
        self.assertEqual(['Form', 'Input'], [sheet['sheet_name'] for sheet in result['sheets']])
        self.assertEqual(
            [('Panduan', 'visible'), ('Form cadangan', 'hidden'), ('Form', 'visible'), ('Input', 'visible')],
            [(sheet['name'], sheet['state']) for sheet in result['workbook']['sheets']],
        )

    def test_structured_label_slots_skip_hidden_rows_and_flag_ambiguous_targets(self):
        workbook = Workbook()
        sheet = workbook.active
        sheet.title = 'Form'
        sheet['A2'] = 'Nama karyawan'
        sheet.merge_cells('C2:D2')
        sheet['A3'] = 'Departemen'
        sheet.row_dimensions[3].hidden = True
        sheet['A4'] = 'Tanggal pengajuan'
        sheet['B4'] = '=TODAY()'
        sheet['A5'] = 'Tujuan'
        border = Border(bottom=Side(style='thin'))
        sheet['C5'].border = border
        sheet['D5'].border = border
        sheet['A8'], sheet['B8'], sheet['C8'], sheet['D8'] = 'Barang', 'Jumlah', 'Harga', 'Catatan'
        with TemporaryDirectory() as directory:
            path = Path(directory) / 'struktur.xlsx'
            workbook.save(path)
            result = analyze_spreadsheet(path)

        targets = {field['label_cell']: field['input_cell'] for field in result['fields']}
        self.assertEqual({'A2': 'C2'}, targets)
        self.assertTrue(any('A5' in warning for warning in result['diagnostics']))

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
