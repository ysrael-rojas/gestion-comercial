import { Injectable } from '@nestjs/common';
import { Document, Page, renderToBuffer, StyleSheet, Text, View } from '@react-pdf/renderer';
import React from 'react';

export interface PdfSummaryItem {
  label: string;
  value: string;
  hint?: string;
}

export interface PdfTableColumn {
  header: string;
  flex: number;
  align?: 'left' | 'right';
}

export interface PdfTableSection {
  title: string;
  columns: PdfTableColumn[];
  rows: string[][];
  emptyMessage?: string;
}

export interface PdfReportSpec {
  title: string;
  subtitle: string;
  organizationName: string;
  organizationRuc: string;
  periodLabel: string;
  generatedAtLabel: string;
  summaryItems: PdfSummaryItem[];
  sections: PdfTableSection[];
  notes?: string[];
}

const styles = StyleSheet.create({
  page: {
    paddingTop: 28,
    paddingBottom: 36,
    paddingHorizontal: 28,
    fontFamily: 'Helvetica',
    fontSize: 9,
    color: '#0F172A',
    backgroundColor: '#FFFFFF',
  },
  header: {
    borderBottomWidth: 1.5,
    borderBottomColor: '#0F3D5E',
    paddingBottom: 10,
    marginBottom: 14,
  },
  orgRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  orgName: {
    fontSize: 10,
    fontFamily: 'Helvetica-Bold',
    color: '#0F3D5E',
  },
  orgMeta: {
    fontSize: 8.5,
    color: '#475569',
  },
  title: {
    fontSize: 16,
    fontFamily: 'Helvetica-Bold',
    color: '#0F172A',
    marginBottom: 3,
  },
  subtitle: {
    fontSize: 9.5,
    color: '#475569',
    marginBottom: 4,
  },
  periodText: {
    fontSize: 8.5,
    fontFamily: 'Helvetica-Bold',
    color: '#1E293B',
  },
  summaryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 14,
  },
  summaryCard: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 4,
    paddingVertical: 7,
    paddingHorizontal: 9,
    minWidth: '30%',
    flexGrow: 1,
    backgroundColor: '#F8FAFC',
  },
  summaryLabel: {
    fontSize: 8,
    color: '#475569',
    marginBottom: 2,
  },
  summaryValue: {
    fontSize: 12,
    fontFamily: 'Helvetica-Bold',
    color: '#0F172A',
  },
  summaryHint: {
    fontSize: 7.5,
    color: '#64748B',
    marginTop: 2,
  },
  section: {
    marginBottom: 12,
  },
  sectionTitle: {
    fontSize: 10.5,
    fontFamily: 'Helvetica-Bold',
    color: '#0F3D5E',
    marginBottom: 5,
  },
  tableHeader: {
    flexDirection: 'row',
    backgroundColor: '#0F3D5E',
    color: '#FFFFFF',
    paddingVertical: 5,
    paddingHorizontal: 6,
    borderTopLeftRadius: 3,
    borderTopRightRadius: 3,
  },
  tableHeaderCell: {
    fontSize: 8,
    fontFamily: 'Helvetica-Bold',
    color: '#FFFFFF',
  },
  tableRow: {
    flexDirection: 'row',
    borderBottomWidth: 0.75,
    borderBottomColor: '#E2E8F0',
    paddingVertical: 5,
    paddingHorizontal: 6,
  },
  tableRowAlt: {
    backgroundColor: '#F8FAFC',
  },
  tableCell: {
    fontSize: 8.2,
    color: '#1E293B',
  },
  emptyBox: {
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 3,
    padding: 10,
    fontSize: 8.5,
    color: '#64748B',
  },
  notesBox: {
    marginTop: 6,
    padding: 8,
    borderRadius: 3,
    backgroundColor: '#F1F5F9',
  },
  noteText: {
    fontSize: 8,
    color: '#334155',
    marginBottom: 2,
  },
  footer: {
    position: 'absolute',
    bottom: 16,
    left: 28,
    right: 28,
    flexDirection: 'row',
    justifyContent: 'space-between',
    borderTopWidth: 0.75,
    borderTopColor: '#CBD5E1',
    paddingTop: 5,
    fontSize: 7.5,
    color: '#64748B',
  },
});

