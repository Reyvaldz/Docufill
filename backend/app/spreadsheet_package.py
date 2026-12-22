from __future__ import annotations

import logging
import posixpath
import re
from copy import deepcopy
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

from lxml import etree
from openpyxl.formula.translate import Translator
from openpyxl.formula.tokenizer import Tokenizer
from openpyxl import load_workbook
from openpyxl.utils.datetime import to_excel

from .workbook_links import validate_workbook_links

logger = logging.getLogger(__name__)
MAIN_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
PKG_REL_NS = 'http://schemas.openxmlformats.org/package/2006/relationships'
DRAWING_NS = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing'
VML_NS = 'urn:schemas-microsoft-com:vml'
EXCEL_NS = 'urn:schemas-microsoft-com:office:excel'
CONTROL_NS = 'http://schemas.microsoft.com/office/spreadsheetml/2009/9/main'
CELL_REFERENCE = re.compile(r'(?P<col_abs>\$?)(?P<col>[A-Z]{1,3})(?P<row_abs>\$?)(?P<row>[1-9]\d*)$')


def write_spreadsheet_package(
    source_path: Path,
    output_path: Path,
    updates: dict[str, dict[str, object]],
    row_insertions: dict[str, dict],
    epoch=None,
    vml_checkbox_updates: dict[str, dict[str, bool]] | None = None,
) -> None:
    if vml_checkbox_updates is None:
        vml_checkbox_updates = {}
    with ZipFile(source_path) as source:
        names = source.namelist()
        name_set = set(names)
        workbook_root = etree.fromstring(source.read('xl/workbook.xml'))
        workbook_rels = etree.fromstring(
            source.read('xl/_rels/workbook.xml.rels')
        )
        if validate_workbook_links(source, workbook_root, workbook_rels):
            properties = workbook_root.find(f'{{{MAIN_NS}}}workbookPr')
            if properties is None:
                properties = etree.Element(f'{{{MAIN_NS}}}workbookPr')
                leading = {f'{{{MAIN_NS}}}fileVersion', f'{{{MAIN_NS}}}fileSharing'}
                index = next((i for i, element in enumerate(workbook_root) if element.tag not in leading), len(workbook_root))
                workbook_root.insert(index, properties)
            properties.set('updateLinks', 'never')
        sheet_parts = _worksheet_parts(workbook_root, workbook_rels)
        vml_parts = _vml_part_sheets(source, sheet_parts)
        control_property_updates = _control_property_updates(
            source,
            sheet_parts,
            vml_checkbox_updates,
        )
        operations = {
            sheet_name: operation
            for sheet_name, operation in row_insertions.items()
            if operation['count'] > 0 or operation.get('copy_rows')
        }
        drawing_parts = _drawing_parts(source, sheet_parts, operations)
        table_parts = _table_part_operations(source, sheet_parts, operations)
        with ZipFile(output_path, 'w', ZIP_DEFLATED) as output:
            for info in source.infolist():
                name = info.filename
                data = source.read(name)
                if name in sheet_parts.values():
                    sheet_name = next(
                        key for key, value in sheet_parts.items() if value == name
                    )
                    reference_shifts = any(
                        row_operation['count'] > 0
                        for row_operation in operations.values()
                    )
                    if sheet_name in updates or sheet_name in operations or reference_shifts:
                        document = etree.fromstring(data)
                        operation = operations.get(sheet_name)
                        if operation:
                            if operation['count']:
                                _insert_rows(document, operation)
                            for target_row in operation.get('copy_rows', []):
                                _copy_row_styles_formulas(
                                    document,
                                    target_row,
                                    operation['prototype_row'],
                                )
                        for target_sheet, row_operation in operations.items():
                            if row_operation['count']:
                                _shift_sheet_references(
                                    document,
                                    sheet_name,
                                    target_sheet,
                                    row_operation,
                                )
                        _clear_formula_caches(document)
                        for cell_reference, value in updates.get(sheet_name, {}).items():
                            _write_cell_value(document, cell_reference, value, epoch)
                        data = _serialize_xml(document)
                elif name == 'xl/workbook.xml':
                    _shift_defined_names(workbook_root, operations, sheet_parts)
                    _set_recalculation(workbook_root)
                    data = _serialize_xml(workbook_root)
                elif name in vml_parts and vml_parts[name] in vml_checkbox_updates:
                    data = _set_vml_checkbox_states(
                        data,
                        vml_checkbox_updates[vml_parts[name]],
                    )
                elif name in control_property_updates:
                    data = _set_control_property_checked(
                        data,
                        control_property_updates[name],
                    )
                elif name.startswith('xl/drawings/') and name.endswith('.xml'):
                    data = _shift_drawing_anchors(data, name, drawing_parts)
                elif name in table_parts:
                    data = _shift_table_references(
                        data,
                        table_parts[name]['sheet_name'],
                        table_parts[name],
                    )
                output.writestr(info, data)

            if 'xl/workbook.xml' not in names:
                raise ValueError('Struktur workbook OOXML tidak memiliki workbook.xml.')

    with ZipFile(output_path) as generated:
        invalid_part = generated.testzip()
        if invalid_part:
            raise ValueError(f'Bagian OOXML hasil generate rusak: {invalid_part}.')
        missing_parts = name_set - set(generated.namelist())
        if missing_parts:
            logger.warning(
                'Workbook generation removed OOXML parts: %s',
                ', '.join(sorted(missing_parts)),
            )
    _verify_generated_structure(source_path, output_path, operations)


