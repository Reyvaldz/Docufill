from __future__ import annotations

import re
import posixpath
from datetime import date
from math import isfinite
from pathlib import Path
from zipfile import ZipFile

from lxml import etree
from openpyxl.cell import Cell
from openpyxl.cell.cell import MergedCell
from openpyxl import load_workbook
from openpyxl.utils.cell import column_index_from_string, coordinate_to_tuple, get_column_letter, range_boundaries
from openpyxl.utils.datetime import to_excel
from openpyxl.styles.numbers import is_date_format
from openpyxl.worksheet.formula import ArrayFormula, DataTableFormula
from openpyxl.worksheet.worksheet import Worksheet

from .spreadsheet_package import write_spreadsheet_package

_PLACEHOLDER_PATTERN = re.compile(r'\{\{\s*([^{}]+?)\s*\}\}')
_CHECKBOX_PATTERN = re.compile(r'☐|☑|☒|□|■|\[\s*[xX ]\s*\]')


def analyze_spreadsheet(
    file_path: Path,
    include_existing_fields: bool = False,
    custom_fields: list[dict] | None = None,
    field_options: dict[str, list[str]] | None = None,
    hidden_fields: list[str] | None = None,
) -> dict:
    has_field_options = field_options is not None
    field_options = field_options or {}
    workbook = load_workbook(file_path)
    try:
        targets = _form_analysis_targets(workbook)
        candidates = []
        for worksheet, start_row, end_row in targets:
            analysis = _analyze_worksheet(
                workbook,
                worksheet,
                include_existing_fields,
                field_options,
                start_row,
                end_row,
            )
            if analysis['headers'] or analysis['fields']:
                analysis['section'] = {
                    'start_row': start_row,
                    'end_row': end_row,
                }
                analysis['sheet_state'] = worksheet.sheet_state
                analysis['structure'] = _worksheet_structure(workbook, worksheet)
                candidates.append(analysis)

        workbook_structure = _workbook_structure(workbook)
        package_objects = _xlsx_package_objects(file_path)
        workbook_structure['package_objects'] = package_objects
        mapped_vml_controls = {}
        for candidate in candidates:
            worksheet = workbook[candidate['sheet_name']]
            vml_objects = package_objects['sheets'].get(
                candidate['sheet_name'],
                {},
            ).get('vml_objects', [])
            mapped_vml_controls[candidate['sheet_name']] = _map_vml_checkbox_fields(
                candidate,
                worksheet,
                vml_objects,
                field_options,
            )
        package_warnings = []
        for sheet_name, objects in package_objects['sheets'].items():
            sheet_warnings = []
            mapped_ids = mapped_vml_controls.get(sheet_name, set())
            mapped_control_numbers = {
                shape_id.removeprefix('_x0000_s')
                for shape_id in mapped_ids
            }
            for textbox in objects['drawing_textboxes']:
                sheet_warnings.append(
                    {
                        'kind': 'drawing_textbox',
                        'cell': (
                            f"{get_column_letter(textbox['column'])}{textbox['row']}"
                            if textbox['column'] and textbox['row']
                            else None
                        ),
                        'message': 'Kotak teks DrawingML belum dipetakan ke field formulir.',
                    }
                )
            for control in objects['form_controls']:
                if str(control['shape_id']) in mapped_control_numbers:
                    continue
                sheet_warnings.append(
                    {
                        'kind': 'form_control',
                        'cell': None,
                        'message': (
                            f"Form control {control['name'] or control['shape_id'] or ''} "
                            'belum dipetakan ke field formulir.'
                        ),
                    }
                )
            for vml_object in objects['vml_objects']:
                if vml_object['object_type'] == 'Note':
                    continue
                if vml_object['id'] in mapped_ids:
                    continue
                sheet_warnings.append(
                    {
                        'kind': 'vml_control',
                        'cell': (
                            f"{get_column_letter(vml_object['column'])}{vml_object['row']}"
                            if vml_object['column'] and vml_object['row']
                            else None
                        ),
                        'message': (
                            f"Objek VML {vml_object['object_type'] or ''} "
                            'belum dipetakan ke field formulir.'
                        ),
                    }
                )
            package_warnings.extend(sheet_warnings)
            for candidate in candidates:
                if candidate['sheet_name'] == sheet_name:
                    candidate['structure']['package_objects'] = objects
                    candidate['unmapped_elements'].extend(sheet_warnings)
        package_warnings.extend(
            {
                'kind': 'activex',
                'cell': None,
                'message': f'Bagian ActiveX {part} belum dipetakan ke field formulir.',
            }
            for part in package_objects['activex_parts']
        )

        if not candidates:
            return {
                'version': 3,
                'sheet_name': None,
                'header_row': None,
                'headers': [],
                'fields': [],
                'custom_fields': [],
                'diagnostics': ['Tidak ditemukan area Form yang bisa dipetakan.'],
                'unmapped_elements': package_warnings,
                'sheets': [],
                'workbook': workbook_structure,
            }

        primary = max(
            candidates,
            key=lambda item: (
                _is_form_worksheet(item['sheet_name']),
                len(item['fields']) * 100 + len(item['headers']),
                item['sheet_name'] == workbook.active.title,
            ),
        )
        if custom_fields is not None:
            primary['custom_fields'] = [
                {
                    **field,
                    'options': field_options.get(field['key'], []),
                }
                for field in custom_fields
            ]
        result = {
            **primary,
            'version': 3,
            'sheets': candidates,
            'workbook': workbook_structure,
            'unmapped_elements': primary['unmapped_elements'],
        }
        if has_field_options:
            result['field_options'] = field_options
        if hidden_fields is not None:
            result['hidden_fields'] = hidden_fields
        return result
    finally:
        workbook.close()


def _form_analysis_targets(workbook) -> list[tuple[Worksheet, int, int]]:
    visible_sheets = [sheet for sheet in workbook.worksheets if sheet.sheet_state == 'visible']
    form_sheets = [
        worksheet
        for worksheet in visible_sheets
        if _is_form_worksheet(worksheet.title)
    ]
    alternate_forms = [
        worksheet for worksheet in visible_sheets
        if _normalized_section_title(worksheet.title) in {'input', 'pengajuan'}
    ]
    sections = [
        (worksheet, start, end)
        for worksheet in visible_sheets
        for start, end in _form_section_ranges(worksheet)
    ]
    if form_sheets or (alternate_forms and not sections):
        targets = []
        for worksheet in [*form_sheets, *alternate_forms]:
            form_sections = _form_section_ranges(worksheet)
            targets.extend(
                (worksheet, start, end)
                for start, end in (form_sections or [(1, worksheet.max_row)])
            )
        return targets
    if sections:
        return sections
    return [
        (worksheet, 1, worksheet.max_row)
        for worksheet in visible_sheets
        if not _is_other_section_title(worksheet.title)
    ]


def _worksheet_structure(workbook, worksheet: Worksheet) -> dict:
    formulas = [
        _formula_record(cell)
        for cell in worksheet._cells.values()
        if cell.data_type == 'f'
    ]
    validations = []
    for validation in worksheet.data_validations.dataValidation:
        options = []
        if validation.type == 'list':
            options = _resolve_list_formula(
                workbook,
                worksheet,
                validation.formula1,
                set(),
            )
        validations.append(
            {
                'type': validation.type,
                'operator': validation.operator,
                'formula1': validation.formula1,
                'formula2': validation.formula2,
                'ranges': sorted(str(value) for value in validation.sqref.ranges),
                'allow_blank': validation.allow_blank,
                'options': options,
                'dependent': bool(
                    validation.formula1
                    and re.search(r'\b(?:INDIRECT|OFFSET)\s*\(', validation.formula1, re.I)
                ),
            }
        )
    conditional_formats = []
    for cell_range, rules in worksheet.conditional_formatting._cf_rules.items():
        conditional_formats.append(
            {
                'range': str(cell_range.sqref),
                'rules': [
                    {
                        'type': rule.type,
                        'operator': rule.operator,
                        'formula': list(rule.formula or []),
                    }
                    for rule in rules
                ],
            }
        )
    names = [
        {'name': name, 'formula': defined_name.attr_text}
        for name, defined_name in workbook.defined_names.items()
    ]
    names.extend(
        {'name': name, 'formula': defined_name.attr_text, 'scope': worksheet.title}
        for name, defined_name in worksheet.defined_names.items()
    )
    images = [
        {
            'anchor': getattr(getattr(image, 'anchor', None), '_from', None).row
            if getattr(getattr(image, 'anchor', None), '_from', None)
            else None,
            'format': image.format,
        }
        for image in worksheet._images
    ]
    comments = [
        {
            'cell': cell.coordinate,
            'author': cell.comment.author,
            'text': cell.comment.text,
        }
        for cell in worksheet._cells.values()
        if cell.comment is not None
    ]
    return {
        'sheet_state': worksheet.sheet_state,
        'merged_ranges': sorted(str(value) for value in worksheet.merged_cells.ranges),
        'data_validations': validations,
        'conditional_formatting': conditional_formats,
        'formulas': formulas,
        'named_ranges': names,
        'print_area': str(worksheet.print_area),
        'print_title_rows': worksheet.print_title_rows,
        'print_title_cols': worksheet.print_title_cols,
        'sheet_protected': worksheet.protection.sheet,
        'locked_cells': sum(
            1
            for cell in worksheet._cells.values()
            if cell.protection.locked
        ),
        'images': images,
        'comments': comments,
        'tables': [
            {'name': table.name, 'ref': table.ref}
            for table in worksheet.tables.values()
        ],
        'header_footer': {
            'odd_header': _header_footer_record(worksheet.oddHeader),
            'odd_footer': _header_footer_record(worksheet.oddFooter),
            'even_header': _header_footer_record(worksheet.evenHeader),
            'even_footer': _header_footer_record(worksheet.evenFooter),
            'first_header': _header_footer_record(worksheet.firstHeader),
            'first_footer': _header_footer_record(worksheet.firstFooter),
        },
        'print_settings': {
            'orientation': worksheet.page_setup.orientation,
            'paper_size': worksheet.page_setup.paperSize,
            'fit_to_width': worksheet.page_setup.fitToWidth,
            'fit_to_height': worksheet.page_setup.fitToHeight,
            'horizontal_centered': worksheet.print_options.horizontalCentered,
            'vertical_centered': worksheet.print_options.verticalCentered,
        },
        'column_dimensions': {
            key: {'width': value.width, 'hidden': value.hidden}
            for key, value in worksheet.column_dimensions.items()
            if value.width is not None or value.hidden
        },
        'row_dimensions': {
            str(key): {'height': value.height, 'hidden': value.hidden}
            for key, value in worksheet.row_dimensions.items()
            if value.height is not None or value.hidden
        },
    }


