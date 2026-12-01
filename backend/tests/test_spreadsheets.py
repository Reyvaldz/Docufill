import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

from lxml import etree
from openpyxl import Workbook, load_workbook
from openpyxl.worksheet.datavalidation import DataValidation

from app.spreadsheets import (
    _xlsx_package_objects,
    analyze_spreadsheet,
    extract_spreadsheet_data,
    generate_spreadsheet,
)


PROJECT_ROOT = Path(__file__).resolve().parents[2]
MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
PKG_REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships'
CONTENT_TYPES_NS = 'http://schemas.openxmlformats.org/package/2006/content-types'
VML_NS = 'urn:schemas-microsoft-com:vml'
EXCEL_NS = 'urn:schemas-microsoft-com:office:excel'
CONTROL_NS = 'http://schemas.microsoft.com/office/spreadsheetml/2009/9/main'


def _create_vml_checkbox_template(path: Path) -> None:
    base_path = path.with_name('base-checkbox-template.xlsx')
    workbook = Workbook()
    worksheet = workbook.active
    worksheet.title = 'Form'
    worksheet['A3'] = 'Alasan'
    worksheet['A6'] = 'Prioritas'
    worksheet['A9'] = 'No.'
    worksheet['B9'] = 'Item'
    worksheet['A10'] = 1
    worksheet['B10'] = 'Contoh'
    workbook.save(base_path)
    workbook.close()

    controls = [
        ('_x0000_s1', 'Baru', 1, 2),
        ('_x0000_s2', 'Perbaikan', 3, 2),
        ('_x0000_s3', 'Mendesak', 1, 5),
        ('_x0000_s4', 'Biasa', 3, 5),
    ]
    vml_root = etree.Element('xml', nsmap={'v': VML_NS, 'x': EXCEL_NS})
    for shape_id, label, column, row in controls:
        shape = etree.SubElement(
            vml_root,
            f'{{{VML_NS}}}shape',
            id=shape_id,
        )
        textbox = etree.SubElement(shape, f'{{{VML_NS}}}textbox')
        div = etree.SubElement(textbox, 'div')
        div.text = label
        client_data = etree.SubElement(
            shape,
            f'{{{EXCEL_NS}}}ClientData',
            ObjectType='Checkbox',
        )
        if shape_id == '_x0000_s1':
            etree.SubElement(
                client_data,
                f'{{{EXCEL_NS}}}Checked',
            ).text = '1'
        anchor = etree.SubElement(client_data, f'{{{EXCEL_NS}}}Anchor')
        anchor.text = f'{column}, 0, {row}, 0, {column + 1}, 0, {row + 1}, 0'

    with ZipFile(base_path) as source, ZipFile(path, 'w') as output:
        for info in source.infolist():
            data = source.read(info.filename)
            if info.filename == 'xl/worksheets/sheet1.xml':
                sheet_root = etree.fromstring(data)
                legacy_drawing = etree.SubElement(
                    sheet_root,
                    f'{{{MAIN_NS}}}legacyDrawing',
                )
                legacy_drawing.set(f'{{{REL_NS}}}id', 'rId1')
                worksheet_controls = etree.SubElement(
                    sheet_root,
                    f'{{{MAIN_NS}}}controls',
                )
                for index, (shape_id, label, _, _) in enumerate(controls, start=1):
                    control = etree.SubElement(
                        worksheet_controls,
                        f'{{{MAIN_NS}}}control',
                        name=label,
                        shapeId=shape_id.rsplit('s', 1)[1],
                    )
                    control.set(f'{{{REL_NS}}}id', f'rId{index + 1}')
                data = etree.tostring(
                    sheet_root,
                    xml_declaration=True,
                    encoding='UTF-8',
                    standalone=True,
                )
            elif info.filename == '[Content_Types].xml':
                content_types = etree.fromstring(data)
                etree.SubElement(
                    content_types,
                    f'{{{CONTENT_TYPES_NS}}}Default',
                    Extension='vml',
                    ContentType='application/vnd.openxmlformats-officedocument.vmlDrawing',
                )
                for index in range(1, len(controls) + 1):
                    etree.SubElement(
                        content_types,
                        f'{{{CONTENT_TYPES_NS}}}Override',
                        PartName=f'/xl/ctrlProps/ctrlProp{index}.xml',
                        ContentType='application/vnd.ms-excel.controlproperties+xml',
                    )
                data = etree.tostring(
                    content_types,
                    xml_declaration=True,
                    encoding='UTF-8',
                    standalone=True,
                )
            output.writestr(info, data)
        relationships = etree.Element(
            f'{{{PKG_REL_NS}}}Relationships',
            nsmap={None: PKG_REL_NS},
        )
        etree.SubElement(
            relationships,
            f'{{{PKG_REL_NS}}}Relationship',
            Id='rId1',
            Type='http://schemas.openxmlformats.org/officeDocument/2006/relationships/vmlDrawing',
            Target='../drawings/vmlDrawing1.vml',
        )
        for index in range(1, len(controls) + 1):
            etree.SubElement(
                relationships,
                f'{{{PKG_REL_NS}}}Relationship',
                Id=f'rId{index + 1}',
                Type='http://schemas.microsoft.com/office/2006/relationships/ctrlProp',
                Target=f'../ctrlProps/ctrlProp{index}.xml',
            )
        output.writestr(
            'xl/worksheets/_rels/sheet1.xml.rels',
            etree.tostring(
                relationships,
                xml_declaration=True,
                encoding='UTF-8',
                standalone=True,
            ),
        )
        for index in range(1, len(controls) + 1):
            control_properties = etree.Element(
                f'{{{CONTROL_NS}}}formControlPr',
                nsmap={None: CONTROL_NS},
                objectType='CheckBox',
                lockText='1',
                noThreeD='1',
            )
            if index == 1:
                control_properties.set('checked', 'Checked')
            output.writestr(
                f'xl/ctrlProps/ctrlProp{index}.xml',
                etree.tostring(
                    control_properties,
                    xml_declaration=True,
                    encoding='UTF-8',
                    standalone=True,
                ),
            )
        output.writestr(
            'xl/drawings/vmlDrawing1.vml',
            etree.tostring(
                vml_root,
                xml_declaration=True,
                encoding='UTF-8',
                standalone=True,
            ),
        )
    base_path.unlink()


