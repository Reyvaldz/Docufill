from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from openpyxl import load_workbook
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app import main
from app.database import Base
from app.models import Category, Template
from app.spreadsheets import analyze_spreadsheet, generate_spreadsheet


PROJECT_ROOT = Path(__file__).resolve().parents[2]
FIXTURE_PATH = PROJECT_ROOT / 'samples' / 'merged-cells-template.xlsx'


def test_analysis_canonicalizes_merged_fields_and_warns_for_shared_range():
    analysis = analyze_spreadsheet(FIXTURE_PATH)
    fields = {field['label']: field for field in analysis['fields']}

    assert fields['Nama Pemohon']['input_cell'] == 'B2'
    assert fields['Nama Pemohon']['merged_range'] == 'B2:D2'
    assert fields['Tanggal']['input_cell'] == 'B3'
    assert fields['Tanggal']['merged_range'] == 'B3:B4'
    assert fields['Departemen']['input_cell'] == 'B3'
    assert fields['Departemen']['merged_range'] == 'B3:B4'
    assert fields['Tujuan']['input_cell'] == 'B6'
    assert fields['Tujuan']['merged_range'] == 'B6:C7'
    assert any(
        warning['kind'] == 'merged_field_collision'
        and 'Tanggal' in warning['message']
        and 'Departemen' in warning['message']
        and 'B3:B4' in warning['message']
        for warning in analysis['unmapped_elements']
    )


def test_generation_normalizes_interior_cells_and_preserves_template_structure():
    analysis = analyze_spreadsheet(FIXTURE_PATH)
    analysis['fields'] = [
        field for field in analysis['fields']
        if field['label'] != 'Departemen'
    ]
    interior_cells = {
        'Nama Pemohon': 'D2',
        'Tanggal': 'B4',
        'Tujuan': 'C7',
    }
    values = {}
    for field in analysis['fields']:
        values[field['key']] = (
            '2026-04-15'
            if field['input_type'] == 'date'
            else f"Nilai {field['label']}"
        )
        field['input_cell'] = interior_cells[field['label']]

    with TemporaryDirectory() as temporary_directory:
        output_path = Path(temporary_directory) / 'merged-output.xlsx'
        generate_spreadsheet(FIXTURE_PATH, output_path, analysis, values, [{}])

        source = load_workbook(FIXTURE_PATH)
        generated = load_workbook(output_path)
        try:
            source_sheet = source['Form']
            generated_sheet = generated['Form']
            assert generated_sheet['B2'].value == 'Nilai Nama Pemohon'
            assert generated_sheet['B3'].value == '2026-04-15'
            assert generated_sheet['B6'].value == 'Nilai Tujuan'
            assert set(generated_sheet.merged_cells.ranges) == set(
                source_sheet.merged_cells.ranges
            )
            assert generated_sheet.column_dimensions['A'].width == (
                source_sheet.column_dimensions['A'].width
            )
            assert generated_sheet.column_dimensions['B'].width == (
                source_sheet.column_dimensions['B'].width
            )
            assert generated_sheet['B2'].style_id == source_sheet['B2'].style_id
        finally:
            source.close()
            generated.close()


def test_template_settings_patch_succeeds_with_merged_field_collision():
    engine = create_engine('sqlite://')
    Base.metadata.create_all(bind=engine)
    session = sessionmaker(bind=engine)()
    category = Category(name='Merged-cell test')
    session.add(category)
    session.commit()
    template = Template(
        name='Merged-cell template',
        category_id=category.id,
        file_name=FIXTURE_PATH.name,
    )
    session.add(template)
    session.commit()

    try:
        with TemporaryDirectory() as temporary_directory:
            template_dir = Path(temporary_directory)
            (template_dir / FIXTURE_PATH.name).write_bytes(FIXTURE_PATH.read_bytes())
            with patch.object(main, 'TEMPLATE_DIR', template_dir):
                result = main.update_template_fields(
                    template.id,
                    {
                        'custom_fields': [],
                        'field_options': {},
                        'hidden_fields': [],
                    },
                    session,
                )
                analysis = main._load_template_analysis(
                    template,
                    template_dir / FIXTURE_PATH.name,
                )

        assert result['id'] == template.id
        assert any(
            warning['kind'] == 'merged_field_collision'
            for warning in analysis['unmapped_elements']
        )
    finally:
        session.close()
        Base.metadata.drop_all(bind=engine)
        engine.dispose()