def _verify_generated_structure(
    source_path: Path,
    output_path: Path,
    operations: dict[str, dict],
) -> None:
    source = load_workbook(source_path, data_only=False)
    generated = load_workbook(output_path, data_only=False)
    try:
        differences = []
        if source.sheetnames != generated.sheetnames:
            differences.append('sheet names or order changed')
        if set(source.defined_names) != set(generated.defined_names):
            differences.append('workbook named ranges changed')
        for sheet_name in source.sheetnames:
            if sheet_name not in generated.sheetnames:
                continue
            original_sheet = source[sheet_name]
            output_sheet = generated[sheet_name]
            operation = operations.get(sheet_name)
            inserted_rows = operation['count'] if operation else 0
            if original_sheet.sheet_state != output_sheet.sheet_state:
                differences.append(f'{sheet_name}: visibility changed')
            if len(original_sheet.merged_cells.ranges) != len(output_sheet.merged_cells.ranges):
                differences.append(f'{sheet_name}: merged-cell count changed')
            if len(original_sheet.data_validations.dataValidation) != len(
                output_sheet.data_validations.dataValidation
            ):
                differences.append(f'{sheet_name}: data-validation count changed')
            if len(original_sheet.conditional_formatting) != len(
                output_sheet.conditional_formatting
            ):
                differences.append(f'{sheet_name}: conditional-formatting count changed')
            if len(original_sheet._images) != len(output_sheet._images):
                differences.append(f'{sheet_name}: image count changed')
            if bool(original_sheet.print_area) != bool(output_sheet.print_area):
                differences.append(f'{sheet_name}: print area was lost or added')
            if not inserted_rows:
                if set(original_sheet.merged_cells.ranges) != set(
                    output_sheet.merged_cells.ranges
                ):
                    differences.append(f'{sheet_name}: merged-cell ranges changed')
                original_validations = {
                    (str(validation.sqref), validation.type, validation.formula1, validation.formula2)
                    for validation in original_sheet.data_validations.dataValidation
                }
                output_validations = {
                    (str(validation.sqref), validation.type, validation.formula1, validation.formula2)
                    for validation in output_sheet.data_validations.dataValidation
                }
                if original_validations != output_validations:
                    differences.append(f'{sheet_name}: data-validation definitions changed')
                if [
                    str(item.sqref)
                    for item in original_sheet.conditional_formatting
                ] != [
                    str(item.sqref)
                    for item in output_sheet.conditional_formatting
                ]:
                    differences.append(f'{sheet_name}: conditional-formatting ranges changed')
                if str(original_sheet.print_area) != str(output_sheet.print_area):
                    differences.append(f'{sheet_name}: print area changed')
                if _header_footer_text(original_sheet.oddHeader) != _header_footer_text(
                    output_sheet.oddHeader
                ):
                    differences.append(f'{sheet_name}: header changed')
                if _header_footer_text(original_sheet.oddFooter) != _header_footer_text(
                    output_sheet.oddFooter
                ):
                    differences.append(f'{sheet_name}: footer changed')
        if differences:
            logger.warning(
                'Workbook structure differs from its template: %s',
                '; '.join(dict.fromkeys(differences)),
            )
    finally:
        source.close()
        generated.close()