def _formula_record(cell: Cell) -> dict:
    formula = cell.value
    record = {
        'cell': cell.coordinate,
        'number_format': cell.number_format,
    }
    if isinstance(formula, ArrayFormula):
        record.update(
            {
                'formula': formula.text,
                'formula_type': 'array',
                'ref': formula.ref,
            }
        )
    elif isinstance(formula, DataTableFormula):
        record.update(
            {
                'formula': None,
                'formula_type': 'data_table',
                'ref': formula.ref,
                'attributes': {
                    'ca': formula.ca,
                    'dt2D': formula.dt2D,
                    'dtr': formula.dtr,
                    'r1': formula.r1,
                    'r2': formula.r2,
                    'del1': formula.del1,
                    'del2': formula.del2,
                },
            }
        )
    else:
        record['formula'] = formula
    return record


def _header_footer_record(section) -> dict:
    return {
        'left': section.left.text,
        'center': section.center.text,
        'right': section.right.text,
    }


def _workbook_structure(workbook) -> dict:
    return {
        'sheets': [
            {'name': worksheet.title, 'state': worksheet.sheet_state}
            for worksheet in workbook.worksheets
        ],
        'named_ranges': [
            {'name': name, 'formula': defined_name.attr_text}
            for name, defined_name in workbook.defined_names.items()
        ],
        'sheet_structures': {
            worksheet.title: _worksheet_structure(workbook, worksheet)
            for worksheet in workbook.worksheets
        },
        'calculation': {
            'mode': workbook.calculation.calcMode,
            'full_calc_on_load': workbook.calculation.fullCalcOnLoad,
            'force_full_calc': workbook.calculation.forceFullCalc,
        },
    }


def _xlsx_package_objects(file_path: Path) -> dict:
    main_ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
    rel_ns = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
    package_rel_ns = 'http://schemas.openxmlformats.org/package/2006/relationships'
    drawing_ns = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing'
    drawing_text_ns = 'http://schemas.openxmlformats.org/drawingml/2006/main'
    vml_ns = 'urn:schemas-microsoft-com:vml'
    excel_ns = 'urn:schemas-microsoft-com:office:excel'

    def part_path(base_part: str, target: str) -> str:
        return posixpath.normpath(
            target.lstrip('/')
            if target.startswith('/')
            else posixpath.join(posixpath.dirname(base_part), target)
        )

    with ZipFile(file_path) as package:
        names = set(package.namelist())
        workbook_root = etree.fromstring(package.read('xl/workbook.xml'))
        workbook_rels = etree.fromstring(
            package.read('xl/_rels/workbook.xml.rels')
        )
        relationships = {
            relationship.get('Id'): relationship.get('Target')
            for relationship in workbook_rels.findall(
                f'{{{package_rel_ns}}}Relationship'
            )
        }
        sheets = {}
        for sheet in workbook_root.findall(f'.//{{{main_ns}}}sheet'):
            sheet_name = sheet.get('name')
            target = relationships.get(sheet.get(f'{{{rel_ns}}}id'))
            if not target:
                continue
            sheet_part = (
                target.lstrip('/')
                if target.startswith('/')
                else posixpath.normpath(posixpath.join('xl', target))
            )
            sheet_root = etree.fromstring(package.read(sheet_part))
            controls = [
                {
                    'name': control.get('name'),
                    'shape_id': control.get('shapeId'),
                    'relationship_id': control.get(f'{{{rel_ns}}}id'),
                }
                for control in sheet_root.findall(f'.//{{{main_ns}}}control')
            ]
            drawing_textboxes = []
            vml_objects = []
            rels_path = f'{posixpath.dirname(sheet_part)}/_rels/{posixpath.basename(sheet_part)}.rels'
            if rels_path in names:
                sheet_rels = etree.fromstring(package.read(rels_path))
                for relationship in sheet_rels.findall(
                    f'{{{package_rel_ns}}}Relationship'
                ):
                    relationship_type = relationship.get('Type', '')
                    target_path = part_path(
                        sheet_part,
                        relationship.get('Target', ''),
                    )
                    if relationship_type.endswith('/drawing') and target_path in names:
                        drawing = etree.fromstring(package.read(target_path))
                        for shape in drawing.findall(f'.//{{{drawing_ns}}}sp'):
                            properties = shape.find(
                                f'{{{drawing_ns}}}nvSpPr/{{{drawing_ns}}}cNvSpPr'
                            )
                            if properties is None or properties.get('txBox') != '1':
                                continue
                            anchor = shape.getparent()
                            marker = anchor.find(f'{{{drawing_ns}}}from')
                            end_marker = anchor.find(f'{{{drawing_ns}}}to')
                            text_body = shape.find(f'{{{drawing_ns}}}txBody')
                            drawing_textboxes.append(
                                {
                                    'name': shape.find(
                                        f'{{{drawing_ns}}}nvSpPr/{{{drawing_ns}}}cNvPr'
                                    ).get('name'),
                                    'row': (
                                        int(marker.find(f'{{{drawing_ns}}}row').text) + 1
                                        if marker is not None
                                        and marker.find(f'{{{drawing_ns}}}row') is not None
                                        else None
                                    ),
                                    'column': (
                                        int(marker.find(f'{{{drawing_ns}}}col').text) + 1
                                        if marker is not None
                                        and marker.find(f'{{{drawing_ns}}}col') is not None
                                        else None
                                    ),
                                    'to_row': (
                                        int(end_marker.find(f'{{{drawing_ns}}}row').text) + 1
                                        if end_marker is not None
                                        and end_marker.find(f'{{{drawing_ns}}}row') is not None
                                        else None
                                    ),
                                    'to_column': (
                                        int(end_marker.find(f'{{{drawing_ns}}}col').text) + 1
                                        if end_marker is not None
                                        and end_marker.find(f'{{{drawing_ns}}}col') is not None
                                        else None
                                    ),
                                    'text': ''.join(
                                        text.text or ''
                                        for text in text_body.findall(
                                            f'.//{{{drawing_text_ns}}}t'
                                        )
                                    )
                                    if text_body is not None
                                    else '',
                                }
                            )
                    elif relationship_type.endswith('/vmlDrawing') and target_path in names:
                        drawing = etree.fromstring(package.read(target_path))
                        for shape in drawing.findall(f'.//{{{vml_ns}}}shape'):
                            client_data = shape.find(f'{{{excel_ns}}}ClientData')
                            if client_data is None:
                                continue
                            row = client_data.find(f'{{{excel_ns}}}Row')
                            column = client_data.find(f'{{{excel_ns}}}Column')
                            anchor = client_data.find(f'{{{excel_ns}}}Anchor')
                            anchor_parts = (
                                [
                                    int(part.strip())
                                    for part in anchor.text.split(',')
                                ]
                                if anchor is not None and anchor.text
                                else []
                            )
                            textbox = shape.find(f'{{{vml_ns}}}textbox')
                            label = (
                                ' '.join(''.join(textbox.itertext()).split())
                                if textbox is not None
                                else ''
                            )
                            vml_objects.append(
                                {
                                    'id': shape.get('id'),
                                    'object_type': client_data.get('ObjectType'),
                                    'row': (
                                        int(row.text) + 1
                                        if row is not None and row.text
                                        else anchor_parts[2] + 1
                                        if len(anchor_parts) >= 4
                                        else None
                                    ),
                                    'column': (
                                        int(column.text) + 1
                                        if column is not None and column.text
                                        else anchor_parts[0] + 1
                                        if len(anchor_parts) >= 4
                                        else None
                                    ),
                                    'label': label,
                                    'checked': client_data.findtext(
                                        f'{{{excel_ns}}}Checked'
                                    )
                                    in {'1', 'true', 'True'},
                                }
                            )
            sheets[sheet_name] = {
                'form_controls': controls,
                'drawing_textboxes': drawing_textboxes,
                'vml_objects': vml_objects,
            }
        return {
            'sheets': sheets,
            'activex_parts': sorted(
                name for name in names if name.startswith('xl/activeX/')
            ),
            'ole_parts': sorted(
                name for name in names if name.startswith('xl/embeddings/')
            ),
            'theme': _xlsx_theme(package, names),
        }


