from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

from lxml import etree
from openpyxl import Workbook
from openpyxl.comments import Comment
from openpyxl.drawing.image import Image
from openpyxl.formatting.rule import CellIsRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.worksheet.table import Table, TableStyleInfo
from openpyxl.workbook.defined_name import DefinedName
from PIL import Image as PillowImage, ImageDraw


ROOT = Path(__file__).resolve().parent
OUTPUT = ROOT / 'complex-template.xlsx'
LOGO = ROOT / '.complex-template-logo.png'


def create_fixture() -> None:
    with PillowImage.new('RGB', (160, 48), '#1d4ed8') as logo:
        draw = ImageDraw.Draw(logo)
        draw.rectangle((4, 4, 44, 44), fill='#ffffff')
        draw.text((10, 15), 'DF', fill='#1d4ed8')
        draw.text((54, 15), 'DOCUFILL', fill='#ffffff')
        logo.save(LOGO)

    workbook = Workbook()
    form = workbook.active
    form.title = 'Form'
    form.sheet_view.showGridLines = False
    form.merge_cells('A1:E1')
    form['A1'] = 'FORM PENGAJUAN'
    form['A1'].font = Font(bold=True, size=16, color='FFFFFF')
    form['A1'].fill = PatternFill('solid', fgColor='1D4ED8')
    form['A1'].alignment = Alignment(horizontal='center')
    form['A1'].comment = Comment('Generated synthetic test fixture.', 'DocuFill')
    form.merge_cells('B5:E5')
    form['A2'] = 'Nama'
    form['A3'] = 'Departemen'
    form['A4'] = 'Tanggal'
    form['A5'] = 'Tujuan'
    form['A6'] = 'Persetujuan: ☐ Ya  ☒ Tidak'
    form['G2'] = 'Prioritas'
    form['A7'] = 'Subdepartemen'
    form['B2'] = '{{ employee_name }}'
    form['B3'] = None
    form['B4'] = None
    form['B5'] = None
    form['B4'].number_format = 'yyyy-mm-dd'
    form['A8'] = 'Rincian Item'
    headers = ['Barang', 'Jumlah', 'Kategori', 'Harga', 'Total']
    for column, label in enumerate(headers, 1):
        cell = form.cell(9, column, label)
        cell.font = Font(bold=True, color='FFFFFF')
        cell.fill = PatternFill('solid', fgColor='1D4ED8')
        cell.alignment = Alignment(horizontal='center')
    sample = ['Train', 1, None, 1000, '=B10*D10']
    for column, value in enumerate(sample, 1):
        cell = form.cell(10, column, value)
        cell.border = Border(bottom=Side(style='thin', color='94A3B8'))
        if column in (4, 5):
            cell.number_format = '"Rp" #,##0'
    table = Table(displayName='Items', ref='A9:E10')
    table.tableStyleInfo = TableStyleInfo(
        name='TableStyleMedium2',
        showFirstColumn=False,
        showLastColumn=False,
        showRowStripes=True,
        showColumnStripes=False,
    )
    form.add_table(table)
    form['A11'] = 'TOTAL'
    form['E11'] = '=SUM(E10:E10)'
    form.merge_cells('A11:B11')
    form['E11'].number_format = '"Rp" #,##0'
    form['E10'].number_format = '"Rp" #,##0'
    form['E11'].font = Font(bold=True)
    form.column_dimensions['A'].width = 28
    form.column_dimensions['B'].width = 14
    form.column_dimensions['C'].width = 20
    form.column_dimensions['D'].width = 18
    form.column_dimensions['E'].width = 20
    form.row_dimensions[10].height = 24
    form.freeze_panes = 'A10'
    form.print_area = 'A1:H11'
    form.print_title_rows = '1:9'
    form.oddHeader.center.text = '&B DocuFill fixture'
    form.oddFooter.right.text = 'Page &P of &N'
    form.protection.sheet = True
    form.conditional_formatting.add(
        'E10:E11',
        CellIsRule(
            operator='greaterThan',
            formula=['0'],
            fill=PatternFill('solid', fgColor='DCFCE7'),
        ),
    )
    form.add_image(Image(str(LOGO)), 'F2')

    choices = workbook.create_sheet('Choices')
    choices.sheet_state = 'hidden'
    choices['A1'] = 'Departments'
    for row, value in enumerate(['Finance', 'Operations', 'Legal'], 2):
        choices.cell(row, 1, value)
    choices['B1'] = 'Item types'
    for row, value in enumerate(['Travel', 'Meals', 'Supplies'], 2):
        choices.cell(row, 2, value)
    for column, heading, values in (
        (3, 'Finance options', ['Accounting', 'Payroll']),
        (4, 'Operations options', ['Facilities', 'Logistics']),
        (5, 'Legal options', ['Contracts', 'Compliance']),
    ):
        choices.cell(1, column, heading)
        for row, value in enumerate(values, 2):
            choices.cell(row, column, value)
    workbook.defined_names.add(
        DefinedName('Departments', attr_text="'Choices'!$A$2:$A$4")
    )
    workbook.defined_names.add(
        DefinedName('ItemTypes', attr_text="'Choices'!$B$2:$B$4")
    )
    workbook.defined_names.add(
        DefinedName('TotalCell', attr_text="'Form'!$E$11")
    )
    for name, column in (
        ('Finance', 'C'),
        ('Operations', 'D'),
        ('Legal', 'E'),
    ):
        workbook.defined_names.add(
            DefinedName(name, attr_text=f"'Choices'!${column}$2:${column}$3")
        )

    department_validation = DataValidation(type='list', formula1='=Departments')
    item_validation = DataValidation(type='list', formula1='=ItemTypes')
    inline_validation = DataValidation(
        type='list',
        formula1='"Normal,Urgent,Deferred"',
    )
    form.add_data_validation(department_validation)
    form.add_data_validation(item_validation)
    form.add_data_validation(inline_validation)
    department_validation.add('B3')
    item_validation.add('C10')
    inline_validation.add('H2')
    form.add_data_validation(DataValidation(
        type='list',
        formula1='=INDIRECT($B$3)',
    ))
    form.data_validations.dataValidation[-1].add('B7')

    summary = workbook.create_sheet('Summary')
    summary['A1'] = 'Summary value'
    summary['B1'] = '=Form!E11'

    workbook.save(OUTPUT)
    workbook.close()
    _add_drawing_textbox(OUTPUT)
    LOGO.unlink()
    print(OUTPUT)


