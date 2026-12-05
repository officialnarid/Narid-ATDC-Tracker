import ExcelJS from 'exceljs';
import type { DprRecord } from '../types/dpr';
import {
  DPR_HOURLY_SLOTS,
  DPR_NIGHT_HOURLY_SLOTS,
  formatMinutesToHHMM,
  isNightShiftSelection,
} from './dprCalculations';

const HEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF0F172A' },
};

const SUBHEADER_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FF1E293B' },
};

const TOTAL_FILL: ExcelJS.Fill = {
  type: 'pattern',
  pattern: 'solid',
  fgColor: { argb: 'FFF1F5F9' },
};

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
  right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
};

function styleHeaderRow(row: ExcelJS.Row, fill: ExcelJS.Fill = SUBHEADER_FILL) {
  row.height = 24;
  row.eachCell((cell) => {
    cell.fill = fill;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = THIN_BORDER;
  });
}

function styleDataRow(row: ExcelJS.Row, numericStartCol?: number) {
  row.height = 20;
  row.eachCell((cell, colNumber) => {
    cell.font = { size: 10, color: { argb: 'FF0F172A' } };
    cell.border = THIN_BORDER;
    const isNum =
      typeof cell.value === 'number' ||
      (numericStartCol !== undefined && colNumber >= numericStartCol && typeof cell.value === 'number');
    cell.alignment = {
      vertical: 'middle',
      horizontal: isNum ? 'right' : 'left',
    };
  });
}