def _map_vml_checkbox_fields(
    analysis: dict,
    worksheet: Worksheet,
    vml_objects: list[dict],
    field_options: dict[str, list[str]],
) -> set[str]:
    checkbox_objects = [
        item
        for item in vml_objects
        if item['object_type'] == 'Checkbox'
        and item.get('id')
        and item.get('label')
        and item.get('row')
        and item.get('column')
    ]
    fields_by_key = {
        field['key']: field
        for field in analysis['fields']
        if field.get('input_cell')
    }
    assignments: dict[str, list[dict]] = {}
    for control in checkbox_objects:
        nearest_field = None
        nearest_distance = None
        for field in fields_by_key.values():
            row, column = coordinate_to_tuple(field['input_cell'])
            row_distance = abs(control['row'] - row)
            column_distance = abs(control['column'] - column)
            if row_distance > 2 or column_distance > 8:
                continue
            distance = (row_distance, row_distance + column_distance)
            if nearest_distance is None or distance < nearest_distance:
                nearest_field = field
                nearest_distance = distance
        if nearest_field is not None:
            assignments.setdefault(nearest_field['key'], []).append(control)

    mapped_ids = set()
    for key, controls in assignments.items():
        field = fields_by_key[key]
        controls.sort(key=lambda item: (item['row'], item['column'], item['id']))
        labels = [control['label'] for control in controls]
        configured_options = field_options.get(key)
        field['options'] = (
            configured_options
            if configured_options and len(configured_options) == len(labels)
            else labels
        )
        field['source'] = 'form_control'
        field['input_type'] = 'checkbox'
        field['checkbox_controls'] = [
            {'shape_id': control['id'], 'label': control['label']}
            for control in controls
        ]
        field['label'] = _left_label_for_cell(
            worksheet,
            field['input_cell'],
        ) or field['label']
        field['confidence'] = max(field.get('confidence', 0), 0.95)
        mapped_ids.update(control['id'] for control in controls)
    return mapped_ids


def _left_label_for_cell(worksheet: Worksheet, input_cell: str) -> str:
    row, column = coordinate_to_tuple(input_cell)
    for column_index in range(column - 1, max(0, column - 9), -1):
        value = worksheet.cell(row, column_index).value
        if (
            isinstance(value, str)
            and value.strip()
            and not value.startswith('=')
            and not _CHECKBOX_PATTERN.search(value)
            and not _PLACEHOLDER_PATTERN.fullmatch(value.strip())
        ):
            return value.strip().rstrip(':').strip()
    return ''


def _xlsx_theme(package: ZipFile, names: set[str]) -> dict | None:
    theme_path = 'xl/theme/theme1.xml'
    if theme_path not in names:
        return None
    root = etree.fromstring(package.read(theme_path))
    drawing_ns = 'http://schemas.openxmlformats.org/drawingml/2006/main'
    color_scheme = root.find(f'.//{{{drawing_ns}}}clrScheme')
    font_scheme = root.find(f'.//{{{drawing_ns}}}fontScheme')
    colors = {}
    if color_scheme is not None:
        for color in list(color_scheme):
            entry = next(iter(color), None)
            if entry is not None:
                colors[etree.QName(color).localname] = (
                    entry.get('lastClr') or entry.get('val')
                )
    fonts = {}
    if font_scheme is not None:
        for font_type in ('majorFont', 'minorFont'):
            font = font_scheme.find(f'{{{drawing_ns}}}{font_type}')
            latin = (
                font.find(f'{{{drawing_ns}}}latin')
                if font is not None
                else None
            )
            if latin is not None:
                fonts[font_type] = latin.get('typeface')
    return {
        'name': color_scheme.get('name') if color_scheme is not None else None,
        'colors': colors,
        'fonts': fonts,
    }


def _normalized_section_title(value: str) -> str:
    return re.sub(r'[^a-z0-9]+', ' ', value.casefold()).strip()


def _is_form_worksheet(title: str) -> bool:
    normalized = _normalized_section_title(title)
    if normalized.startswith(('panduan', 'contoh')):
        return False
    return (
        normalized == 'form'
        or normalized.startswith(('form ', 'formulir', 'bagian form'))
        or normalized.endswith(' form')
    )


def _is_form_section_title(value: str) -> bool:
    normalized = _normalized_section_title(value)
    if normalized.startswith(('panduan', 'contoh')):
        return False
    return (
        normalized == 'form'
        or normalized.startswith(('form ', 'formulir', 'bagian form'))
        or normalized.endswith(' form')
    )


def _is_other_section_title(value: str) -> bool:
    normalized = _normalized_section_title(value)
    return normalized.startswith(('panduan', 'contoh'))


def _has_section_titles(worksheet: Worksheet) -> bool:
    return any(
        isinstance(cell.value, str)
        and (_is_form_section_title(cell.value) or _is_other_section_title(cell.value))
        for cell in worksheet._cells.values()
    )


def _form_section_ranges(worksheet: Worksheet) -> list[tuple[int, int]]:
    form_rows = set()
    boundary_rows = set()
    for cell in worksheet._cells.values():
        if not isinstance(cell.value, str):
            continue
        if _is_form_section_title(cell.value):
            form_rows.add(cell.row)
        elif _is_other_section_title(cell.value):
            boundary_rows.add(cell.row)

    section_rows = sorted(form_rows | boundary_rows)
    ranges = []
    for form_row in sorted(form_rows):
        next_section_row = next(
            (row for row in section_rows if row > form_row),
            worksheet.max_row + 1,
        )
        start_row = form_row + 1
        end_row = next_section_row - 1
        if start_row <= end_row:
            ranges.append((start_row, end_row))
    return ranges


def _input_column_hidden(worksheet: Worksheet, column: int) -> bool:
    for key, dimension in worksheet.column_dimensions.items():
        if dimension.hidden:
            first = dimension.min or column_index_from_string(key)
            if first <= column <= (dimension.max or first):
                return True
    return False


def _input_slot_evidence(worksheet: Worksheet, cell: Cell, merged: str | None) -> bool:
    return bool(
        merged
        or _validation_for_cell(worksheet, cell.coordinate)
        or cell.number_format != 'General'
        or cell.fill.patternType
        or any(side and side.style for side in (
            cell.border.left, cell.border.right, cell.border.top, cell.border.bottom,
        ))
    )