def _header_footer_text(section) -> tuple[str | None, str | None, str | None]:
    return (
        section.left.text,
        section.center.text,
        section.right.text,
    )


def _worksheet_parts(workbook_root, rels_root) -> dict[str, str]:
    relationships = {
        relationship.get('Id'): relationship.get('Target')
        for relationship in rels_root.findall(f'{{{PKG_REL_NS}}}Relationship')
    }
    parts = {}
    for sheet in workbook_root.findall(f'.//{{{MAIN_NS}}}sheet'):
        target = relationships.get(sheet.get(f'{{{REL_NS}}}id'))
        if target:
            parts[sheet.get('name')] = posixpath.normpath(
                target.lstrip('/')
                if target.startswith('/')
                else posixpath.join('xl', target)
            )
    return parts


def _vml_part_sheets(source: ZipFile, sheet_parts: dict[str, str]) -> dict[str, str]:
    names = set(source.namelist())
    vml_sheets = {}
    for sheet_name, sheet_part in sheet_parts.items():
        relationships_path = (
            f'{posixpath.dirname(sheet_part)}/_rels/'
            f'{posixpath.basename(sheet_part)}.rels'
        )
        if relationships_path not in names:
            continue
        relationships = etree.fromstring(source.read(relationships_path))
        for relationship in relationships.findall(f'{{{PKG_REL_NS}}}Relationship'):
            if not relationship.get('Type', '').endswith('/vmlDrawing'):
                continue
            target = relationship.get('Target', '')
            vml_path = posixpath.normpath(
                target.lstrip('/')
                if target.startswith('/')
                else posixpath.join(posixpath.dirname(sheet_part), target)
            )
            vml_sheets[vml_path] = sheet_name
    return vml_sheets


def _control_property_updates(
    source: ZipFile,
    sheet_parts: dict[str, str],
    checkbox_updates: dict[str, dict[str, bool]],
) -> dict[str, bool]:
    names = set(source.namelist())
    control_updates = {}
    for sheet_name, updates in checkbox_updates.items():
        sheet_part = sheet_parts.get(sheet_name)
        if not sheet_part or sheet_part not in names:
            raise ValueError(f'Sheet kontrol checkbox tidak ditemukan: {sheet_name}.')
        sheet = etree.fromstring(source.read(sheet_part))
        controls = sheet.findall(f'.//{{{MAIN_NS}}}control')
        if not controls:
            continue

        relationships_path = (
            f'{posixpath.dirname(sheet_part)}/_rels/'
            f'{posixpath.basename(sheet_part)}.rels'
        )
        if relationships_path not in names:
            raise ValueError(
                f'Relasi kontrol checkbox tidak ditemukan untuk sheet {sheet_name}.'
            )
        relationships = etree.fromstring(source.read(relationships_path))
        targets = {
            relationship.get('Id'): relationship.get('Target')
            for relationship in relationships.findall(
                f'{{{PKG_REL_NS}}}Relationship'
            )
        }
        controls_by_shape = {
            _control_shape_id(control.get('shapeId', '')): control
            for control in controls
        }
        for shape_id, checked in updates.items():
            control = controls_by_shape.get(_control_shape_id(shape_id))
            if control is None:
                raise ValueError(
                    f'Relasi properti Form Control tidak ditemukan: {shape_id}.'
                )
            target = targets.get(control.get(f'{{{REL_NS}}}id'))
            if not target:
                raise ValueError(
                    f'Target properti Form Control tidak ditemukan: {shape_id}.'
                )
            control_part = posixpath.normpath(
                target.lstrip('/')
                if target.startswith('/')
                else posixpath.join(posixpath.dirname(sheet_part), target)
            )
            if control_part not in names:
                raise ValueError(
                    f'Bagian properti Form Control tidak ditemukan: {control_part}.'
                )
            control_updates[control_part] = checked
    return control_updates


