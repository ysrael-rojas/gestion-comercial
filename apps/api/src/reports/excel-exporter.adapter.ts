import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';

export type SpreadsheetCellValue = string | number | null;

export interface SpreadsheetColumn {
  key: string;
  header: string;
  width?: number;
  align?: 'left' | 'right' | 'center';
  numFmt?: string;
}

export interface SpreadsheetSheetSpec {
  name: string;
  title: string;
  subtitle?: string;
  columns: SpreadsheetColumn[];
  rows: Array<Record<string, SpreadsheetCellValue>>;
  totalsRow?: Record<string, SpreadsheetCellValue>;
}

export interface SpreadsheetWorkbookSpec {
  creator: string;
  sheets: SpreadsheetSheetSpec[];
}

export interface SpreadsheetExporter {
  exportWorkbook(spec: SpreadsheetWorkbookSpec): Promise<Buffer>;
}

export const SPREADSHEET_EXPORTER = Symbol('SPREADSHEET_EXPORTER');

const FORMULA_PREFIX_PATTERN = /^[=+\-@\t\r]/;

export function neutralizeSpreadsheetFormula(value: SpreadsheetCellValue): SpreadsheetCellValue {
  if (typeof value === 'string' && FORMULA_PREFIX_PATTERN.test(value)) {
    return `'${value}`;
  }
  return value;
}

function sanitizeSheetName(raw: string): string {
  const cleaned = raw.replace(/[\\/*?:[\]]/g, ' ').trim();
  return (cleaned || 'Reporte').slice(0, 31);
}

@Injectable()
export class ExcelJsSpreadsheetExporter implements SpreadsheetExporter {
  async exportWorkbook(spec: SpreadsheetWorkbookSpec): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = spec.creator;
    workbook.created = new Date();

    for (const sheetSpec of spec.sheets) {
      const sheet = workbook.addWorksheet(sanitizeSheetName(sheetSpec.name));
      const columnCount = Math.max(sheetSpec.columns.length, 1);

      const titleRow = sheet.addRow([neutralizeSpreadsheetFormula(sheetSpec.title)]);
      titleRow.font = { bold: true, size: 13, color: { argb: 'FF0F172A' } };
      if (columnCount > 1) {
        sheet.mergeCells(1, 1, 1, columnCount);
      }

      if (sheetSpec.subtitle) {
        const subtitleRow = sheet.addRow([neutralizeSpreadsheetFormula(sheetSpec.subtitle)]);
        subtitleRow.font = { size: 10, color: { argb: 'FF475569' } };
        if (columnCount > 1) {
          sheet.mergeCells(2, 1, 2, columnCount);
        }
      }

      sheet.addRow([]);

      const headerValues = sheetSpec.columns.map((col) => col.header);
      const headerRow = sheet.addRow(headerValues);
      headerRow.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
      headerRow.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FF0F3D5E' },
      };
      headerRow.alignment = { vertical: 'middle' };

      sheetSpec.columns.forEach((col, index) => {
        const excelCol = sheet.getColumn(index + 1);
        excelCol.width = col.width ?? Math.max(col.header.length + 6, 16);
      });

      for (const rowData of sheetSpec.rows) {
        const values = sheetSpec.columns.map((col) =>
          neutralizeSpreadsheetFormula(rowData[col.key] ?? ''),
        );
        const row = sheet.addRow(values);
        sheetSpec.columns.forEach((col, idx) => {
          const cell = row.getCell(idx + 1);
          if (col.align) {
            cell.alignment = { horizontal: col.align };
          }
          if (col.numFmt && typeof rowData[col.key] === 'number') {
            cell.numFmt = col.numFmt;
          }
        });
      }

      if (sheetSpec.totalsRow) {
        const totalValues = sheetSpec.columns.map((col) =>
          neutralizeSpreadsheetFormula(sheetSpec.totalsRow?.[col.key] ?? ''),
        );
        const totalRow = sheet.addRow(totalValues);
        totalRow.font = { bold: true, size: 10, color: { argb: 'FF0F172A' } };
        totalRow.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FFF1F5F9' },
        };
        sheetSpec.columns.forEach((col, idx) => {
          const cell = totalRow.getCell(idx + 1);
          if (col.align) {
            cell.alignment = { horizontal: col.align };
          }
          if (col.numFmt && typeof sheetSpec.totalsRow?.[col.key] === 'number') {
            cell.numFmt = col.numFmt;
          }
        });
      }
    }

    const arrayBuffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(arrayBuffer);
  }
}