def _analyze_worksheet(
    workbook,
    worksheet: Worksheet,
    include_existing_fields: bool = False,
    field_options: dict[str, list[str]] | None = None,
    start_row: int = 1,
    end_row: int | None = None,
) -> dict:
    field_options = field_options or {}
    end_row = min(end_row or worksheet.max_row, worksheet.max_row)
    max_column = _last_content_column(worksheet)
    merged_ranges = [
        {
            'bounds': range_boundaries(merged_range.coord),
            'anchor': merged_range.start_cell.coordinate,
        }
        for merged_range in worksheet.merged_cells.ranges
    ]

    header_candidates = []
    for row_index in range(start_row, end_row + 1):
        run = []
        runs = []
        for column_index in range(1, max_column + 1):
            cell = worksheet.cell(row_index, column_index)
            if isinstance(cell.value, str) and cell.value.strip():
                run.append(column_index)
            else:
                if len(run) >= 2:
                    runs.append(run)
                run = []
        if len(run) >= 2:
            runs.append(run)
        for columns in runs:
            headers = []
            for column_index in columns:
                cell = worksheet.cell(row_index, column_index)
                label = str(cell.value).strip()
                prototype = worksheet.cell(row_index + 1, column_index)
                validation = _validation_for_cell(worksheet, prototype.coordinate)
                input_type = _infer_input_type(label, prototype, validation)
                headers.append(
                    {
                        'key': f'column_{column_index}',
                        'label': label,
                        'column': column_index,
                        'cell': cell.coordinate,
                        'prototype_cell': prototype.coordinate,
                        'editable': (
                            input_type != 'sequence'
                            and prototype.data_type != 'f'
                        ),
                        'input_type': input_type,
                        'options': field_options.get(
                            f'column_{column_index}',
                            (
                                _list_validation_options(
                                    workbook,
                                    worksheet,
                                    prototype.coordinate,
                                )
                                if validation and validation.type == 'list'
                                else []
                            ),
                        ),
                        'number_format': prototype.number_format,
                        'validation': _validation_record(
                            workbook,
                            worksheet,
                            validation,
                        ),
                    }
                )
            header_candidates.append(
                {
                    'header_row': row_index,
                    'headers': headers,
                }
            )

    header_candidate = max(
        header_candidates,
        key=lambda candidate: (
            len(candidate['headers']),
            candidate['header_row'],
        ),
        default=None,
    )
    header_row = (
        header_candidate['header_row']
        if header_candidate
        else end_row + 1
    )
    headers = header_candidate['headers'] if header_candidate else []
    fields = []
    seen_targets = set()
    checkbox_groups = _checkbox_groups(
        worksheet,
        start_row,
        end_row,
        max_column,
    )
    checkbox_cells = _checkbox_markers(worksheet, start_row, end_row, max_column)
    for cell in sorted(worksheet._cells.values(), key=lambda value: (value.row, value.column)):
        if not start_row <= cell.row <= end_row or not isinstance(cell.value, str):
            continue
        placeholder = _PLACEHOLDER_PATTERN.fullmatch(cell.value.strip())
        if placeholder:
            validation = _validation_for_cell(worksheet, cell.coordinate)
            fields.append(
                {
                    'key': f'placeholder_{cell.coordinate}',
                    'label': placeholder.group(1).strip().replace('_', ' ').capitalize(),
                    'row': cell.row,
                    'column': cell.column,
                    'label_cell': cell.coordinate,
                    'input_cell': cell.coordinate,
                    'input_type': _infer_input_type(
                        placeholder.group(1),
                        cell,
                        validation,
                    ),
                    'options': field_options.get(
                        f'placeholder_{cell.coordinate}',
                        _list_validation_options(
                            workbook,
                            worksheet,
                            cell.coordinate,
                        ),
                    ),
                    'number_format': cell.number_format,
                    'validation': _validation_record(workbook, worksheet, validation),
                    'source': 'placeholder',
                    'confidence': 1.0,
                    'included': True,
                }
            )
            seen_targets.add(cell.coordinate)

    for group in checkbox_groups:
        key = f"checkbox_{group['cell']}"
        fields.append(
            {
                'key': key,
                'label': group['label'],
                'row': group['row'],
                'column': group['column'],
                'label_cell': group['cell'],
                'input_cell': group['cell'],
                'input_type': 'checkbox',
                'options': field_options.get(
                    key,
                    [option['label'] for option in group['options']],
                ),
                'validation': None,
                'number_format': worksheet[group['cell']].number_format,
                'source': 'checkbox',
                'checkbox_markers': group['options'],
                'confidence': 0.9,
                'included': True,
            }
        )
        seen_targets.add(group['cell'])

    mapped_checkbox_cells = {group['cell'] for group in checkbox_groups}
    for checkbox in checkbox_cells:
        if checkbox['cell'] in mapped_checkbox_cells:
            continue
        checkbox_cell = worksheet[checkbox['cell']]
        if len(_CHECKBOX_PATTERN.findall(checkbox_cell.value)) != 1:
            continue
        label = checkbox['label']
        if not label:
            adjacent_cell = worksheet.cell(checkbox_cell.row, checkbox_cell.column + 1)
            if (
                isinstance(adjacent_cell.value, str)
                and not _CHECKBOX_PATTERN.search(adjacent_cell.value)
            ):
                label = adjacent_cell.value.strip(' :-')
        if not label:
            continue
        key = f"checkbox_{checkbox['cell']}"
        fields.append(
            {
                'key': key,
                'label': label,
                'row': checkbox_cell.row,
                'column': checkbox_cell.column,
                'label_cell': checkbox['cell'],
                'input_cell': checkbox['cell'],
                'input_type': 'checkbox',
                'options': field_options.get(key, [label]),
                'validation': None,
                'number_format': checkbox_cell.number_format,
                'source': 'checkbox',
                'checkbox_markers': [{'marker': checkbox['marker'], 'label': label}],
                'confidence': checkbox['confidence'],
                'included': True,
            }
        )
        mapped_checkbox_cells.add(checkbox['cell'])
        seen_targets.add(checkbox['cell'])

    uncertain_targets = []
    for row_index in range(start_row, header_row):
        if not include_existing_fields and worksheet.row_dimensions[row_index].hidden:
            continue
        for column_index in range(1, max_column + 1):
            cell = worksheet.cell(row_index, column_index)
            label = cell.value
            if (
                not isinstance(label, str)
                or not label.strip()
                or label.startswith('=')
                or _CHECKBOX_PATTERN.search(label)
                or _PLACEHOLDER_PATTERN.fullmatch(label.strip())
                or not _is_document_input_label(label, row_index)
            ):
                continue

            adjacent_column = _merged_right_edge(row_index, column_index, merged_ranges) + 1
            target_column = adjacent_column
            if not include_existing_fields and target_column <= max_column:
                adjacent, merge = _merged_cell_target(worksheet, worksheet.cell(row_index, target_column))
                if (
                    _input_column_hidden(worksheet, column_index)
                    or _input_column_hidden(worksheet, adjacent.column)
                    or adjacent.value not in (None, '')
                ):
                    continue
                if _is_known_input_label(label) and not _input_slot_evidence(worksheet, adjacent, merge):
                    candidates = []
                    for next_column in range(target_column + 1, min(target_column + 2, max_column) + 1):
                        candidate, merged = _merged_cell_target(worksheet, worksheet.cell(row_index, next_column))
                        if candidate.value not in (None, '') or candidate.row != row_index:
                            break
                        if (
                            candidate.column == next_column
                            and not _input_column_hidden(worksheet, next_column)
                            and _input_slot_evidence(worksheet, candidate, merged)
                        ):
                            candidates.append(next_column)
                    if len(candidates) > 1:
                        uncertain_targets.append(
                            f'Label "{label.strip()}" ({cell.coordinate}) punya beberapa kemungkinan isian. '
                            'Pilih alamat sel melalui isian tambahan.'
                        )
                        continue
                    if candidates:
                        target_column = candidates[0]
            while target_column <= max_column:
                target_cell = worksheet.cell(row_index, target_column)
                if target_cell.value not in (None, '') and not include_existing_fields:
                    break
                if target_cell.coordinate not in seen_targets:
                    key = f'field_{cell.coordinate}'
                    validation = _validation_for_cell(worksheet, target_cell.coordinate)
                    fields.append(
                        {
                            'key': key,
                            'label': label.strip().rstrip(':').strip(),
                            'row': row_index,
                            'column': target_column,
                            'label_cell': cell.coordinate,
                            'input_cell': target_cell.coordinate,
                            'input_type': _infer_input_type(label, target_cell, validation),
                            'options': field_options.get(
                                key,
                                (
                                    _list_validation_options(
                                        workbook,
                                        worksheet,
                                        target_cell.coordinate,
                                    )
                                    if validation and validation.type == 'list'
                                    else []
                                ),
                            ),
                            'number_format': target_cell.number_format,
                            'validation': _validation_record(
                                workbook,
                                worksheet,
                                validation,
                            ),
                            'source': 'label',
                            'confidence': (
                                0.75 if target_column > adjacent_column
                                else 0.9 if _is_known_input_label(label) else 0.65
                            ),
                            'included': True,
                        }
                    )
                    seen_targets.add(target_cell.coordinate)
                break

    merged_field_warnings = _normalize_merged_field_targets(
        worksheet,
        [*fields, *headers],
    )
    diagnostics = uncertain_targets
    footer_row = _find_total_row(worksheet, header_row, max_column, end_row) if headers else None
    first_item_row = header_row + 1
    max_items = footer_row - first_item_row if footer_row else None
    if not headers:
        diagnostics.append('Tidak ditemukan tabel berulang di area Form.')
    if not fields:
        diagnostics.append(
            'Tidak ditemukan pasangan label dan sel kosong sebelum tabel. '
            'Pastikan label informasi berada di atas tabel dan area isian kosong berada tepat di sebelah kanannya.'
        )
    if headers and not any(header['editable'] for header in headers):
        diagnostics.append(
            'Semua kolom pada baris contoh berisi rumus. Pastikan baris item kosong pertama ada tepat di bawah header.'
        )
    formula_cells = [
        cell.coordinate
        for cell in worksheet._cells.values()
        if start_row <= cell.row <= end_row and cell.data_type == 'f'
    ]
    input_cells = {field['input_cell'] for field in fields}
    input_cells.update(header['prototype_cell'] for header in headers)
    unmapped_validations = [
        validation
        for validation in _worksheet_structure(workbook, worksheet)['data_validations']
        if not any(
            _range_contains(cell_range, input_cell)
            for cell_range in validation['ranges']
            for input_cell in input_cells
        )
    ]

    return {
        'sheet_name': worksheet.title,
        'header_row': header_row,
        'headers': headers,
        'fields': fields,
        'max_items': max_items,
        'max_column': max_column,
        'diagnostics': diagnostics,
        'table': {
            'header_row': header_row if headers else None,
            'prototype_row': first_item_row if headers else None,
            'total_row': footer_row,
            'body_range': (
                f'{worksheet.cell(first_item_row, 1).coordinate}:'
                f'{worksheet.cell(footer_row - 1, max_column).coordinate}'
                if footer_row and headers and footer_row > first_item_row
                else None
            ),
            'formula_cells': formula_cells,
        },
        'checkboxes': checkbox_cells,
        'unmapped_elements': [
            {
                'kind': 'data_validation',
                'ranges': validation['ranges'],
                'validation_type': validation['type'],
                'message': 'Validasi data belum dipetakan ke field atau kolom tabel.',
            }
            for validation in unmapped_validations
        ] + [
            {
                'kind': 'checkbox',
                'cell': checkbox['cell'],
                'message': 'Opsi kotak centang belum dipetakan ke field formulir.',
            }
            for checkbox in checkbox_cells
            if checkbox['cell'] not in mapped_checkbox_cells
        ] + merged_field_warnings,
    }