def _control_shape_id(shape_id: str) -> str:
    match = re.fullmatch(r'_x0000_s(\d+)', shape_id)
    return match.group(1) if match else shape_id


def _set_control_property_checked(data: bytes, checked: bool) -> bytes:
    document = etree.fromstring(data)
    properties = (
        document
        if document.tag == f'{{{CONTROL_NS}}}formControlPr'
        else document.find(f'.//{{{CONTROL_NS}}}formControlPr')
    )
    if properties is None:
        raise ValueError('Properti Form Control Excel tidak valid.')
    if checked:
        properties.set('checked', 'Checked')
    else:
        properties.attrib.pop('checked', None)
    return _serialize_xml(document)


def _set_vml_checkbox_states(data: bytes, updates: dict[str, bool]) -> bytes:
    document = etree.fromstring(data)
    found = set()
    for shape in document.findall(f'.//{{{VML_NS}}}shape'):
        shape_id = shape.get('id')
        if shape_id not in updates:
            continue
        client_data = shape.find(f'{{{EXCEL_NS}}}ClientData')
        if client_data is None or client_data.get('ObjectType') != 'Checkbox':
            raise ValueError(f'Kontrol checkbox VML {shape_id} tidak valid.')
        found.add(shape_id)
        checked = client_data.find(f'{{{EXCEL_NS}}}Checked')
        if updates[shape_id]:
            if checked is None:
                checked = etree.Element(f'{{{EXCEL_NS}}}Checked')
                no_three_d = client_data.find(f'{{{EXCEL_NS}}}NoThreeD')
                if no_three_d is None:
                    client_data.append(checked)
                else:
                    client_data.insert(client_data.index(no_three_d), checked)
            checked.text = '1'
        elif checked is not None:
            client_data.remove(checked)
    missing = set(updates) - found
    if missing:
        raise ValueError(
            'Kontrol checkbox VML tidak ditemukan: '
            + ', '.join(sorted(missing))
        )
    return _serialize_xml(document)


def _insert_rows(document, operation: dict) -> None:
    sheet_data = document.find(f'{{{MAIN_NS}}}sheetData')
    if sheet_data is None:
        return
    insert_at = operation['at']
    count = operation['count']
    prototype_row = operation['prototype_row']
    rows = {
        int(row.get('r')): row
        for row in sheet_data.findall(f'{{{MAIN_NS}}}row')
    }
    prototype = rows.get(prototype_row)

    for row_number, row in sorted(rows.items(), reverse=True):
        if row_number < insert_at:
            continue
        new_row = row_number + count
        row.set('r', str(new_row))
        for cell in row.findall(f'{{{MAIN_NS}}}c'):
            cell.set('r', _move_cell_reference(cell.get('r'), new_row))

    if prototype is not None:
        clones = []
        for row_number in range(insert_at, insert_at + count):
            clone = deepcopy(prototype)
            clone.set('r', str(row_number))
            for cell in clone.findall(f'{{{MAIN_NS}}}c'):
                old_reference = cell.get('r')
                column = CELL_REFERENCE.fullmatch(old_reference).group('col')
                cell.set('r', f'{column}{row_number}')
                formula = cell.find(f'{{{MAIN_NS}}}f')
                if formula is not None and formula.text:
                    try:
                        formula.text = Translator(
                            f'={formula.text}',
                            origin=old_reference,
                        ).translate_formula(f'{column}{row_number}')[1:]
                    except ValueError:
                        logger.warning(
                            'Could not translate copied row formula %s.',
                            old_reference,
                        )
                value = cell.find(f'{{{MAIN_NS}}}v')
                if value is not None and formula is None:
                    value.text = None
                inline_string = cell.find(f'{{{MAIN_NS}}}is')
                if inline_string is not None:
                    cell.remove(inline_string)
                    cell.attrib.pop('t', None)
            clones.append(clone)
        for clone in clones:
            _insert_sorted(sheet_data, clone)

