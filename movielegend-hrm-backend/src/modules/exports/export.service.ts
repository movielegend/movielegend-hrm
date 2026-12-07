import { Injectable } from '@nestjs/common';
import { badRequest } from '../../common/utils/error.util';

export interface ExportResult {
  filename: string;
  mimeType: string;
  encoding: 'utf8' | 'base64';
  content: string;
}

@Injectable()
export class ExportService {
  readonly maxRows = 5000;

  exportCsv(filename: string, rows: Array<Record<string, unknown>>): ExportResult {
    this.assertLimit(rows.length);
    const headers = this.headers(rows);
    const lines = [headers.join(',')].concat(
      rows.map((row) => headers.map((header) => this.csvCell(row[header])).join(',')),
    );
    return {
      filename: this.safeFilename(filename, 'csv'),
      mimeType: 'text/csv; charset=utf-8',
      encoding: 'utf8',
      content: `\uFEFF${lines.join('\n')}`,
    };
  }

  exportExcel(filename: string, rows: Array<Record<string, unknown>>): ExportResult {
    this.assertLimit(rows.length);
    const headers = this.headers(rows);
    
    const data: any[][] = [headers];
    for (const row of rows) {
      data.push(headers.map(h => row[h]));
    }
    
    const xlsx = require('xlsx');
    const ws = xlsx.utils.aoa_to_sheet(data);
    const wb = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(wb, ws, 'Report');
    const buffer = xlsx.write(wb, { type: 'buffer', bookType: 'xlsx' });

    return {
      filename: this.safeFilename(filename, 'xlsx'),
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      encoding: 'base64',
      content: buffer.toString('base64'),
    };
  }

  async exportAttendanceDetailExcel(filename: string, reportData: any): Promise<ExportResult> {
    const { startDate, endDate, userGroups } = reportData;
    const startStr = startDate.toISOString().split('T')[0];
    const endStr = endDate.toISOString().split('T')[0];
    
    const headers = [
      'Mã NV', 'Tên nhân viên', 'Phòng ban', 'Ngày', 'Thứ', 'Vào', 'Ra', 'Công',
      'Giờ thực tế', 'Giờ dư (Live)', 'Tăng ca x100%', 'Tăng ca x150%', 'Đi muộn ca chiều', 'Đi muộn ca sáng',
      'Tổng đi muộn', 'Về sớm', 'Tổng đi muộn + về sớm', 'Trừ đi muộn/quên chấm công', 'Hỗ trợ làm đêm',
      'Ghi chú'
    ];

    const exceljs = require('exceljs');
    const workbook = new exceljs.Workbook();
    const worksheet = workbook.addWorksheet('Attendance');

    // Add title row
    const titleRow = worksheet.addRow([`Từ ngày ${startStr} đến ngày ${endStr}`]);
    worksheet.mergeCells('A1:T1');
    titleRow.getCell(1).font = { bold: true, size: 14 };
    titleRow.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };
    titleRow.height = 25;

    // Add header row
    const headerRow = worksheet.addRow(headers);
    headerRow.height = 30;
    headerRow.eachCell((cell: any, colNumber: number) => {
      cell.font = { bold: true };
      cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      cell.border = {
        top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' }
      };
      if (colNumber >= 8 && colNumber <= 12) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF92D050' } }; // Green
      } else {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } }; // Yellow
      }
    });

    // Set column widths
    worksheet.columns = [
      { width: 10 }, { width: 20 }, { width: 15 }, { width: 12 },
      { width: 10 }, { width: 10 }, { width: 10 }, { width: 10 }, { width: 12 }, { width: 14 },
      { width: 15 }, { width: 15 }, { width: 15 }, { width: 15 },
      { width: 15 }, { width: 12 }, { width: 22 }, { width: 15 }, { width: 15 },
      { width: 25 }
    ];

    for (const group of userGroups) {
      if (group.length === 0) continue;
      const first = group[0];
      
      let sumCong = 0, sumTru = 0, sumDem = 0;
      let sumTotalMinutes = 0, sumSurplusMinutes = 0, sumOt100 = 0, sumOt150 = 0, sumMuon = 0, sumSom = 0;
      for (const row of group) {
        sumCong += row.attendance;
        sumTotalMinutes += (row._rawTotalHours || 0);
        sumSurplusMinutes += (row._rawSurplusMinutes || 0);
        sumOt100 += (row._rawOt100 || 0);
        sumOt150 += (row._rawOt150 || 0) + (row._rawOt200 || 0);
        sumMuon += (row._rawLate || 0);
        sumSom += (row._rawEarly || 0);
        sumTru += (row.lateDeduction || 0);
        sumDem += (row.nightAllowance || 0);
      }
      
      const formatHrs = (mins: number) => {
        if (!mins) return '0:00:00';
        const h = Math.floor(mins / 60);
        const m = mins % 60;
        return `${h}:${m.toString().padStart(2, '0')}:00`;
      };

      const summaryRow = worksheet.addRow([
        first.employeeCode, first.employeeName, first.department, '', '', '', '',
        sumCong, formatHrs(sumTotalMinutes), formatHrs(sumSurplusMinutes),
        formatHrs(sumOt100), formatHrs(sumOt150), '', '',
        formatHrs(sumMuon), formatHrs(sumSom), formatHrs(sumMuon + sumSom), sumTru, sumDem,
        ''
      ]);

      summaryRow.eachCell((cell: any) => {
        cell.font = { bold: true };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFF00' } }; // Yellow
        cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
      });

      for (const row of group) {
        const dataRow = worksheet.addRow([
          '', '', '', row.date, row.dayOfWeek, row.checkIn, row.checkOut,
          row.attendance, row.totalHours, formatHrs(row._rawSurplusMinutes || 0),
          row.overtime100 || '0:00:00', row.overtime150,
          row.lateAfternoon, row.lateMorning, row.totalLate, row.earlyLeave,
          row.totalLateAndEarly, row.lateDeduction, row.nightAllowance,
          row.notes || ''
        ]);
        dataRow.eachCell((cell: any, colNumber: number) => {
          if (colNumber > 3) {
            cell.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
          }
        });
      }
    }

    const buffer = await workbook.xlsx.writeBuffer();
    return {
      filename: this.safeFilename(filename, 'xlsx'),
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      encoding: 'base64',
      content: Buffer.from(buffer).toString('base64'),
    };
  }

  safeFilename(name: string, extension: string): string {
    const safe = name.toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'report';
    return `${safe}.${extension}`;
  }

  private assertLimit(count: number) {
    if (count > this.maxRows) throw badRequest('EXPORT_LIMIT_EXCEEDED', `Export limit is ${this.maxRows} rows`);
  }

  private headers(rows: Array<Record<string, unknown>>) {
    return rows.length ? Object.keys(rows[0]) : ['empty'];
  }

  private csvCell(value: unknown) {
    const text = value === null || value === undefined ? '' : String(value);
    return `"${text.replace(/"/g, '""')}"`;
  }

  private excelCell(value: unknown) {
    if (typeof value === 'number') return `<Cell><Data ss:Type="Number">${value}</Data></Cell>`;
    return `<Cell><Data ss:Type="String">${this.xml(value === null || value === undefined ? '' : String(value))}</Data></Cell>`;
  }

  private xml(value: string) {
    return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
}