def _is_document_input_label(label: str, row_index: int) -> bool:
    normalized = re.sub(r'[^a-z0-9]+', ' ', label.casefold()).strip()
    accepted_labels = {
        'nama',
        'nama karyawan',
        'nama pemohon',
        'employee name',
        'tujuan',
        'tujuan pengajuan',
        'keperluan',
        'keperluan pengajuan',
        'purpose',
        'application purpose',
        'tgl pengajuan',
        'tanggal pengajuan',
        'tgl dibutuhkan',
        'tanggal dibutuhkan',
        'departemen',
        'nama departemen',
        'nama departemen business unit',
        'business unit',
        'department',
        'tanggal',
        'date',
    }
    if normalized in accepted_labels:
        return True

    words = normalized.split()
    if not normalized or len(normalized) > 48 or len(words) > 5:
        return False
    # Free text in the first row is usually a sheet title, not a fillable field.
    if row_index == 1:
        return False
    if normalized in {
        'contoh',
        'detail',
        'data pengajuan',
        'data pemohon',
        'informasi',
        'informasi pengajuan',
        'informasi umum',
        'rincian',
        'rincian biaya',
        'rincian item',
    } or words[0] in {'contoh', 'form', 'sample', 'template'}:
        return False
    return True


def _input_type_for_label(label: str) -> str:
    normalized = re.sub(r'[^a-z0-9]+', ' ', label.casefold()).strip()
    if normalized in {'no', 'nomor', 'no urut', 'nomor urut', 'no item'}:
        return 'sequence'
    if normalized in {'tgl', 'tanggal', 'date'} or normalized.startswith(
        ('tgl ', 'tanggal ', 'date ')
    ):
        return 'date'
    if normalized.startswith(
        ('jumlah', 'nominal', 'harga', 'kuantitas', 'qty', 'quantity')
    ):
        return 'number'
    return 'text'


def _is_known_input_label(label: str) -> bool:
    normalized = re.sub(r'[^a-z0-9]+', ' ', label.casefold()).strip()
    return normalized in {
        'nama',
        'nama karyawan',
        'nama pemohon',
        'employee name',
        'tujuan',
        'tujuan pengajuan',
        'keperluan',
        'keperluan pengajuan',
        'purpose',
        'application purpose',
        'tgl pengajuan',
        'tanggal pengajuan',
        'tgl dibutuhkan',
        'tanggal dibutuhkan',
        'departemen',
        'nama departemen',
        'nama departemen business unit',
        'business unit',
        'department',
        'tanggal',
        'date',
    }


def _validation_for_cell(worksheet: Worksheet, cell_reference: str):
    for validation in worksheet.data_validations.dataValidation:
        if any(
            _range_contains(cell_range.coord, cell_reference)
            for cell_range in validation.sqref.ranges
        ):
            return validation
    return None


def _validation_record(workbook, worksheet: Worksheet, validation) -> dict | None:
    if validation is None:
        return None
    dependent_options = (
        _dependent_list_options(workbook, worksheet, validation.formula1)
        if validation.type == 'list'
        else {'parent_cell': None, 'options_by_parent': {}}
    )
    options = (
        _resolve_list_formula(workbook, worksheet, validation.formula1, set())
        if validation.type == 'list'
        else []
    )
    if not options and dependent_options['options_by_parent']:
        options = _unique_values(
            option
            for choices in dependent_options['options_by_parent'].values()
            for option in choices
        )
    return {
        'type': validation.type,
        'operator': validation.operator,
        'formula1': validation.formula1,
        'formula2': validation.formula2,
        'allow_blank': validation.allow_blank,
        'options': options,
        **dependent_options,
        'dependent': bool(
            validation.formula1
            and re.search(r'\b(?:INDIRECT|OFFSET)\s*\(', validation.formula1, re.I)
        ),
    }


def _infer_input_type(label: str, cell, validation) -> str:
    if validation and validation.type == 'list':
        return 'select'
    if validation and validation.type == 'date':
        return 'date'
    if validation and validation.type in {'whole', 'decimal'}:
        return 'number'
    if is_date_format(cell.number_format):
        return 'date'
    return _input_type_for_label(label)


def _checkbox_markers(
    worksheet: Worksheet,
    start_row: int,
    end_row: int,
    max_column: int,
) -> list[dict]:
    markers = []
    for cell in worksheet._cells.values():
        if (
            start_row <= cell.row <= end_row
            and cell.column <= max_column
            and isinstance(cell.value, str)
        ):
            for match in _CHECKBOX_PATTERN.finditer(cell.value):
                markers.append(
                    {
                        'cell': cell.coordinate,
                        'marker': match.group(),
                        'label': (
                            cell.value[match.end():].strip(' :-')
                            or cell.value[:match.start()].strip(' :-')
                        ),
                        'group': f'{worksheet.title}:row:{cell.row}',
                        'confidence': 0.8,
                    }
                )
    return markers


def _checkbox_groups(
    worksheet: Worksheet,
    start_row: int,
    end_row: int,
    max_column: int,
) -> list[dict]:
    groups = []
    for cell in worksheet._cells.values():
        if (
            not start_row <= cell.row <= end_row
            or cell.column > max_column
            or not isinstance(cell.value, str)
        ):
            continue
        matches = list(_CHECKBOX_PATTERN.finditer(cell.value))
        if len(matches) < 2:
            continue
        options = []
        for index, match in enumerate(matches):
            next_start = matches[index + 1].start() if index + 1 < len(matches) else len(cell.value)
            label = cell.value[match.end():next_start].strip(' :-')
            if label:
                options.append({'marker': match.group(), 'label': label})
        if len(options) < 2:
            continue
        group_label = cell.value[:matches[0].start()].strip(' :-')
        groups.append(
            {
                'cell': cell.coordinate,
                'row': cell.row,
                'column': cell.column,
                'label': group_label or 'Pilihan',
                'options': options,
            }
        )
    return groups


def _list_validation_options(
    workbook,
    worksheet: Worksheet,
    cell_reference: str,
    seen_names: set[str] | None = None,
) -> list[str]:
    for validation in worksheet.data_validations.dataValidation:
        if validation.type != 'list' or not any(
            _range_contains(cell_range.coord, cell_reference)
            for cell_range in validation.sqref.ranges
        ):
            continue
        options = _resolve_list_formula(
            workbook,
            worksheet,
            validation.formula1,
            seen_names or set(),
        )
        if options:
            return options
        dependent = _dependent_list_options(
            workbook,
            worksheet,
            validation.formula1,
        )
        return _unique_values(
            option
            for choices in dependent['options_by_parent'].values()
            for option in choices
        )
    return []


def _dependent_list_options(
    workbook,
    worksheet: Worksheet,
    formula: str | None,
) -> dict:
    if not formula or not re.search(r'\bINDIRECT\s*\(', formula, re.I):
        return {'parent_cell': None, 'options_by_parent': {}}
    parent_match = re.search(
        r'\bINDIRECT\s*\(\s*\$?([A-Z]{1,3})\$?(\d+)\s*\)',
        formula,
        re.I,
    )
    parent_cell = (
        f'{parent_match.group(1).upper()}{parent_match.group(2)}'
        if parent_match
        else None
    )
    named_ranges = {
        name: defined_name.attr_text
        for name, defined_name in workbook.defined_names.items()
    }
    named_ranges.update(
        {
            name: defined_name.attr_text
            for name, defined_name in worksheet.defined_names.items()
        }
    )
    options_by_parent = {}
    for name in named_ranges:
        options = _resolve_list_formula(workbook, worksheet, name, set())
        if options:
            options_by_parent[name] = options
    return {
        'parent_cell': parent_cell,
        'options_by_parent': options_by_parent,
    }