const h = React.createElement;

function buildPdfDocument(spec: PdfReportSpec): React.ReactElement {
  return h(
    Document,
    { title: spec.title, author: spec.organizationName },
    h(
      Page,
      { size: 'A4', style: styles.page },
      h(
        View,
        { style: styles.header },
        h(
          View,
          { style: styles.orgRow },
          h(Text, { style: styles.orgName }, spec.organizationName),
          h(Text, { style: styles.orgMeta }, `RUC ${spec.organizationRuc}`),
        ),
        h(Text, { style: styles.title }, spec.title),
        h(Text, { style: styles.subtitle }, spec.subtitle),
        h(Text, { style: styles.periodText }, `Periodo: ${spec.periodLabel}`),
      ),
      h(
        View,
        { style: styles.summaryGrid },
        ...spec.summaryItems.map((item, idx) =>
          h(
            View,
            { key: `summary-${idx}`, style: styles.summaryCard },
            h(Text, { style: styles.summaryLabel }, item.label),
            h(Text, { style: styles.summaryValue }, item.value),
            item.hint ? h(Text, { style: styles.summaryHint }, item.hint) : null,
          ),
        ),
      ),
      ...spec.sections.map((section, sectionIdx) =>
        h(
          View,
          { key: `section-${sectionIdx}`, style: styles.section },
          h(Text, { style: styles.sectionTitle }, section.title),
          section.rows.length === 0
            ? h(
                Text,
                { style: styles.emptyBox },
                section.emptyMessage ?? 'Sin registros en este periodo.',
              )
            : h(
                View,
                null,
                h(
                  View,
                  { style: styles.tableHeader },
                  ...section.columns.map((col, colIdx) =>
                    h(
                      Text,
                      {
                        key: `h-${colIdx}`,
                        style: [
                          styles.tableHeaderCell,
                          { flex: col.flex, textAlign: col.align ?? 'left' },
                        ],
                      },
                      col.header,
                    ),
                  ),
                ),
                ...section.rows.map((row, rowIdx) =>
                  h(
                    View,
                    {
                      key: `r-${rowIdx}`,
                      style:
                        rowIdx % 2 === 1 ? [styles.tableRow, styles.tableRowAlt] : styles.tableRow,
                      wrap: false,
                    },
                    ...section.columns.map((col, colIdx) =>
                      h(
                        Text,
                        {
                          key: `c-${rowIdx}-${colIdx}`,
                          style: [
                            styles.tableCell,
                            { flex: col.flex, textAlign: col.align ?? 'left' },
                          ],
                        },
                        row[colIdx] ?? '',
                      ),
                    ),
                  ),
                ),
              ),
        ),
      ),
      spec.notes && spec.notes.length > 0
        ? h(
            View,
            { style: styles.notesBox },
            ...spec.notes.map((note, idx) =>
              h(Text, { key: `note-${idx}`, style: styles.noteText }, `• ${note}`),
            ),
          )
        : null,
      h(
        View,
        { style: styles.footer, fixed: true },
        h(Text, null, `Generado el ${spec.generatedAtLabel} (hora Lima)`),
        h(
          Text,
          {
            render: ({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) =>
              `Página ${pageNumber} de ${totalPages}`,
          },
          null,
        ),
      ),
    ),
  );
}

@Injectable()
export class PdfExporterService {
  async exportPdf(spec: PdfReportSpec): Promise<Buffer> {
    const doc = buildPdfDocument(spec);
    const buffer = await renderToBuffer(doc as unknown as Parameters<typeof renderToBuffer>[0]);
    return Buffer.from(buffer);
  }
}