def _move_cell_reference(reference: str, target_row: int) -> str:
    match = CELL_REFERENCE.fullmatch(reference)
    if not match:
        return reference
    return (
        f"{match.group('col_abs')}{match.group('col')}"
        f"{match.group('row_abs')}{target_row}"
    )


def _insert_sorted(sheet_data, row) -> None:
    row_number = int(row.get('r'))
    existing_rows = sheet_data.findall(f'{{{MAIN_NS}}}row')
    for index, existing in enumerate(existing_rows):
        if int(existing.get('r')) > row_number:
            sheet_data.insert(sheet_data.index(existing), row)
            return
    sheet_data.append(row)


def _copy_row_styles_formulas(document, target_row: int, prototype_row: int) -> None:
    sheet_data = document.find(f'{{{MAIN_NS}}}sheetData')
    if sheet_data is None:
        return
    rows = {
        int(row.get('r')): row
        for row in sheet_data.findall(f'{{{MAIN_NS}}}row')
    }
    source = rows.get(prototype_row)
    target = rows.get(target_row)
    if source is None or target is None:
        return
    for source_cell in source.findall(f'{{{MAIN_NS}}}c'):
        source_reference = source_cell.get('r')
        column = CELL_REFERENCE.fullmatch(source_reference).group('col')
        target_reference = f'{column}{target_row}'
        target_cell = next(
            (
                cell
                for cell in target.findall(f'{{{MAIN_NS}}}c')
                if cell.get('r') == target_reference
            ),
            None,
        )
        if target_cell is None:
            target_cell = etree.Element(
                f'{{{MAIN_NS}}}c',
                r=target_reference,
            )
            _insert_cell_sorted(target, target_cell)
        if source_cell.get('s') is not None:
            target_cell.set('s', source_cell.get('s'))
        else:
            target_cell.attrib.pop('s', None)
        source_formula = source_cell.find(f'{{{MAIN_NS}}}f')
        if source_formula is None:
            continue
        target_formula = target_cell.find(f'{{{MAIN_NS}}}f')
        if target_formula is None:
            target_formula = etree.Element(f'{{{MAIN_NS}}}f')
            target_cell.insert(0, target_formula)
        formula_text = source_formula.text or ''
        try:
            target_formula.text = Translator(
                f'={formula_text}',
                origin=source_reference,
            ).translate_formula(target_reference)[1:]
        except ValueError:
            target_formula.text = formula_text
            logger.warning('Could not translate copied row formula %s.', source_reference)
        target_cell.attrib.pop('t', None)
        cached_value = target_cell.find(f'{{{MAIN_NS}}}v')
        if cached_value is not None:
            cached_value.text = None


def _write_cell_value(
    document,
    reference: str,
    value: object,
    epoch=None,
) -> None:
    match = CELL_REFERENCE.fullmatch(reference)
    if not match:
        raise ValueError(f'Alamat sel tidak valid: {reference}.')
    row_number = int(match.group('row'))
    sheet_data = document.find(f'{{{MAIN_NS}}}sheetData')
    if sheet_data is None:
        raise ValueError('Worksheet OOXML tidak memiliki sheetData.')
    row = next(
        (
            candidate
            for candidate in sheet_data.findall(f'{{{MAIN_NS}}}row')
            if int(candidate.get('r')) == row_number
        ),
        None,
    )
    if row is None:
        row = etree.Element(f'{{{MAIN_NS}}}row', r=str(row_number))
        _insert_sorted(sheet_data, row)
    cell = next(
        (
            candidate
            for candidate in row.findall(f'{{{MAIN_NS}}}c')
            if candidate.get('r') == reference
        ),
        None,
    )
    if cell is None:
        cell = etree.Element(f'{{{MAIN_NS}}}c', r=reference)
        _insert_cell_sorted(row, cell)
    formula = cell.find(f'{{{MAIN_NS}}}f')
    if formula is not None:
        raise ValueError(f'Tidak boleh menimpa formula pada sel {reference}.')

    for child in list(cell):
        if child.tag in {f'{{{MAIN_NS}}}v', f'{{{MAIN_NS}}}is'}:
            cell.remove(child)
    if value in (None, ''):
        cell.attrib.pop('t', None)
        return
    if isinstance(value, bool):
        cell.set('t', 'b')
        etree.SubElement(cell, f'{{{MAIN_NS}}}v').text = '1' if value else '0'
    elif isinstance(value, (int, float)):
        cell.attrib.pop('t', None)
        etree.SubElement(cell, f'{{{MAIN_NS}}}v').text = str(value)
    elif hasattr(value, 'isoformat') and not isinstance(value, str):
        cell.attrib.pop('t', None)
        serial = to_excel(value, epoch) if epoch is not None else value
        etree.SubElement(cell, f'{{{MAIN_NS}}}v').text = str(serial)
    else:
        cell.set('t', 'inlineStr')
        inline_string = etree.SubElement(cell, f'{{{MAIN_NS}}}is')
        text = etree.SubElement(inline_string, f'{{{MAIN_NS}}}t')
        text.text = str(value)
        if text.text != text.text.strip():
            text.set('{http://www.w3.org/XML/1998/namespace}space', 'preserve')