def _resolve_list_formula(
    workbook,
    worksheet: Worksheet,
    formula: str | None,
    seen_names: set[str],
) -> list[str]:
    if not formula:
        return []
    formula = formula.strip()
    if formula.startswith('='):
        formula = formula[1:].strip()

    if len(formula) >= 2 and formula[0] == '"' and formula[-1] == '"':
        return _split_list_values(formula[1:-1].replace('""', '"'))

    range_match = re.fullmatch(
        r"(?:(?:'((?:[^']|'')+)'|([^!]+))!)?\$?([A-Z]{1,3})\$?(\d+)"
        r"(?::\$?([A-Z]{1,3})\$?(\d+))?",
        formula,
        flags=re.IGNORECASE,
    )
    if range_match:
        sheet_name = (range_match.group(1) or range_match.group(2) or '').replace("''", "'")
        source_sheet = workbook[sheet_name] if sheet_name else worksheet
        min_col, min_row = _cell_coordinates(
            range_match.group(3),
            range_match.group(4),
        )
        max_col, max_row = _cell_coordinates(
            range_match.group(5) or range_match.group(3),
            range_match.group(6) or range_match.group(4),
        )
        values = []
        for row in source_sheet.iter_rows(
            min_row=min_row,
            max_row=max_row,
            min_col=min_col,
            max_col=max_col,
        ):
            values.extend(
                str(cell.value).strip()
                for cell in row
                if cell.value not in (None, '') and not str(cell.value).startswith('=')
            )
        return _unique_values(values)

    name = formula.removeprefix('_xlnm.')
    if name.casefold() in seen_names:
        return []
    normalized_seen = {*seen_names, name.casefold()}
    defined_name = next(
        (
            candidate
            for candidate_name, candidate in workbook.defined_names.items()
            if candidate_name.casefold() == name.casefold()
        ),
        None,
    )
    if defined_name is None:
        defined_name = next(
            (
                candidate
                for candidate_name, candidate in worksheet.defined_names.items()
                if candidate_name.casefold() == name.casefold()
            ),
            None,
        )
    if defined_name is not None:
        return _resolve_list_formula(
            workbook,
            worksheet,
            defined_name.attr_text,
            normalized_seen,
        )
    return []


def _cell_coordinates(column: str, row: str) -> tuple[int, int]:
    from openpyxl.utils.cell import coordinate_to_tuple

    return coordinate_to_tuple(f'{column}{row}')[::-1]


def _range_contains(range_reference: str, cell_reference: str) -> bool:
    min_col, min_row, max_col, max_row = range_boundaries(range_reference)
    col, row = _cell_coordinates(
        re.match(r'[A-Z]+', cell_reference, re.IGNORECASE).group(),
        re.search(r'\d+', cell_reference).group(),
    )
    return min_col <= col <= max_col and min_row <= row <= max_row


def _split_list_values(value: str) -> list[str]:
    return _unique_values(item.strip() for item in value.split(',') if item.strip())


def _unique_values(values) -> list[str]:
    unique = []
    seen = set()
    for value in values:
        normalized = value.casefold()
        if normalized not in seen:
            unique.append(value)
            seen.add(normalized)
    return unique


def _last_content_column(worksheet: Worksheet) -> int:
    content_columns = [
        cell.column
        for cell in worksheet._cells.values()
        if cell.value is not None
    ]
    validation_columns = [
        range_boundaries(cell_range.coord)[2]
        for validation in worksheet.data_validations.dataValidation
        for cell_range in validation.sqref.ranges
    ]
    return max([*content_columns, *validation_columns], default=1)


def _find_total_row(
    worksheet: Worksheet,
    header_row: int,
    max_column: int,
    end_row: int | None = None,
) -> int | None:
    last_row = min(end_row or worksheet.max_row, worksheet.max_row)
    for row_index in range(header_row + 1, last_row + 1):
        for column_index in range(1, max_column + 1):
            value = worksheet.cell(row_index, column_index).value
            if isinstance(value, str) and value.strip().casefold().startswith('total'):
                return row_index
    return None


def extract_spreadsheet_data(
    file_path: Path,
    analysis: dict,
    configured_custom_fields: list[dict] | None = None,
) -> dict:
    workbook = load_workbook(file_path, data_only=False)
    try:
        if analysis['sheet_name'] not in workbook.sheetnames:
            raise ValueError('Sheet dokumen tidak ditemukan.')
        worksheet = workbook[analysis['sheet_name']]
        package_objects = _xlsx_package_objects(file_path)
        vml_checkbox_states = {
            control['id']: control['checked']
            for control in package_objects['sheets']
            .get(analysis['sheet_name'], {})
            .get('vml_objects', [])
            if control['object_type'] == 'Checkbox'
        }
        fields = {}
        for field in analysis['fields']:
            target_cell, _ = _merged_cell_target(
                worksheet,
                field.get('input_cell') or worksheet.cell(field['row'], field['column']),
            )
            value = target_cell.value
            if field.get('source') == 'form_control':
                options = field.get('options', [])
                fields[field['key']] = [
                    options[index]
                    for index, control in enumerate(
                        field.get('checkbox_controls', [])
                    )
                    if vml_checkbox_states.get(control['shape_id'], False)
                    and index < len(options)
                ]
            elif field.get('source') == 'checkbox':
                fields[field['key']] = _extract_checkbox_selection(value, field)
            elif field.get('input_type') == 'checkbox':
                fields[field['key']] = _extract_checkbox_selection(
                    value,
                    {
                        **field,
                        'checkbox_markers': _checkbox_markers_for_options(
                            field.get('options', [])
                        ),
                    },
                )
            else:
                fields[field['key']] = _serialize_cell_value(value)
        first_item_row = analysis['header_row'] + 1
        last_item_row = (
            first_item_row + analysis['max_items'] - 1
            if analysis['max_items'] is not None
            else worksheet.max_row
        )
        editable_headers = [
            header for header in analysis['headers'] if header['editable']
        ]
        items = []
        for row_index in range(first_item_row, last_item_row + 1):
            item = {
                header['key']: _serialize_cell_value(
                    worksheet.cell(row_index, header['column']).value
                )
                for header in editable_headers
            }
            if any(value not in (None, '') for value in item.values()):
                items.append(item)
        custom_fields = []
        if configured_custom_fields:
            for field in configured_custom_fields:
                target_cell, _ = _merged_cell_target(worksheet, field['cell'])
                value = target_cell.value
                if field.get('input_type') == 'checkbox':
                    value = _extract_checkbox_selection(
                        value,
                        {
                            **field,
                            'checkbox_markers': _checkbox_markers_for_options(
                                field.get('options', [])
                            ),
                        },
                    )
                else:
                    value = _serialize_cell_value(value)
                custom_fields.append({**field, 'value': value})
        elif '_DocuFill' in workbook.sheetnames:
            metadata = workbook['_DocuFill']
            for row_index in range(2, metadata.max_row + 1):
                key, label, cell, input_type = (
                    metadata.cell(row_index, column).value for column in range(1, 5)
                )
                if not all(isinstance(value, str) and value for value in (key, label, cell)):
                    continue
                custom_fields.append(
                    {
                        'key': key,
                        'label': label,
                        'cell': _merged_cell_target(worksheet, cell)[0].coordinate,
                        'input_type': input_type or 'text',
                        'value': _serialize_cell_value(
                            _merged_cell_target(worksheet, cell)[0].value
                        ),
                    }
                )
        return {'fields': fields, 'items': items, 'custom_fields': custom_fields}
    finally:
        workbook.close()


def _serialize_cell_value(value):
    if value is None:
        return ''
    if hasattr(value, 'isoformat') and not isinstance(value, str):
        return value.isoformat()[:10]
    return str(value)


def _merged_right_edge(row: int, column: int, merged_ranges: list[dict]) -> int:
    for merged_range in merged_ranges:
        min_col, min_row, max_col, max_row = merged_range['bounds']
        if min_row <= row <= max_row and min_col <= column <= max_col:
            return max_col
    return column


def _merged_cell_target(
    worksheet: Worksheet,
    cell_reference: str | Cell | MergedCell,
    unmerged_rows: set[int] | None = None,
    prototype_row: int | None = None,
) -> tuple[Cell, str | None]:
    cell = worksheet[cell_reference] if isinstance(cell_reference, str) else cell_reference
    # Rows inserted before a merged footer are unmerged destinations in the output.
    if unmerged_rows and cell.row in unmerged_rows:
        if isinstance(cell, MergedCell):
            target_cell = Cell(worksheet, row=cell.row, column=cell.column)
            if prototype_row:
                target_cell.number_format = worksheet.cell(
                    prototype_row,
                    cell.column,
                ).number_format
            return target_cell, None
        return cell, None

    containing_range = next(
        (
            merged_range
            for merged_range in worksheet.merged_cells.ranges
            if cell.coordinate in merged_range
        ),
        None,
    )
    if isinstance(cell, MergedCell):
        if containing_range is None:
            raise ValueError(f'Sel gabungan {cell.coordinate} tidak memiliki range yang valid.')
        cell = worksheet.cell(containing_range.min_row, containing_range.min_col)
    return cell, str(containing_range) if containing_range is not None else None