def _add_drawing_textbox(path: Path) -> None:
    drawing_path = 'xl/drawings/drawing1.xml'
    temporary_path = path.with_suffix('.tmp.xlsx')
    with ZipFile(path) as source, ZipFile(temporary_path, 'w', ZIP_DEFLATED) as output:
        for info in source.infolist():
            data = source.read(info.filename)
            if info.filename == drawing_path:
                root = etree.fromstring(data)
                namespaces = {
                    'xdr': 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing',
                    'a': 'http://schemas.openxmlformats.org/drawingml/2006/main',
                }
                anchor = etree.SubElement(
                    root,
                    f"{{{namespaces['xdr']}}}twoCellAnchor",
                    editAs='oneCell',
                )
                for tag, column, row in (('from', 5, 9), ('to', 7, 11)):
                    marker = etree.SubElement(anchor, f"{{{namespaces['xdr']}}}{tag}")
                    etree.SubElement(marker, f"{{{namespaces['xdr']}}}col").text = str(column)
                    etree.SubElement(marker, f"{{{namespaces['xdr']}}}colOff").text = '0'
                    etree.SubElement(marker, f"{{{namespaces['xdr']}}}row").text = str(row)
                    etree.SubElement(marker, f"{{{namespaces['xdr']}}}rowOff").text = '0'
                shape = etree.SubElement(anchor, f"{{{namespaces['xdr']}}}sp")
                non_visual = etree.SubElement(shape, f"{{{namespaces['xdr']}}}nvSpPr")
                etree.SubElement(
                    non_visual,
                    f"{{{namespaces['xdr']}}}cNvPr",
                    id='2',
                    name='Synthetic text box',
                )
                etree.SubElement(
                    non_visual,
                    f"{{{namespaces['xdr']}}}cNvSpPr",
                    txBox='1',
                )
                etree.SubElement(non_visual, f"{{{namespaces['xdr']}}}nvPr")
                shape_properties = etree.SubElement(shape, f"{{{namespaces['xdr']}}}spPr")
                transform = etree.SubElement(shape_properties, f"{{{namespaces['a']}}}xfrm")
                etree.SubElement(transform, f"{{{namespaces['a']}}}off", x='0', y='0')
                etree.SubElement(transform, f"{{{namespaces['a']}}}ext", cx='0', cy='0')
                geometry = etree.SubElement(
                    shape_properties,
                    f"{{{namespaces['a']}}}prstGeom",
                    prst='rect',
                )
                etree.SubElement(geometry, f"{{{namespaces['a']}}}avLst")
                text_body = etree.SubElement(shape, f"{{{namespaces['xdr']}}}txBody")
                etree.SubElement(text_body, f"{{{namespaces['a']}}}bodyPr")
                etree.SubElement(text_body, f"{{{namespaces['a']}}}lstStyle")
                paragraph = etree.SubElement(text_body, f"{{{namespaces['a']}}}p")
                run = etree.SubElement(paragraph, f"{{{namespaces['a']}}}r")
                etree.SubElement(run, f"{{{namespaces['a']}}}rPr", lang='en-US')
                etree.SubElement(run, f"{{{namespaces['a']}}}t").text = (
                    'Synthetic text box fidelity check'
                )
                etree.SubElement(paragraph, f"{{{namespaces['a']}}}endParaRPr", lang='en-US')
                etree.SubElement(anchor, f"{{{namespaces['xdr']}}}clientData")
                data = etree.tostring(
                    root,
                    encoding='UTF-8',
                    xml_declaration=True,
                    standalone=True,
                )
            output.writestr(info, data)
    temporary_path.replace(path)


if __name__ == '__main__':
    create_fixture()