def _insert_cell_sorted(row, cell) -> None:
    cell_column = CELL_REFERENCE.fullmatch(cell.get('r')).group('col')
    for existing in row.findall(f'{{{MAIN_NS}}}c'):
        existing_column = CELL_REFERENCE.fullmatch(existing.get('r')).group('col')
        if _column_number(existing_column) > _column_number(cell_column):
            row.insert(row.index(existing), cell)
            return
    row.append(cell)


def _column_number(column: str) -> int:
    number = 0
    for character in column:
        number = number * 26 + ord(character) - ord('A') + 1
    return number


def _shift_sheet_references(
    document,
    current_sheet: str,
    target_sheet: str,
    operation: dict,
) -> None:
    insert_at = operation['at']
    count = operation['count']
    start_column = operation['start_column']
    end_column = operation['end_column']
    old_last_row = insert_at - 1
    for element in document.iter():
        local_name = etree.QName(element).localname
        if local_name in {'dimension', 'mergeCell', 'autoFilter', 'hyperlink'}:
            if element.get('ref'):
                element.set(
                    'ref',
                    _shift_range(
                        element.get('ref'),
                        current_sheet,
                        target_sheet,
                        insert_at,
                        count,
                    ),
                )
        elif local_name in {'conditionalFormatting', 'dataValidation'}:
            if element.get('sqref'):
                element.set(
                    'sqref',
                    _shift_sqref(
                        element.get('sqref'),
                        current_sheet,
                        target_sheet,
                        insert_at,
                        count,
                        old_last_row,
                        start_column,
                        end_column,
                    ),
                )
        elif local_name in {'f', 'formula1', 'formula2'} and element.text:
            parent_cell = element.getparent()
            formula_row = None
            if etree.QName(parent_cell).localname == 'c':
                formula_row = int(CELL_REFERENCE.fullmatch(parent_cell.get('r')).group('row'))
            operation = None
            if current_sheet == target_sheet:
                operation = {
                    'at': insert_at,
                    'count': count,
                }
            if (
                operation
                and formula_row is not None
                and insert_at <= formula_row < insert_at + count
            ):
                continue
            element.text = _shift_formula(
                element.text,
                current_sheet,
                target_sheet,
                insert_at,
                count,
                extend_ranges=(
                    current_sheet == target_sheet
                    and formula_row == insert_at + count
                ),
                old_last_row=old_last_row,
            )


def _clear_formula_caches(document) -> None:
    for cell in document.findall(f'.//{{{MAIN_NS}}}c'):
        if cell.find(f'{{{MAIN_NS}}}f') is None:
            continue
        value = cell.find(f'{{{MAIN_NS}}}v')
        if value is not None:
            value.text = None


def _shift_sqref(
    sqref: str,
    current_sheet: str,
    target_sheet: str,
    insert_at: int,
    count: int,
    old_last_row: int,
    start_column: int,
    end_column: int,
) -> str:
    shifted = []
    for reference in sqref.split():
        column_bounds = _reference_column_bounds(reference)
        extend = (
            current_sheet == target_sheet
            and column_bounds is not None
            and column_bounds[0] <= end_column
            and column_bounds[1] >= start_column
            and _reference_row_bounds(reference)[1] == old_last_row
        )
        shifted.append(
            _shift_range(
                reference,
                current_sheet,
                target_sheet,
                insert_at,
                count,
                extend=extend,
            )
        )
    return ' '.join(shifted)