class AnalyzeSpreadsheetTests(unittest.TestCase):
    def test_complex_fixture_analysis_covers_form_options_and_hidden_sheet(self):
        sample_path = PROJECT_ROOT / 'samples' / 'complex-template.xlsx'

        analysis = analyze_spreadsheet(sample_path)

        fields = {field['label']: field for field in analysis['fields']}
        headers = {header['label']: header for header in analysis['headers']}
        self.assertEqual('Form', analysis['sheet_name'])
        self.assertEqual('B2', fields['Employee name']['input_cell'])
        self.assertEqual('placeholder', fields['Employee name']['source'])
        self.assertEqual('checkbox', fields['Persetujuan']['input_type'])
        self.assertEqual(
            ['Finance', 'Operations', 'Legal'],
            fields['Departemen']['options'],
        )
        self.assertEqual(
            ['Normal', 'Urgent', 'Deferred'],
            fields['Prioritas']['options'],
        )
        self.assertTrue(fields['Subdepartemen']['validation']['dependent'])
        self.assertEqual(
            'B3',
            fields['Subdepartemen']['validation']['parent_cell'],
        )
        self.assertEqual(
            ['Accounting', 'Payroll'],
            fields['Subdepartemen']['validation']['options_by_parent']['Finance'],
        )
        self.assertEqual(
            ['Travel', 'Meals', 'Supplies'],
            headers['Kategori']['options'],
        )
        self.assertIn('A6', [checkbox['cell'] for checkbox in analysis['checkboxes']])
        self.assertEqual(
            [
                {'name': 'Form', 'state': 'visible'},
                {'name': 'Choices', 'state': 'hidden'},
                {'name': 'Summary', 'state': 'visible'},
            ],
            analysis['workbook']['sheets'],
        )
        self.assertEqual(
            'hidden',
            analysis['workbook']['sheet_structures']['Choices']['sheet_state'],
        )
        self.assertEqual(
            'Synthetic text box fidelity check',
            analysis['workbook']['package_objects']['sheets']['Form']
            ['drawing_textboxes'][0]['text'],
        )
        self.assertIn(
            'drawing_textbox',
            [element['kind'] for element in analysis['unmapped_elements']],
        )
        self.assertIn('A1:E1', analysis['structure']['merged_ranges'])
        self.assertEqual("'Form'!$A$1:$H$11", analysis['structure']['print_area'])

    def test_complex_fixture_generation_preserves_non_value_structure(self):
        sample_path = PROJECT_ROOT / 'samples' / 'complex-template.xlsx'
        analysis = analyze_spreadsheet(sample_path)

        with tempfile.TemporaryDirectory() as temporary_directory:
            output_path = Path(temporary_directory) / 'round-trip.xlsx'
            generate_spreadsheet(sample_path, output_path, analysis, {}, [{}])

            with ZipFile(sample_path) as source_package, ZipFile(output_path) as output_package:
                self.assertEqual(
                    set(source_package.namelist()),
                    set(output_package.namelist()),
                )
                for part_name in source_package.namelist():
                    if part_name not in {
                        'xl/workbook.xml',
                        'xl/worksheets/sheet1.xml',
                    }:
                        self.assertEqual(
                            source_package.read(part_name),
                            output_package.read(part_name),
                            part_name,
                        )

            source = load_workbook(sample_path)
            generated = load_workbook(output_path)
            try:
                source_form = source['Form']
                generated_form = generated['Form']
                self.assertEqual(
                    set(source.sheetnames),
                    set(generated.sheetnames),
                )
                self.assertEqual(source_form.sheet_state, generated_form.sheet_state)
                self.assertEqual(
                    sorted(str(value) for value in source_form.merged_cells.ranges),
                    sorted(str(value) for value in generated_form.merged_cells.ranges),
                )
                self.assertEqual(
                    [str(value.sqref) for value in source_form.data_validations.dataValidation],
                    [str(value.sqref) for value in generated_form.data_validations.dataValidation],
                )
                self.assertEqual(
                    [str(value) for value in source_form.conditional_formatting],
                    [str(value) for value in generated_form.conditional_formatting],
                )
                self.assertEqual(
                    set(source.defined_names),
                    set(generated.defined_names),
                )
                self.assertEqual(str(source_form.print_area), str(generated_form.print_area))
                self.assertEqual(source_form.protection.sheet, generated_form.protection.sheet)
                self.assertEqual(source_form.column_dimensions['A'].width, generated_form.column_dimensions['A'].width)
                self.assertEqual(source_form.row_dimensions[10].height, generated_form.row_dimensions[10].height)
                self.assertEqual(len(source_form._images), len(generated_form._images))
                self.assertEqual(source_form['A1'].comment.text, generated_form['A1'].comment.text)
                self.assertEqual(
                    source_form.tables['Items'].ref,
                    generated_form.tables['Items'].ref,
                )
                self.assertEqual(
                    source_form.oddHeader.center.text,
                    generated_form.oddHeader.center.text,
                )
                self.assertEqual(
                    source_form.oddFooter.right.text,
                    generated_form.oddFooter.right.text,
                )
                self.assertEqual(source_form['A1'].style_id, generated_form['A1'].style_id)
            finally:
                source.close()
                generated.close()

    def test_checkbox_field_supports_multiple_selections_and_round_trip(self):
        sample_path = PROJECT_ROOT / 'samples' / 'complex-template.xlsx'
        analysis = analyze_spreadsheet(sample_path)
        checkbox_field = next(
            field for field in analysis['fields'] if field['source'] == 'checkbox'
        )
        values = {checkbox_field['key']: ['Ya', 'Tidak']}

        with tempfile.TemporaryDirectory() as temporary_directory:
            output_path = Path(temporary_directory) / 'checkboxes.xlsx'
            generate_spreadsheet(sample_path, output_path, analysis, values, [{}])
            workbook = load_workbook(output_path, data_only=False)
            try:
                self.assertEqual(
                    'Persetujuan: ☑ Ya  ☑ Tidak',
                    workbook['Form']['A6'].value,
                )
            finally:
                workbook.close()

            extracted = extract_spreadsheet_data(output_path, analysis)
            self.assertEqual(['Ya', 'Tidak'], extracted['fields'][checkbox_field['key']])

    def test_checkboxes_in_separate_cells_are_detected_and_written_back(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            template_path = Path(temporary_directory) / 'separate-checkboxes.xlsx'
            output_path = Path(temporary_directory) / 'generated-checkboxes.xlsx'
            workbook = Workbook()
            worksheet = workbook.active
            worksheet.title = 'Form'
            worksheet['A3'] = '□'
            worksheet['B3'] = 'Ya'
            worksheet['C3'] = '☐ Tidak'
            workbook.save(template_path)
            workbook.close()

            analysis = analyze_spreadsheet(template_path)
            checkbox_fields = [
                field for field in analysis['fields'] if field['source'] == 'checkbox'
            ]
            self.assertEqual(['Ya', 'Tidak'], [field['label'] for field in checkbox_fields])

            values = {
                field['key']: [field['label']]
                for field in checkbox_fields
            }
            generate_spreadsheet(template_path, output_path, analysis, values, [{}])
            workbook = load_workbook(output_path, data_only=False)
            try:
                self.assertEqual('☑', workbook['Form']['A3'].value)
                self.assertEqual('☑ Tidak', workbook['Form']['C3'].value)
            finally:
                workbook.close()

    def test_custom_checkbox_field_writes_and_extracts_selected_options(self):
        sample_path = PROJECT_ROOT / 'samples' / 'complex-template.xlsx'
        analysis = analyze_spreadsheet(sample_path)
        custom_field = {
            'key': 'custom_services',
            'label': 'Services',
            'cell': 'Z2',
            'input_type': 'checkbox',
            'options': ['Travel', 'Meals', 'Supplies'],
        }

        with tempfile.TemporaryDirectory() as temporary_directory:
            output_path = Path(temporary_directory) / 'custom-checkbox.xlsx'
            generate_spreadsheet(
                sample_path,
                output_path,
                analysis,
                {},
                [{}],
                [{**custom_field, 'value': ['Travel', 'Supplies']}],
            )
            workbook = load_workbook(output_path, data_only=False)
            try:
                self.assertEqual(
                    '☑ Travel  ☐ Meals  ☑ Supplies',
                    workbook['Form']['Z2'].value,
                )
            finally:
                workbook.close()

            extracted = extract_spreadsheet_data(
                output_path,
                analysis,
                [custom_field],
            )
            self.assertEqual(
                ['Travel', 'Supplies'],
                extracted['custom_fields'][0]['value'],
            )

    def test_reviewed_field_can_be_changed_to_checkbox(self):
        sample_path = PROJECT_ROOT / 'samples' / 'complex-template.xlsx'
        analysis = analyze_spreadsheet(sample_path)
        field = next(field for field in analysis['fields'] if field['source'] == 'placeholder')
        field['input_type'] = 'checkbox'
        field['options'] = ['On-site', 'Remote']

        with tempfile.TemporaryDirectory() as temporary_directory:
            output_path = Path(temporary_directory) / 'reviewed-checkbox.xlsx'
            generate_spreadsheet(
                sample_path,
                output_path,
                analysis,
                {field['key']: ['Remote']},
                [{}],
            )
            workbook = load_workbook(output_path, data_only=False)
            try:
                self.assertEqual('☐ On-site  ☑ Remote', workbook['Form']['B2'].value)
            finally:
                workbook.close()

            extracted = extract_spreadsheet_data(output_path, analysis)
            self.assertEqual(['Remote'], extracted['fields'][field['key']])

    def test_vml_checkbox_controls_are_toggled_without_writing_cell_text(self):
        with tempfile.TemporaryDirectory() as temporary_directory:
            template_path = Path(temporary_directory) / 'vml-checkbox.xlsx'
            output_path = Path(temporary_directory) / 'generated-vml-checkbox.xlsx'
            _create_vml_checkbox_template(template_path)
            analysis = analyze_spreadsheet(template_path)

            reason_field = next(
                field for field in analysis['fields']
                if field['label'] == 'Alasan'
            )
            priority_field = next(
                field for field in analysis['fields']
                if field['label'] == 'Prioritas'
            )
            self.assertEqual('form_control', reason_field['source'])
            self.assertEqual(['Baru', 'Perbaikan'], reason_field['options'])
            self.assertEqual(['Mendesak', 'Biasa'], priority_field['options'])

            generate_spreadsheet(
                template_path,
                output_path,
                analysis,
                {
                    reason_field['key']: ['Perbaikan'],
                    priority_field['key']: ['Mendesak'],
                },
                [{}],
            )

            workbook = load_workbook(output_path, data_only=False)
            try:
                self.assertIsNone(workbook['Form']['B3'].value)
                self.assertIsNone(workbook['Form']['B6'].value)
            finally:
                workbook.close()

            generated_controls = _xlsx_package_objects(output_path)['sheets']['Form'][
                'vml_objects'
            ]
            self.assertEqual(
                {
                    'Baru': False,
                    'Perbaikan': True,
                    'Mendesak': True,
                    'Biasa': False,
                },
                {
                    control['label']: control['checked']
                    for control in generated_controls
                },
            )
            with ZipFile(output_path) as generated_package:
                self.assertEqual(
                    [None, 'Checked', 'Checked', None],
                    [
                        etree.fromstring(
                            generated_package.read(
                                f'xl/ctrlProps/ctrlProp{index}.xml'
                            )
                        ).get('checked')
                        for index in range(1, 5)
                    ],
                )
            extracted = extract_spreadsheet_data(output_path, analysis)
            self.assertEqual(
                ['Perbaikan'],
                extracted['fields'][reason_field['key']],
            )
            self.assertEqual(
                ['Mendesak'],
                extracted['fields'][priority_field['key']],
            )

    def test_dynamic_rows_extend_totals_and_data_validation(self):
        sample_path = PROJECT_ROOT / 'samples' / 'complex-template.xlsx'
        analysis = analyze_spreadsheet(sample_path)
        values = {field['key']: '' for field in analysis['fields']}
        checkbox_field = next(field for field in analysis['fields'] if field['source'] == 'checkbox')
        values[checkbox_field['key']] = 'Ya'
        date_field = next(field for field in analysis['fields'] if field['label'] == 'Tanggal')
        values[date_field['key']] = '2026-03-08'
        items = [
            {
                'column_1': 'Train',
                'column_2': '2',
                'column_3': 'Travel',
                'column_4': '125',
            },
            {
                'column_1': 'Lunch',
                'column_2': '3',
                'column_3': 'Meals',
                'column_4': '20',
            },
            {
                'column_1': 'Paper',
                'column_2': '1',
                'column_3': 'Supplies',
                'column_4': '5',
            },
        ]

        with tempfile.TemporaryDirectory() as temporary_directory:
            output_path = Path(temporary_directory) / 'dynamic.xlsx'
            generate_spreadsheet(sample_path, output_path, analysis, values, items)
            workbook = load_workbook(output_path, data_only=False)
            try:
                worksheet = workbook['Form']
                self.assertEqual('Persetujuan: ☑ Ya  ☐ Tidak', worksheet['A6'].value)
                self.assertEqual('2026-03-08', worksheet['B4'].value.strftime('%Y-%m-%d'))
                source_workbook = load_workbook(sample_path, data_only=False)
                try:
                    self.assertEqual(
                        source_workbook['Form']['B4'].style_id,
                        worksheet['B4'].style_id,
                    )
                finally:
                    source_workbook.close()
                self.assertEqual('Train', worksheet['A10'].value)
                self.assertEqual('Lunch', worksheet['A11'].value)
                self.assertEqual('Paper', worksheet['A12'].value)
                self.assertEqual('=B10*D10', worksheet['E10'].value)
                self.assertEqual('=B11*D11', worksheet['E11'].value)
                self.assertEqual('=B12*D12', worksheet['E12'].value)
                self.assertEqual('=SUM(E10:E12)', worksheet['E13'].value)
                self.assertIn('A13:B13', [
                    str(value) for value in worksheet.merged_cells.ranges
                ])
                self.assertIn('C10:C12', [
                    str(value.sqref)
                    for value in worksheet.data_validations.dataValidation
                ])
                self.assertEqual("'Form'!$A$1:$H$13", str(worksheet.print_area))
                self.assertEqual('A9:E12', worksheet.tables['Items'].ref)
                self.assertIn(
                    'E10:E13',
                    [str(value.sqref) for value in worksheet.conditional_formatting],
                )
                self.assertTrue(workbook.calculation.fullCalcOnLoad)
                self.assertTrue(workbook.calculation.forceFullCalc)
                self.assertEqual('=Form!E13', workbook['Summary']['B1'].value)
                self.assertEqual(
                    "'Form'!$E$13",
                    workbook.defined_names['TotalCell'].attr_text,
                )
            finally:
                workbook.close()
            generated_analysis = analyze_spreadsheet(output_path)
            generated_textbox = generated_analysis['workbook']['package_objects']['sheets'][
                'Form'
            ]['drawing_textboxes'][0]
            self.assertEqual('Synthetic text box fidelity check', generated_textbox['text'])
            self.assertEqual(14, generated_textbox['to_row'])
            cached_workbook = load_workbook(output_path, data_only=True)
            try:
                self.assertIsNone(cached_workbook['Form']['E13'].value)
            finally:
                cached_workbook.close()

    def test_sample_template_includes_date_field(self):
        sample_path = PROJECT_ROOT / 'samples' / 'sample-reimbursement.xlsx'

        analysis = analyze_spreadsheet(sample_path)

        fields = {field['label']: field for field in analysis['fields']}
        self.assertEqual({'Nama', 'Departemen', 'Tanggal'}, set(fields))
        self.assertEqual('date', fields['Tanggal']['input_type'])
        self.assertEqual(5, len(analysis['headers']))
        self.assertFalse(analysis['headers'][-1]['editable'])

    def test_detects_additional_short_labels_without_treating_title_as_field(self):
        workbook = Workbook()
        worksheet = workbook.active
        worksheet['A1'] = 'Expense Request'
        worksheet['A2'] = 'NOMOR SURAT'
        worksheet['A3'] = 'Tanggal'
        worksheet['A5'] = 'Barang'
        worksheet['B5'] = 'Jumlah'
        worksheet['C5'] = 'Harga'
        worksheet['A6'] = None
        worksheet['B6'] = None
        worksheet['C6'] = None

        with tempfile.TemporaryDirectory() as temporary_directory:
            file_path = Path(temporary_directory) / 'template.xlsx'
            workbook.save(file_path)
            workbook.close()

            analysis = analyze_spreadsheet(file_path)

        self.assertEqual(
            ['NOMOR SURAT', 'Tanggal'],
            [field['label'] for field in analysis['fields']],
        )
        self.assertEqual('date', analysis['fields'][1]['input_type'])

    def test_selects_form_worksheet_over_guide_and_example_sheets(self):
        workbook = Workbook()
        guide = workbook.active
        guide.title = 'Panduan Pengisian'
        guide.append(['Panduan'])
        guide.append(['Langkah', 'Keterangan', 'Catatan', 'Contoh'])
        form = workbook.create_sheet('Form')
        form['A1'] = 'Form'
        form['A2'] = 'Departemen'
        form['A4'] = 'Nama Item'
        form['B4'] = 'Jumlah'
        form['C4'] = 'Satuan'
        example = workbook.create_sheet('Contoh Pengisian')
        example['A1'] = 'Contoh Pengisian'
        example['A3'] = 'Nama Item'
        example['B3'] = 'Jumlah'
        example['C3'] = 'Satuan'
        example['D3'] = 'Keterangan'

        with tempfile.TemporaryDirectory() as temporary_directory:
            file_path = Path(temporary_directory) / 'template.xlsx'
            workbook.save(file_path)
            workbook.close()
            analysis = analyze_spreadsheet(file_path)

        self.assertEqual('Form', analysis['sheet_name'])
        self.assertEqual(['Nama Item', 'Jumlah', 'Satuan'], [
            header['label'] for header in analysis['headers']
        ])
        self.assertEqual(['Departemen'], [field['label'] for field in analysis['fields']])

    def test_selects_form_section_and_ignores_guide_and_example_sections(self):
        workbook = Workbook()
        worksheet = workbook.active
        worksheet['A1'] = 'Panduan Pengisian'
        worksheet['A2'] = 'Langkah'
        worksheet['B2'] = 'Keterangan'
        worksheet['C2'] = 'Catatan'
        worksheet['A5'] = 'Form'
        worksheet['A6'] = 'Departemen'
        worksheet['A8'] = 'Nama Item'
        worksheet['B8'] = 'Jumlah'
        worksheet['C12'] = 'Contoh Pengisian'
        worksheet['A14'] = 'Nama Item'
        worksheet['B14'] = 'Jumlah'
        worksheet['C14'] = 'Satuan'
        worksheet['D14'] = 'Keterangan'

        with tempfile.TemporaryDirectory() as temporary_directory:
            file_path = Path(temporary_directory) / 'template.xlsx'
            workbook.save(file_path)
            workbook.close()
            analysis = analyze_spreadsheet(file_path)

        self.assertEqual(8, analysis['header_row'])
        self.assertEqual(['Nama Item', 'Jumlah'], [
            header['label'] for header in analysis['headers']
        ])
        self.assertEqual(['Departemen'], [field['label'] for field in analysis['fields']])

    def test_excel_options_are_detected_for_fields_and_item_columns(self):
        workbook = Workbook()
        worksheet = workbook.active
        worksheet['A2'] = 'Departemen'
        worksheet['A4'] = 'Barang'
        worksheet['B4'] = 'Prioritas'
        worksheet['C4'] = 'Jumlah'
        information_options = DataValidation(
            type='list',
            formula1='"Operasional,Keuangan"',
            allow_blank=True,
        )
        item_options = DataValidation(
            type='list',
            formula1='"Normal,Mendesak"',
            allow_blank=True,
        )
        worksheet.add_data_validation(information_options)
        worksheet.add_data_validation(item_options)
        information_options.add('B2')
        information_options.add('D2')
        item_options.add('B5')

        with tempfile.TemporaryDirectory() as temporary_directory:
            file_path = Path(temporary_directory) / 'template.xlsx'
            workbook.save(file_path)
            workbook.close()

            analysis = analyze_spreadsheet(
                file_path,
                custom_fields=[
                    {'key': 'project', 'label': 'Proyek', 'cell': 'D2'},
                ],
            )
            configured_analysis = analyze_spreadsheet(
                file_path,
                custom_fields=[
                    {'key': 'project', 'label': 'Proyek', 'cell': 'D2'},
                ],
                field_options={
                    'field_A2': ['Manajemen'],
                    'project': ['Proyek internal'],
                },
            )

        fields = {field['label']: field for field in analysis['fields']}
        headers = {header['label']: header for header in analysis['headers']}
        self.assertEqual(
            ['Operasional', 'Keuangan'],
            fields['Departemen']['options'],
        )
        self.assertEqual(['Normal', 'Mendesak'], headers['Prioritas']['options'])
        self.assertEqual([], analysis['custom_fields'][0]['options'])
        self.assertEqual(
            ['Manajemen'],
            configured_analysis['fields'][0]['options'],
        )
        self.assertEqual(
            ['Normal', 'Mendesak'],
            configured_analysis['headers'][1]['options'],
        )
        self.assertEqual(
            ['Proyek internal'],
            configured_analysis['custom_fields'][0]['options'],
        )

    def test_extracted_custom_fields_do_not_import_excel_dropdown_options(self):
        workbook = Workbook()
        worksheet = workbook.active
        worksheet['A3'] = 'Barang'
        worksheet['B3'] = 'Departemen'
        validation = DataValidation(type='list', formula1='"Operasional,Keuangan"')
        worksheet.add_data_validation(validation)
        validation.add('C2')

        with tempfile.TemporaryDirectory() as temporary_directory:
            file_path = Path(temporary_directory) / 'template.xlsx'
            workbook.save(file_path)
            workbook.close()
            analysis = analyze_spreadsheet(file_path)

            workbook = load_workbook(file_path)
            metadata = workbook.create_sheet('_DocuFill')
            metadata.append(['key', 'label', 'cell', 'input_type'])
            metadata.append(['project', 'Proyek', 'C2', 'text'])
            workbook.save(file_path)
            workbook.close()

            extracted = extract_spreadsheet_data(file_path, analysis)

        self.assertNotIn('options', extracted['custom_fields'][0])

    def test_generated_document_fills_detected_fields_and_copies_formula_rows(self):
        sample_path = PROJECT_ROOT / 'samples' / 'sample-reimbursement.xlsx'
        analysis = analyze_spreadsheet(sample_path)
        values_by_label = {
            'Nama': 'Reyval',
            'Departemen': 'Operasional',
            'Tanggal': '2026-11-20',
        }
        fields = {
            field['key']: values_by_label[field['label']]
            for field in analysis['fields']
        }
        items = [
            {
                'column_1': 'Transport',
                'column_2': '2',
                'column_3': 'trip',
                'column_4': '50000',
            },
            {
                'column_1': 'Konsumsi',
                'column_2': '1',
                'column_3': 'paket',
                'column_4': '25000',
            },
        ]

        with tempfile.TemporaryDirectory() as temporary_directory:
            output_path = Path(temporary_directory) / 'generated.xlsx'
            generate_spreadsheet(sample_path, output_path, analysis, fields, items)

            generated_data = extract_spreadsheet_data(output_path, analysis)
            workbook = load_workbook(output_path, data_only=False)
            try:
                worksheet = workbook['Reimbursement']
                self.assertEqual('=B6*D6', worksheet['E6'].value)
                self.assertEqual('=B7*D7', worksheet['E7'].value)
            finally:
                workbook.close()

        self.assertEqual(values_by_label, {
            field['label']: generated_data['fields'][field['key']]
            for field in analysis['fields']
        })
        self.assertEqual(items, generated_data['items'])

    def test_removed_form_fields_are_cleared_in_generated_document(self):
        sample_path = PROJECT_ROOT / 'samples' / 'sample-reimbursement.xlsx'
        analysis = analyze_spreadsheet(sample_path)
        hidden_key = analysis['fields'][0]['key']
        analysis['hidden_fields'] = [hidden_key]
        fields = {
            field['key']: (
                '2026-11-23'
                if field['input_type'] == 'date'
                else '42'
                if field['input_type'] == 'number'
                else f"Value for {field['label']}"
            )
            for field in analysis['fields']
        }

        with tempfile.TemporaryDirectory() as temporary_directory:
            output_path = Path(temporary_directory) / 'generated.xlsx'
            generate_spreadsheet(sample_path, output_path, analysis, fields, [{}])
            generated_data = extract_spreadsheet_data(output_path, analysis)

        self.assertEqual('', generated_data['fields'][hidden_key])
        for field in analysis['fields'][1:]:
            self.assertEqual(fields[field['key']], generated_data['fields'][field['key']])


if __name__ == '__main__':
    unittest.main()