def _normalize_merged_field_targets(
    worksheet: Worksheet,
    fields: list[dict],
) -> list[dict]:
    fields_by_merged_range = {}
    for field in fields:
        cell_key = next(
            (
                key
                for key in ('input_cell', 'prototype_cell', 'cell')
                if key in field
            ),
            None,
        )
        cell_reference = field.get(cell_key) if cell_key else None
        if not cell_reference:
            cell_reference = worksheet.cell(field['row'], field['column']).coordinate
        target_cell, merged_range = _merged_cell_target(worksheet, cell_reference)
        if cell_key:
            field[cell_key] = target_cell.coordinate
        if cell_key == 'input_cell':
            field['row'] = target_cell.row
            field['column'] = target_cell.column
        elif cell_key == 'prototype_cell':
            field['column'] = target_cell.column
        if merged_range:
            field['merged_range'] = merged_range
            fields_by_merged_range.setdefault(merged_range, []).append(field)
        else:
            field.pop('merged_range', None)

    return [
        {
            'kind': 'merged_field_collision',
            'cell': next(
                fields_in_range[0][key]
                for key in ('input_cell', 'prototype_cell', 'cell')
                if key in fields_in_range[0]
            ),
            'ranges': [merged_range],
            'message': (
                f"Field/kolom {', '.join(field['label'] for field in fields_in_range)} "
                f"menggunakan area gabungan {merged_range} yang sama. "
                'Satu nilai akan menimpa nilai lainnya; sesuaikan field sebelum membuat dokumen.'
            ),
        }
        for merged_range, fields_in_range in fields_by_merged_range.items()
        if len(fields_in_range) > 1
    ]


def normalize_merged_analysis(analysis: dict, workbook) -> None:
    sheet_analyses = [analysis, *analysis.get('sheets', [])]
    for sheet_analysis in sheet_analyses:
        sheet_name = sheet_analysis.get('sheet_name')
        if sheet_name not in workbook.sheetnames:
            continue
        worksheet = workbook[sheet_name]
        fields = [
            *sheet_analysis.get('fields', []),
            *sheet_analysis.get('headers', []),
        ]
        if sheet_analysis is analysis:
            fields.extend(analysis.get('custom_fields', []))
        warnings = _normalize_merged_field_targets(
            worksheet,
            fields,
        )
        sheet_analysis['unmapped_elements'] = [
            warning
            for warning in sheet_analysis.get('unmapped_elements', [])
            if warning.get('kind') != 'merged_field_collision'
        ] + warnings

    primary_sheet = next(
        (
            sheet_analysis
            for sheet_analysis in analysis.get('sheets', [])
            if sheet_analysis.get('sheet_name') == analysis.get('sheet_name')
        ),
        None,
    )
    if primary_sheet is not None:
        primary_warnings = primary_sheet['unmapped_elements']
        custom_field_warnings = [
            warning
            for warning in analysis.get('unmapped_elements', [])
            if warning.get('kind') == 'merged_field_collision'
            and warning not in primary_warnings
        ]
        analysis['fields'] = primary_sheet['fields']
        analysis['headers'] = primary_sheet['headers']
        analysis['unmapped_elements'] = primary_sheet['unmapped_elements']
        analysis['unmapped_elements'].extend(custom_field_warnings)


def generate_spreadsheet(
    template_path: Path,
    output_path: Path,
    analysis: dict,
    fields: dict,
    items: list[dict],
    custom_fields: list[dict] | None = None,
) -> None:
    if not isinstance(fields, dict) or not isinstance(items, list) or not items:
        raise ValueError('Isi data dasar dan setidaknya satu baris item sebelum membuat dokumen.')

    if custom_fields is None:
        custom_fields = []
    if not isinstance(custom_fields, list):
        raise ValueError('Format informasi tambahan tidak valid.')

    workbook = load_workbook(template_path)
    if analysis['sheet_name'] not in workbook.sheetnames:
        workbook.close()
        raise ValueError('Sheet template tidak ditemukan.')

    try:
        updates: dict[str, dict[str, object]] = {}
        vml_checkbox_updates: dict[str, dict[str, bool]] = {}
        row_insertions = {}
        seen_custom_cells = set()
        seen_custom_keys = set()
        if len(custom_fields) > 40:
            raise ValueError('Maksimal 40 informasi tambahan dapat ditambahkan.')

        for field in analysis['fields']:
            worksheet = workbook[analysis['sheet_name']]
            input_cell = field.get('input_cell')
            if not input_cell:
                input_cell = worksheet.cell(field['row'], field['column']).coordinate
            input_value = (
                ''
                if field.get('included') is False
                or field['key'] in analysis.get('hidden_fields', [])
                else fields.get(field['key'])
            )
            target_cell, _ = _merged_cell_target(worksheet, input_cell)
            input_cell = target_cell.coordinate
            if field.get('source') == 'form_control':
                options = field.get('options', [])
                controls = field.get('checkbox_controls', [])
                if len(controls) != len(options):
                    raise ValueError(
                        f'Jumlah opsi checkbox untuk {field["label"]} '
                        'tidak sesuai dengan kotak di template.'
                    )
                selected_indexes = _checkbox_selection_indexes(
                    input_value,
                    options,
                )
                vml_checkbox_updates.setdefault(
                    analysis['sheet_name'],
                    {},
                ).update(
                    {
                        control['shape_id']: index in selected_indexes
                        for index, control in enumerate(controls)
                    }
                )
                if (
                    isinstance(target_cell.value, str)
                    and _CHECKBOX_PATTERN.search(target_cell.value)
                ):
                    target_cell.value = None
                    updates.setdefault(analysis['sheet_name'], {})[
                        input_cell
                    ] = None
                continue
            if field.get('source') == 'checkbox':
                target_cell.value = _render_checkbox_selection(
                    target_cell.value,
                    input_value,
                    field.get('options', []),
                    field.get('checkbox_markers', []),
                )
                target_cell.data_type = 's'
            elif field.get('input_type') == 'checkbox':
                target_cell.value = _render_option_checkbox_selection(
                    field.get('options', []),
                    input_value,
                )
                target_cell.data_type = 's'
            else:
                _set_input_value(
                    target_cell,
                    input_value,
                    field.get('input_type', 'text'),
                )
            updates.setdefault(analysis['sheet_name'], {})[input_cell] = _output_cell_value(
                target_cell
            )

        worksheet = workbook[analysis['sheet_name']]
        header_row = analysis.get('header_row')
        headers = analysis.get('headers', [])
        if headers and header_row is None:
            raise ValueError('Baris header tabel pada template tidak valid.')
        first_item_row = header_row + 1 if header_row is not None else None
        prototype_row = first_item_row if first_item_row and first_item_row <= worksheet.max_row else None
        columns = {
            header['key']: header['column']
            for header in headers
            if header.get('editable')
        }
        table_info = analysis.get('table') or {}
        total_row = table_info.get('total_row')
        capacity = (
            max(0, total_row - first_item_row)
            if total_row and first_item_row
            else max(1, worksheet.max_row - first_item_row + 1)
            if first_item_row
            else 0
        )
        if headers:
            extra_rows = max(0, len(items) - capacity)
            insertion_at = total_row or worksheet.max_row + 1
            if max(
                worksheet.max_row + extra_rows,
                first_item_row + len(items) - 1,
            ) > 1_048_576:
                raise ValueError('Jumlah baris melebihi batas maksimum Excel.')
            row_insertions[analysis['sheet_name']] = {
                'sheet_name': analysis['sheet_name'],
                'at': insertion_at,
                'count': extra_rows,
                'prototype_row': prototype_row,
                'start_column': min(header['column'] for header in headers),
                'end_column': max(header['column'] for header in headers),
                'copy_rows': [
                    first_item_row + item_index
                    for item_index in range(1, len(items))
                ],
            }
            inserted_item_rows = set(range(insertion_at, insertion_at + extra_rows))
        else:
            inserted_item_rows = set()

        if headers and first_item_row:
            for row_index in range(first_item_row, first_item_row + capacity):
                for header in headers:
                    if header['input_type'] == 'sequence' or header.get('editable'):
                        cell, _ = _merged_cell_target(
                            worksheet,
                            worksheet.cell(row_index, header['column']),
                            inserted_item_rows,
                            prototype_row,
                        )
                        cell.value = None
                        updates.setdefault(analysis['sheet_name'], {})[cell.coordinate] = None

        for field in analysis['fields']:
            input_cell = field.get('input_cell')
            if not input_cell:
                input_cell = worksheet.cell(field['row'], field['column']).coordinate
            target_cell, _ = _merged_cell_target(worksheet, input_cell)
            updates.setdefault(analysis['sheet_name'], {})[
                target_cell.coordinate
            ] = _output_cell_value(target_cell)

        for index, field in enumerate(custom_fields, start=1):
            if not isinstance(field, dict):
                raise ValueError('Format informasi tambahan tidak valid.')
            label = str(field.get('label', '')).strip()
            cell_reference = str(field.get('cell', '')).strip().upper()
            input_type = field.get('input_type', 'text')
            key = str(field.get('key') or f'custom_{index}')
            if not label:
                raise ValueError('Label informasi tambahan wajib diisi.')
            if not key or key in seen_custom_keys:
                raise ValueError('Kunci informasi tambahan tidak valid atau duplikat.')
            if input_type not in {'text', 'date', 'number', 'select', 'checkbox'}:
                raise ValueError(f'Tipe input tidak valid untuk field {label}.')
            if not re.fullmatch(r'[A-Z]{1,3}[1-9][0-9]*', cell_reference):
                raise ValueError(f'Alamat sel tidak valid untuk field {label}.')
            try:
                target_row, target_column = coordinate_to_tuple(cell_reference)
            except ValueError as error:
                raise ValueError(f'Alamat sel tidak valid untuk field {label}.') from error
            if target_row > 1_048_576 or target_column > 16_384:
                raise ValueError(f'Alamat sel {cell_reference} berada di luar batas Excel.')
            target_cell, _ = _merged_cell_target(
                worksheet,
                worksheet.cell(target_row, target_column),
            )
            cell_reference = target_cell.coordinate
            if target_cell.coordinate in seen_custom_cells:
                raise ValueError(f'Alamat sel {cell_reference} dipakai lebih dari satu field.')
            metadata_cells = {
                _merged_cell_target(worksheet, metadata['cell'])[0].coordinate
                for metadata in _read_custom_field_metadata(workbook)
            }
            if target_cell.value not in (None, '') and not (
                target_cell.coordinate in metadata_cells
            ):
                raise ValueError(
                    f'Sel {cell_reference} sudah berisi data. Pilih sel kosong pada template.'
                )

            if input_type == 'checkbox':
                target_cell.value = _render_option_checkbox_selection(
                    field.get('options', []),
                    field.get('value'),
                )
                target_cell.data_type = 's'
            else:
                _set_input_value(target_cell, field.get('value'), input_type)
            updates.setdefault(analysis['sheet_name'], {})[target_cell.coordinate] = (
                _output_cell_value(target_cell)
            )
            seen_custom_cells.add(target_cell.coordinate)
            seen_custom_keys.add(key)

        for item_index, item in enumerate(items):
            if not isinstance(item, dict):
                raise ValueError('Format data item tidak valid.')

            if not headers:
                break
            row_index = first_item_row + item_index
            for header in headers:
                if header['input_type'] == 'sequence':
                    target_cell, _ = _merged_cell_target(
                        worksheet,
                        worksheet.cell(row_index, header['column']),
                        inserted_item_rows,
                        prototype_row,
                    )
                    cell_reference = target_cell.coordinate
                    updates.setdefault(analysis['sheet_name'], {})[
                        cell_reference
                    ] = item_index + 1
            for key, column_index in columns.items():
                header = next(header for header in headers if header['key'] == key)
                target_cell, _ = _merged_cell_target(
                    worksheet,
                    worksheet.cell(row_index, column_index),
                    inserted_item_rows,
                    prototype_row,
                )
                _set_input_value(
                    target_cell,
                    item.get(key),
                    header.get('input_type', 'text'),
                    inserted_item_rows,
                    prototype_row,
                )
                updates.setdefault(analysis['sheet_name'], {})[
                    target_cell.coordinate
                ] = _output_cell_value(target_cell)

        write_spreadsheet_package(
            template_path,
            output_path,
            updates,
            row_insertions,
            workbook.epoch,
            vml_checkbox_updates,
        )
    finally:
        workbook.close()