def _shift_formula(
    formula: str,
    current_sheet: str,
    target_sheet: str,
    insert_at: int,
    count: int,
    extend_ranges: bool = False,
    old_last_row: int | None = None,
) -> str:
    expression = formula if formula.startswith('=') else f'={formula}'
    try:
        tokens = Tokenizer(expression).items
    except Exception:
        return formula
    for token in tokens:
        if token.type != 'OPERAND' or token.subtype != 'RANGE':
            continue
        token.value = _shift_range(
            token.value,
            current_sheet,
            target_sheet,
            insert_at,
            count,
            extend=extend_ranges,
            old_last_row=old_last_row,
        )
    result = ''.join(token.value for token in tokens)
    return result[1:] if not formula.startswith('=') and result.startswith('=') else result


def _shift_range(
    reference: str,
    current_sheet: str,
    target_sheet: str,
    insert_at: int,
    count: int,
    extend: bool = False,
    old_last_row: int | None = None,
) -> str:
    prefix = ''
    cell_range = reference
    if '!' in reference:
        prefix, cell_range = reference.rsplit('!', 1)
        sheet_name = prefix.strip("'").replace("''", "'")
        if sheet_name.casefold() != target_sheet.casefold():
            return reference
        prefix = f'{prefix}!'
    elif current_sheet.casefold() != target_sheet.casefold():
        return reference

    parts = cell_range.split(':')
    if len(parts) > 2:
        return reference
    matches = [CELL_REFERENCE.fullmatch(part) for part in parts]
    if any(match is None for match in matches):
        return reference
    rows = [int(match.group('row')) for match in matches]
    start_row = rows[0]
    end_row = rows[-1]
    extension_row = None
    if len(rows) == 1:
        if start_row >= insert_at:
            start_row += count
            new_rows = [start_row]
        elif extend and start_row == (old_last_row or insert_at - 1):
            new_rows = [start_row]
            extension_row = start_row + count
        else:
            new_rows = [start_row]
    else:
        if start_row >= insert_at:
            start_row += count
        if end_row >= insert_at:
            end_row += count
        elif extend and end_row == (old_last_row or insert_at - 1):
            end_row += count
        new_rows = [start_row, end_row]
    updated = []
    for match, row_number in zip(matches, new_rows):
        updated.append(
            f"{match.group('col_abs')}{match.group('col')}"
            f"{match.group('row_abs')}{row_number}"
        )
    if extension_row is not None:
        updated.append(
            f"{matches[0].group('col_abs')}{matches[0].group('col')}"
            f"{matches[0].group('row_abs')}{extension_row}"
        )
    return prefix + ':'.join(updated)


def _reference_row_bounds(reference: str) -> tuple[int, int]:
    parts = reference.split(':')
    matches = [CELL_REFERENCE.fullmatch(part) for part in parts]
    if any(match is None for match in matches):
        return (0, 0)
    rows = [int(match.group('row')) for match in matches]
    return rows[0], rows[-1]


def _reference_column_bounds(reference: str) -> tuple[int, int] | None:
    parts = reference.split(':')
    matches = [CELL_REFERENCE.fullmatch(part) for part in parts]
    if any(match is None for match in matches):
        return None
    columns = [_column_number(match.group('col')) for match in matches]
    return min(columns), max(columns)


def _shift_defined_names(workbook_root, operations: dict, sheet_parts: dict) -> None:
    sheet_names = list(sheet_parts)
    for defined_name in workbook_root.findall(f'.//{{{MAIN_NS}}}definedName'):
        if not defined_name.text:
            continue
        local_sheet_id = defined_name.get('localSheetId')
        if local_sheet_id is not None and int(local_sheet_id) < len(sheet_names):
            local_sheet_name = sheet_names[int(local_sheet_id)]
        else:
            local_sheet_name = ''
        for target_sheet, operation in operations.items():
            defined_name.text = _shift_formula(
                defined_name.text,
                local_sheet_name,
                target_sheet,
                operation['at'],
                operation['count'],
                extend_ranges=defined_name.get('name', '').endswith('Print_Area'),
                old_last_row=operation['at'] - 1,
            )