function styleTotalRow(row: ExcelJS.Row) {
  row.height = 22;
  row.eachCell((cell) => {
    cell.fill = TOTAL_FILL;
    cell.font = { bold: true, size: 10, color: { argb: 'FF0F172A' } };
    cell.border = {
      top: { style: 'medium', color: { argb: 'FF64748B' } },
      bottom: { style: 'double', color: { argb: 'FF0F172A' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
    cell.alignment = {
      vertical: 'middle',
      horizontal: typeof cell.value === 'number' ? 'right' : 'left',
    };
  });
}

/**
 * Generates an Excel (.xlsx) ArrayBuffer containing:
 * 1. DPR Register
 * 2. Hourly Production
 * 3. Production Summary
 * 4. Production Losses
 */
export async function buildDprExcelWorkbookBuffer(
  records: DprRecord[],
  exportLabel = 'NARID ATDC Tracker — Production Reports (DPR)'
): Promise<ArrayBuffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'NARID ATDC Tracker';
  wb.created = new Date();

  // ============================================================================
  // Sheet 1: DPR Register (Executive Overview)
  // ============================================================================
  const regSheet = wb.addWorksheet('DPR Register', {
    pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });

  const regHeaders = [
    'Report No.',
    'Date',
    'Production Line',
    'Shift',
    'Drafter',
    'Supervisor',
    'HOD',
    'Staff Employee',
    'Line Leader / Material Feeder',
    'Contractor Direct MP',
    'Total Manpower',
    'From Time',
    'To Time',
    'Working Hrs',
    'OT Hrs',
    'Total Working Hrs',
    'Hourly Total Qty',
    'Total Packing',
    'Total Input',
    'Total Scrap',
    'Total Repairing',
    'Loss Events',
    'Total Loss (HH:MM)',
    'Total Loss (Min)',
    'Created By',
    'Updated At',
  ];

  regSheet.mergeCells(1, 1, 1, regHeaders.length);
  const titleCell = regSheet.getCell(1, 1);
  titleCell.value = exportLabel;
  titleCell.fill = HEADER_FILL;
  titleCell.font = { bold: true, size: 13, color: { argb: 'FFFFFFFF' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left' };
  regSheet.getRow(1).height = 28;

  const regHeaderRow = regSheet.addRow(regHeaders);
  styleHeaderRow(regHeaderRow);

  let sumDirect = 0;
  let sumIndirect = 0;
  let sumContractorDirect = 0;
  let sumTotalMp = 0;
  let sumRegWorkHrs = 0;
  let sumOtHrs = 0;
  let sumTotalWorkHrs = 0;
  let sumHourlyQty = 0;
  let sumPacking = 0;
  let sumInput = 0;
  let sumScrap = 0;
  let sumRepairing = 0;
  let sumLossEvents = 0;
  let sumLossMinutes = 0;

  for (const r of records) {
    const regHrs =
      r.workingStatus.regularWorkingHours ??
      Math.max(0, r.workingStatus.totalWorkingHours - r.workingStatus.otHours);
    const lossEvents = r.productionLossTotals?.totalLossEvents ?? (r.productionLosses?.length || 0);
    const lossMins =
      r.productionLossTotals?.totalLossMinutes ??
      (r.productionLosses || []).reduce((acc, l) => acc + (l.lossMinutes || 0), 0);

    sumDirect += r.manpower.directManpower;
    sumIndirect += r.manpower.indirectManpower;
    sumContractorDirect += r.manpower.contractorDirectManpower;
    sumTotalMp += r.manpower.totalManpower;
    sumRegWorkHrs += regHrs;
    sumOtHrs += r.workingStatus.otHours;
    sumTotalWorkHrs += r.workingStatus.totalWorkingHours;
    sumHourlyQty += r.hourlyTotals.grandTotalQuantity;
    sumPacking += r.summaryTotals.totalPacking;
    sumInput += r.summaryTotals.totalInput;
    sumScrap += r.summaryTotals.totalScrap;
    sumRepairing += r.summaryTotals.totalRepairing;
    sumLossEvents += lossEvents;
    sumLossMinutes += lossMins;

    const shiftLabel =
      r.header.shiftId.toUpperCase() === 'NIGHT' ||
      r.header.shiftName.toLowerCase().includes('night')
        ? 'Night Shift'
        : 'Day Shift';

    const row = regSheet.addRow([
      r.reportNumber || r.id,
      r.header.reportDate,
      r.header.productionLine,
      shiftLabel,
      r.header.drafter,
      r.header.supervisor,
      r.header.hod,
      r.manpower.directManpower,
      r.manpower.indirectManpower,
      r.manpower.contractorDirectManpower,
      r.manpower.totalManpower,
      r.workingStatus.fromTime,
      r.workingStatus.toTime,
      regHrs,
      r.workingStatus.otHours,
      r.workingStatus.totalWorkingHours,
      r.hourlyTotals.grandTotalQuantity,
      r.summaryTotals.totalPacking,
      r.summaryTotals.totalInput,
      r.summaryTotals.totalScrap,
      r.summaryTotals.totalRepairing,
      lossEvents,
      formatMinutesToHHMM(lossMins),
      lossMins,
      r.createdBy,
      r.updatedAt,
    ]);
    styleDataRow(row);
  }

  if (records.length > 0) {
    const totRow = regSheet.addRow([
      'GRAND TOTAL',
      `${records.length} Reports`,
      '',
      '',
      '',
      '',
      '',
      sumDirect,
      sumIndirect,
      sumContractorDirect,
      sumTotalMp,
      '',
      '',
      Math.round(sumRegWorkHrs * 100) / 100,
      Math.round(sumOtHrs * 100) / 100,
      Math.round(sumTotalWorkHrs * 100) / 100,
      Math.round(sumHourlyQty * 100) / 100,
      Math.round(sumPacking * 100) / 100,
      Math.round(sumInput * 100) / 100,
      Math.round(sumScrap * 100) / 100,
      Math.round(sumRepairing * 100) / 100,
      sumLossEvents,
      formatMinutesToHHMM(sumLossMinutes),
      sumLossMinutes,
      '',
      '',
    ]);
    styleTotalRow(totRow);
  }

  regSheet.columns.forEach((col, i) => {
    col.width = i === 0 ? 22 : i <= 8 ? 16 : 14;
  });

  // ============================================================================
  // Sheet 2: Hourly Production Detail (All 13 Hourly Slots)
  // ============================================================================
  const hourlySheet = wb.addWorksheet('Hourly Production', {
    pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });

  const allNight =
    records.length > 0 &&
    records.every((r) => isNightShiftSelection(r.header.shiftId, r.header.shiftName));
  const allDay =
    records.length > 0 &&
    records.every((r) => !isNightShiftSelection(r.header.shiftId, r.header.shiftName));

  const slotColumnLabels = allNight
    ? DPR_NIGHT_HOURLY_SLOTS.map((s) => s.label)
    : allDay
      ? DPR_HOURLY_SLOTS.map((s) => s.label)
      : DPR_HOURLY_SLOTS.map(
          (daySlot, idx) =>
            `Day ${daySlot.shortLabel} / Night ${DPR_NIGHT_HOURLY_SLOTS[idx].shortLabel}`
        );

  const hourlyHeaders = [
    'Report No.',
    'Date',
    'Production Line',
    'Shift',
    'Sr. No.',
    'Model Name',
    'UPH',
    ...slotColumnLabels,
    'Total Quantity',
    'Remarks',
  ];

  const hourlyHeaderRow = hourlySheet.addRow(hourlyHeaders);
  styleHeaderRow(hourlyHeaderRow);

  for (const r of records) {
    for (const hr of r.hourlyRows) {
      const row = hourlySheet.addRow([
        r.reportNumber || r.id,
        r.header.reportDate,
        r.header.productionLine,
        r.header.shiftName,
        hr.srNo,
        hr.modelName,
        hr.uph ?? '',
        ...DPR_HOURLY_SLOTS.map((s) => hr.slots[s.key] ?? ''),
        hr.totalQuantity,
        hr.remarks,
      ]);
      styleDataRow(row);
    }

    if (r.hourlyRows.length > 0) {
      const masterRow = hourlySheet.addRow([
        r.reportNumber || r.id,
        r.header.reportDate,
        r.header.productionLine,
        r.header.shiftName,
        '',
        'MASTER TOTAL',
        r.hourlyTotals.totalUph,
        ...DPR_HOURLY_SLOTS.map((s) => r.hourlyTotals.slots[s.key]),
        r.hourlyTotals.grandTotalQuantity,
        '',
      ]);
      styleTotalRow(masterRow);
    }
  }

  hourlySheet.columns.forEach((col, i) => {
    if (i === 0) col.width = 22;
    else if (i === 5) col.width = 24;
    else if (i === hourlyHeaders.length - 1) col.width = 24;
    else col.width = 12;
  });

  // ============================================================================
  // Sheet 3: Production Summary Detail
  // ============================================================================
  const summarySheet = wb.addWorksheet('Production Summary', {
    pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });

  const summaryHeaders = [
    'Report No.',
    'Report Date',
    'Production Line',
    'Shift',
    'S.No.',
    'Date',
    'Model',
    'Packing',
    'Input',
    'Scrap',
    'Repairing',
    'Remarks',
  ];

  const summaryHeaderRow = summarySheet.addRow(summaryHeaders);
  styleHeaderRow(summaryHeaderRow);

  for (const r of records) {
    for (const sr of r.summaryRows) {
      const row = summarySheet.addRow([
        r.reportNumber || r.id,
        r.header.reportDate,
        r.header.productionLine,
        r.header.shiftName,
        sr.sNo,
        sr.date,
        sr.model,
        sr.packing,
        sr.input,
        sr.scrap,
        sr.repairing,
        sr.remarks,
      ]);
      styleDataRow(row);
    }

    if (r.summaryRows.length > 0) {
      const sumTotalRow = summarySheet.addRow([
        r.reportNumber || r.id,
        r.header.reportDate,
        r.header.productionLine,
        r.header.shiftName,
        '',
        '',
        'TOTAL',
        r.summaryTotals.totalPacking,
        r.summaryTotals.totalInput,
        r.summaryTotals.totalScrap,
        r.summaryTotals.totalRepairing,
        '',
      ]);
      styleTotalRow(sumTotalRow);
    }
  }

  summarySheet.columns.forEach((col, i) => {
    if (i === 0) col.width = 22;
    else if (i === 6) col.width = 24;
    else if (i === summaryHeaders.length - 1) col.width = 26;
    else col.width = 14;
  });

  // ============================================================================
  // Sheet 4: Production Losses (Point 6)
  // ============================================================================
  const lossSheet = wb.addWorksheet('Production Losses', {
    pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });

  const lossHeaders = [
    'Report No.',
    'DPR Date',
    'Production Line',
    'Shift',
    'Sr. No.',
    'Loss Date',
    'Start Time',
    'End Time',
    'Duration (HH:MM)',
    'Loss Minutes',
    'Concern Department',
    'Concern Person',
    'Concern Person HOD',
    'Production Loss Reason',
    'Detailed Remarks',
  ];
  styleHeaderRow(lossSheet.addRow(lossHeaders));

  for (const r of records) {
    const losses = r.productionLosses || [];
    for (const loss of losses) {
      const row = lossSheet.addRow([
        r.reportNumber || r.id,
        r.header.reportDate,
        r.header.productionLine,
        r.header.shiftName,
        loss.srNo,
        loss.lossDate,
        loss.startTime,
        loss.endTime,
        loss.lossDurationFormatted,
        loss.lossMinutes,
        loss.department,
        loss.concernPerson,
        loss.concernPersonHod,
        loss.lossReason,
        loss.detailedRemarks,
      ]);
      styleDataRow(row);
    }

    if (losses.length > 0) {
      const totalMins = losses.reduce((s, l) => s + l.lossMinutes, 0);
      const totRow = lossSheet.addRow([
        r.reportNumber || r.id,
        r.header.reportDate,
        r.header.productionLine,
        r.header.shiftName,
        '',
        '',
        '',
        'TOTAL LOSS',
        formatMinutesToHHMM(totalMins),
        totalMins,
        `${losses.length} Event(s)`,
        '',
        '',
        '',
        '',
      ]);
      styleTotalRow(totRow);
    }
  }

  lossSheet.columns.forEach((col, i) => {
    if (i === 0) col.width = 22;
    else if (i >= 10 && i <= 13) col.width = 20;
    else if (i === 14) col.width = 28;
    else col.width = 14;
  });

  const buf = await wb.xlsx.writeBuffer();
  return buf as ArrayBuffer;
}

function triggerExcelDownload(buffer: ArrayBuffer, filename: string) {
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export async function exportDprRecordsToExcel(records: DprRecord[]): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  const buffer = await buildDprExcelWorkbookBuffer(
    records,
    `NARID ATDC Tracker — Daily Production Report Register (${today})`
  );
  triggerExcelDownload(buffer, `NARID_ATDC_DPR_Register_${today}.xlsx`);
}

export async function exportSingleDprToExcel(record: DprRecord): Promise<void> {
  const safeLine = record.header.productionLine.replace(/[^a-zA-Z0-9_-]/g, '_');
  const buffer = await buildDprExcelWorkbookBuffer(
    [record],
    `NARID ATDC Tracker — Daily Production Report (${record.header.reportDate} | ${record.header.productionLine} | ${record.header.shiftName})`
  );
  triggerExcelDownload(
    buffer,
    `NARID_ATDC_DPR_${record.header.reportDate}_${safeLine}.xlsx`
  );
}