def _read_custom_field_metadata(workbook) -> list[dict]:
    if '_DocuFill' not in workbook.sheetnames:
        return []
    metadata = workbook['_DocuFill']
    return [
        {'key': metadata.cell(row_index, 1).value, 'cell': metadata.cell(row_index, 3).value}
        for row_index in range(2, metadata.max_row + 1)
        if isinstance(metadata.cell(row_index, 1).value, str)
        and isinstance(metadata.cell(row_index, 3).value, str)
    ]


def _checkbox_markers_for_options(options: list[str]) -> list[dict]:
    if not isinstance(options, list) or not options or any(
        not isinstance(option, str) or not option.strip()
        for option in options
    ):
        raise ValueError('Field kotak pilihan harus memiliki setidaknya satu opsi teks.')
    return [{'marker': '☐', 'label': option} for option in options]


def _render_option_checkbox_selection(options: list[str], selected_value) -> str:
    markers = _checkbox_markers_for_options(options)
    original_value = '  '.join(f"☐ {option}" for option in options)
    return _render_checkbox_selection(
        original_value,
        selected_value,
        options,
        markers,
    )


def _output_cell_value(cell):
    value = cell.value
    if isinstance(value, date) and not is_date_format(cell.number_format):
        return value.isoformat()
    return value


def _render_checkbox_selection(
    original_value,
    selected_value,
    options: list[str],
    checkbox_markers: list[dict],
) -> str:
    if not isinstance(original_value, str):
        raise ValueError('Isi template kotak centang tidak valid.')
    selected_indexes = _checkbox_selection_indexes(selected_value, options)

    match_index = 0

    def replace_marker(match):
        nonlocal match_index
        marker = match.group()
        option_index = match_index
        match_index += 1
        if option_index >= len(checkbox_markers):
            return marker
        if marker.startswith('['):
            checked_marker = '[X]' if 'X' in marker else '[x]'
            empty_marker = '[ ]'
        elif marker in {'□', '■'}:
            checked_marker, empty_marker = '☑', '□'
        elif marker in {'☐', '☑', '☒'}:
            checked_marker = '☑'
            empty_marker = '☐'
        else:
            return marker
        return (
            checked_marker
            if option_index in selected_indexes
            else empty_marker
        )

    return _CHECKBOX_PATTERN.sub(replace_marker, original_value)


def _checkbox_selection_indexes(selected_value, options: list[str]) -> set[int]:
    _checkbox_markers_for_options(options)
    if selected_value is None or selected_value == '':
        selected_values = []
    elif isinstance(selected_value, str):
        selected_values = [selected_value]
    elif isinstance(selected_value, list) and all(
        isinstance(option, str) for option in selected_value
    ):
        selected_values = selected_value
    else:
        raise ValueError('Nilai kotak centang tidak valid.')

    selected_indexes = set()
    for selected_value in selected_values:
        selected_index = next(
            (
                index
                for index, option in enumerate(options)
                if option.casefold() == selected_value.strip().casefold()
            ),
            None,
        )
        if selected_index is None:
            raise ValueError('Nilai kotak centang harus sesuai salah satu opsi.')
        selected_indexes.add(selected_index)
    return selected_indexes


def _extract_checkbox_selection(value: object, field: dict) -> list[str]:
    if not isinstance(value, str):
        return []

    markers = field.get('checkbox_markers', [])
    options = field.get('options', [])
    selected = []
    for index, match in enumerate(_CHECKBOX_PATTERN.finditer(value)):
        if index >= len(markers):
            break
        marker = match.group()
        is_checked = marker in {'☑', '☒', '■'} or (
            marker.startswith('[') and 'x' in marker.casefold()
        )
        if is_checked:
            option = options[index] if index < len(options) else markers[index].get('label')
            if isinstance(option, str):
                selected.append(option)
    return selected


def _set_input_value(
    cell,
    value,
    input_type: str = 'text',
    unmerged_rows: set[int] | None = None,
    prototype_row: int | None = None,
) -> None:
    cell, _ = _merged_cell_target(
        cell.parent,
        cell,
        unmerged_rows,
        prototype_row,
    )
    if value in (None, ''):
        cell.value = None
        return
    if input_type == 'date':
        try:
            number_format = cell.number_format
            cell.value = date.fromisoformat(str(value))
            cell.number_format = number_format
        except ValueError as error:
            raise ValueError('Tanggal harus valid dan menggunakan format YYYY-MM-DD.') from error
        return
    if input_type == 'number':
        try:
            number = float(value)
        except (TypeError, ValueError) as error:
            raise ValueError('Jumlah harus berupa angka yang valid.') from error
        if not isfinite(number):
            raise ValueError('Jumlah harus berupa angka yang valid.')
        cell.value = int(number) if number.is_integer() else number
        return
    cell.value = str(value)
    cell.data_type = 's'