def _set_recalculation(workbook_root) -> None:
    calculation = workbook_root.find(f'{{{MAIN_NS}}}calcPr')
    if calculation is None:
        calculation = etree.SubElement(workbook_root, f'{{{MAIN_NS}}}calcPr')
    calculation.set('calcMode', 'auto')
    calculation.set('fullCalcOnLoad', '1')
    calculation.set('forceFullCalc', '1')


def _drawing_parts(source: ZipFile, sheet_parts: dict, operations: dict) -> dict[str, dict]:
    drawing_parts = {}
    for sheet_name, sheet_part in sheet_parts.items():
        if sheet_name not in operations:
            continue
        rels_path = _worksheet_rels_path(sheet_part)
        if rels_path not in source.namelist():
            continue
        root = etree.fromstring(source.read(rels_path))
        for relationship in root.findall(f'{{{PKG_REL_NS}}}Relationship'):
            if not relationship.get('Type', '').endswith(('/drawing', '/vmlDrawing')):
                continue
            target = relationship.get('Target', '')
            if target:
                drawing_parts[
                    posixpath.normpath(
                        target.lstrip('/')
                        if target.startswith('/')
                        else posixpath.join(posixpath.dirname(sheet_part), target)
                    )
                ] = operations[sheet_name]
    return drawing_parts


def _table_part_operations(
    source: ZipFile,
    sheet_parts: dict[str, str],
    operations: dict[str, dict],
) -> dict[str, dict]:
    table_parts = {}
    for sheet_name, sheet_part in sheet_parts.items():
        operation = operations.get(sheet_name)
        if not operation or not operation['count']:
            continue
        rels_path = _worksheet_rels_path(sheet_part)
        if rels_path not in source.namelist():
            continue
        root = etree.fromstring(source.read(rels_path))
        for relationship in root.findall(f'{{{PKG_REL_NS}}}Relationship'):
            if not relationship.get('Type', '').endswith('/table'):
                continue
            target = relationship.get('Target', '')
            if target:
                table_parts[
                    posixpath.normpath(
                        target.lstrip('/')
                        if target.startswith('/')
                        else posixpath.join(posixpath.dirname(sheet_part), target)
                    )
                ] = {'sheet_name': sheet_name, **operation}
    return table_parts


def _shift_table_references(
    data: bytes,
    sheet_name: str,
    operation: dict,
) -> bytes:
    root = etree.fromstring(data)
    insert_at = operation['at']
    count = operation['count']
    old_last_row = insert_at - 1
    for element in root.iter():
        if not element.get('ref'):
            continue
        reference = element.get('ref')
        columns = _reference_column_bounds(reference)
        extend = (
            columns is not None
            and columns[0] <= operation['end_column']
            and columns[1] >= operation['start_column']
            and _reference_row_bounds(reference)[1] == old_last_row
        )
        element.set(
            'ref',
            _shift_range(
                reference,
                sheet_name,
                sheet_name,
                insert_at,
                count,
                extend=extend,
                old_last_row=old_last_row,
            ),
        )
    return _serialize_xml(root)


def _shift_drawing_anchors(
    data: bytes,
    drawing_path: str,
    drawing_parts: dict[str, dict],
) -> bytes:
    operation = drawing_parts.get(drawing_path)
    if not operation:
        return data
    root = etree.fromstring(data)
    insert_at = operation['at'] - 1
    count = operation['count']
    for marker in root.iter():
        if etree.QName(marker).localname.lower() not in {'row'}:
            continue
        try:
            row_number = int(marker.text or '0')
        except ValueError:
            continue
        if row_number >= insert_at:
            marker.text = str(row_number + count)
    return _serialize_xml(root)


def _worksheet_rels_path(sheet_part: str) -> str:
    folder, filename = sheet_part.rsplit('/', 1)
    return f'{folder}/_rels/{filename}.rels'


def _serialize_xml(root) -> bytes:
    return etree.tostring(
        root,
        encoding='UTF-8',
        xml_declaration=True,
        standalone=True,
    )
