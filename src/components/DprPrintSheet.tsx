import React from 'react';
import type { DprRecord } from '../types/dpr';
import {
  formatMinutesToHHMM,
  formatNumberDisplay,
  getDprHourlyRangeLabel,
  getDprHourlySlotsForShift,
} from '../utils/dprCalculations';

interface DprPrintSheetProps {
  record: DprRecord;
}

/**
 * Print-ready A4 Landscape Daily Production Report (DPR) sheet.
 * Branded strictly for NARID ATDC Tracker with crisp industrial grid borders,
 * aligned tabular figures, Master Total row, Production Summary, Production Loss Details,
 * and sign-off block.
 */
export const DprPrintSheet: React.FC<DprPrintSheetProps> = ({ record }) => {
  const { header, manpower, workingStatus, hourlyRows, hourlyTotals, summaryRows, summaryTotals } =
    record;

  const displayShiftName =
    header.shiftId.toUpperCase() === 'NIGHT' || header.shiftName.toLowerCase().includes('night')
      ? 'Night Shift'
      : 'Day Shift';

  const hourlySlots = getDprHourlySlotsForShift(header.shiftId, header.shiftName);
  const hourlyRangeLabel = getDprHourlyRangeLabel(header.shiftId, header.shiftName);

  const productionLosses = Array.isArray(record.productionLosses) ? record.productionLosses : [];
  const lossTotals = record.productionLossTotals || {
    totalLossEvents: productionLosses.length,
    totalLossMinutes: productionLosses.reduce((s, r) => s + (r.lossMinutes || 0), 0),
    totalLossTimeFormatted: formatMinutesToHHMM(
      productionLosses.reduce((s, r) => s + (r.lossMinutes || 0), 0)
    ),
    mergedUniqueLossMinutes: productionLosses.reduce((s, r) => s + (r.lossMinutes || 0), 0),
    mergedUniqueLossTimeFormatted: formatMinutesToHHMM(
      productionLosses.reduce((s, r) => s + (r.lossMinutes || 0), 0)
    ),
  };

  return (
    <div className="dpr-print-sheet bg-white text-slate-900 border border-slate-300 rounded-lg p-5 print:p-0 print:border-0 print:rounded-none print:shadow-none">
      {/* Top Document Title Bar */}
      <div className="border-2 border-slate-900">
        <div className="grid grid-cols-12 border-b-2 border-slate-900 bg-slate-50 print:bg-slate-100">
          <div className="col-span-3 p-2.5 border-r border-slate-900 flex flex-col justify-center">
            <div className="text-[11px] font-bold tracking-wider uppercase text-slate-900">
              NARID ATDC TRACKER
            </div>
            <div className="text-[10px] text-slate-600 mt-0.5">
              Production Operations
            </div>
          </div>
          <div className="col-span-6 p-2.5 border-r border-slate-900 flex flex-col items-center justify-center text-center">
            <h1 className="text-base font-bold tracking-wide uppercase text-slate-900">
              DAILY PRODUCTION REPORT (DPR)
            </h1>
            <div className="text-[10px] text-slate-600 mt-0.5">
              Line: <span className="font-semibold text-slate-900">{header.productionLine}</span>
              {'  |  '}
              Shift: <span className="font-semibold text-slate-900">{displayShiftName}</span>
            </div>
          </div>
          <div className="col-span-3 p-2 text-[10px] flex flex-col justify-center gap-0.5 tabular-nums">
            <div className="flex justify-between gap-2">
              <span className="text-slate-600 font-medium">Report No:</span>
              <span className="font-semibold text-slate-900">{record.reportNumber || record.id}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-600 font-medium">Date:</span>
              <span className="font-semibold text-slate-900">{header.reportDate}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-600 font-medium">Shift:</span>
              <span className="font-semibold text-slate-900">{displayShiftName}</span>
            </div>
          </div>
        </div>

        {/* Header Info + Manpower + Working Status Grid */}
        <div className="grid grid-cols-12 text-[11px] border-b-2 border-slate-900">
          {/* Header Metadata */}
          <div className="col-span-5 border-r border-slate-900">
            <div className="bg-slate-800 text-white px-2 py-1 text-[10px] font-semibold uppercase tracking-wider">
              Header Information
            </div>
            <table className="w-full border-collapse text-[10.5px]">
              <tbody>
                <tr className="border-b border-slate-300">
                  <td className="px-2 py-1.5 font-semibold bg-slate-50 w-24 border-r border-slate-300">Date</td>
                  <td className="px-2 py-1.5 tabular-nums border-r border-slate-300">{header.reportDate}</td>
                  <td className="px-2 py-1.5 font-semibold bg-slate-50 w-24 border-r border-slate-300">Line</td>
                  <td className="px-2 py-1.5 font-semibold">{header.productionLine}</td>
                </tr>
                <tr className="border-b border-slate-300">
                  <td className="px-2 py-1.5 font-semibold bg-slate-50 border-r border-slate-300">Shift</td>
                  <td className="px-2 py-1.5 border-r border-slate-300">{displayShiftName}</td>
                  <td className="px-2 py-1.5 font-semibold bg-slate-50 border-r border-slate-300">Drafter</td>
                  <td className="px-2 py-1.5">{header.drafter || '—'}</td>
                </tr>
                <tr>
                  <td className="px-2 py-1.5 font-semibold bg-slate-50 border-r border-slate-300">Supervisor</td>
                  <td className="px-2 py-1.5 border-r border-slate-300">{header.supervisor || '—'}</td>
                  <td className="px-2 py-1.5 font-semibold bg-slate-50 border-r border-slate-300">HOD</td>
                  <td className="px-2 py-1.5">{header.hod || '—'}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Manpower Details */}
          <div className="col-span-4 border-r border-slate-900">
            <div className="bg-slate-800 text-white px-2 py-1 text-[10px] font-semibold uppercase tracking-wider">
              Manpower Details
            </div>
            <table className="w-full border-collapse text-[10.5px] tabular-nums">
              <tbody>
                <tr className="border-b border-slate-300">
                  <td className="px-2 py-1 font-semibold bg-slate-50 border-r border-slate-300">Staff Employee</td>
                  <td className="px-2 py-1 text-right font-medium">{manpower.directManpower}</td>
                </tr>
                <tr className="border-b border-slate-300">
                  <td className="px-2 py-1 font-semibold bg-slate-50 border-r border-slate-300">Line Leader / Material Feeder</td>
                  <td className="px-2 py-1 text-right font-medium">{manpower.indirectManpower}</td>
                </tr>
                <tr className="border-b border-slate-300">
                  <td className="px-2 py-1 font-semibold bg-slate-50 border-r border-slate-300">Contractor Direct MP</td>
                  <td className="px-2 py-1 text-right font-medium">{manpower.contractorDirectManpower}</td>
                </tr>
                <tr className="bg-slate-100">
                  <td className="px-2 py-1 font-bold border-r border-slate-300">
                    Total Manpower
                  </td>
                  <td className="px-2 py-1 text-right font-bold text-slate-900">{manpower.totalManpower}</td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Working Status */}
          <div className="col-span-3">
            <div className="bg-slate-800 text-white px-2 py-1 text-[10px] font-semibold uppercase tracking-wider">
              Working Status
            </div>
            <table className="w-full border-collapse text-[10.5px] tabular-nums">
              <tbody>
                <tr className="border-b border-slate-300">
                  <td className="px-2 py-1 font-semibold bg-slate-50 border-r border-slate-300">From – To Time</td>
                  <td className="px-2 py-1 text-right font-medium">
                    {workingStatus.fromTime} – {workingStatus.toTime}
                    {workingStatus.crossesMidnight ? ' (+1d)' : ''}
                  </td>
                </tr>
                <tr className="border-b border-slate-300">
                  <td className="px-2 py-1 font-semibold bg-slate-50 border-r border-slate-300">Working Hours</td>
                  <td className="px-2 py-1 text-right font-medium">
                    {(workingStatus.regularWorkingHours ?? Math.max(0, workingStatus.totalWorkingHours - workingStatus.otHours)).toFixed(2)} hrs
                  </td>
                </tr>
                <tr className="border-b border-slate-300">
                  <td className="px-2 py-1 font-semibold bg-slate-50 border-r border-slate-300">OT Hours</td>
                  <td className="px-2 py-1 text-right font-medium">{workingStatus.otHours.toFixed(2)} hrs</td>
                </tr>
                <tr className="bg-slate-100">
                  <td className="px-2 py-1 font-bold border-r border-slate-300">Total Working Hrs</td>
                  <td className="px-2 py-1 text-right font-bold">{workingStatus.totalWorkingHours.toFixed(2)} hrs</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* Hourly Production Details Table */}
        <div className="border-b-2 border-slate-900">
          <div className="bg-slate-800 text-white px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider flex justify-between items-center">
            <span>Hourly Production Details</span>
            <span className="font-normal opacity-90">Time Slots: {hourlyRangeLabel} (13 Slots)</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[10px] tabular-nums">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-900 text-slate-900">
                  <th className="px-1.5 py-1.5 border-r border-slate-400 text-center w-9">Sr.</th>
                  <th className="px-2 py-1.5 border-r border-slate-400 text-left min-w-[110px]">Model Name</th>
                  <th className="px-1.5 py-1.5 border-r border-slate-400 text-right w-11">UPH</th>
                  {hourlySlots.map((slot) => (
                    <th
                      key={slot.key}
                      className="px-1 py-1.5 border-r border-slate-400 text-center whitespace-nowrap"
                    >
                      {slot.shortLabel}
                    </th>
                  ))}
                  <th className="px-1.5 py-1.5 border-r border-slate-400 text-right font-bold w-14">Total Qty</th>
                  <th className="px-2 py-1.5 text-left min-w-[90px]">Remarks</th>
                </tr>
              </thead>
              <tbody>
                {hourlyRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={hourlySlots.length + 5}
                      className="px-3 py-3 text-center text-slate-500 italic"
                    >
                      No hourly production rows recorded.
                    </td>
                  </tr>
                ) : (
                  hourlyRows.map((row) => (
                    <tr key={row.id} className="border-b border-slate-300">
                      <td className="px-1.5 py-1 border-r border-slate-300 text-center">{row.srNo}</td>
                      <td className="px-2 py-1 border-r border-slate-300 font-medium">{row.modelName}</td>
                      <td className="px-1.5 py-1 border-r border-slate-300 text-right">
                        {row.uph !== null ? formatNumberDisplay(row.uph) : ''}
                      </td>
                      {hourlySlots.map((slot) => (
                        <td
                          key={slot.key}
                          className="px-1 py-1 border-r border-slate-300 text-right"
                        >
                          {row.slots[slot.key] !== null ? formatNumberDisplay(row.slots[slot.key]) : ''}
                        </td>
                      ))}
                      <td className="px-1.5 py-1 border-r border-slate-300 text-right font-semibold bg-slate-50">
                        {formatNumberDisplay(row.totalQuantity)}
                      </td>
                      <td className="px-2 py-1 text-left text-slate-700">{row.remarks}</td>
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot>
                <tr className="bg-slate-200/80 border-t-2 border-slate-900 font-bold text-slate-900">
                  <td colSpan={2} className="px-2 py-1.5 border-r border-slate-400 uppercase text-[10px]">
                    Master Total
                  </td>
                  <td className="px-1.5 py-1.5 border-r border-slate-400 text-right">
                    {formatNumberDisplay(hourlyTotals.totalUph)}
                  </td>
                  {hourlySlots.map((slot) => (
                    <td
                      key={slot.key}
                      className="px-1 py-1.5 border-r border-slate-400 text-right"
                    >
                      {formatNumberDisplay(hourlyTotals.slots[slot.key])}
                    </td>
                  ))}
                  <td className="px-1.5 py-1.5 border-r border-slate-400 text-right bg-slate-300/70">
                    {formatNumberDisplay(hourlyTotals.grandTotalQuantity)}
                  </td>
                  <td className="px-2 py-1.5"></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        {/* Production Summary Table */}
        <div className="border-b-2 border-slate-900">
          <div className="bg-slate-800 text-white px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider">
            Production Summary
          </div>
          <table className="w-full border-collapse text-[10.5px] tabular-nums">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-900 text-slate-900">
                <th className="px-2 py-1.5 border-r border-slate-400 text-center w-12">S.No.</th>
                <th className="px-2 py-1.5 border-r border-slate-400 text-left w-28">Date</th>
                <th className="px-2 py-1.5 border-r border-slate-400 text-left">Model</th>
                <th className="px-2 py-1.5 border-r border-slate-400 text-right w-24">Packing</th>
                <th className="px-2 py-1.5 border-r border-slate-400 text-right w-24">Input</th>
                <th className="px-2 py-1.5 border-r border-slate-400 text-right w-24">Scrap</th>
                <th className="px-2 py-1.5 border-r border-slate-400 text-right w-24">Repairing</th>
                <th className="px-2 py-1.5 text-left">Remarks</th>
              </tr>
            </thead>
            <tbody>
              {summaryRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-3 py-3 text-center text-slate-500 italic">
                    No production summary rows recorded.
                  </td>
                </tr>
              ) : (
                summaryRows.map((row) => (
                  <tr key={row.id} className="border-b border-slate-300">
                    <td className="px-2 py-1 border-r border-slate-300 text-center">{row.sNo}</td>
                    <td className="px-2 py-1 border-r border-slate-300">{row.date}</td>
                    <td className="px-2 py-1 border-r border-slate-300 font-medium">{row.model}</td>
                    <td className="px-2 py-1 border-r border-slate-300 text-right">{formatNumberDisplay(row.packing)}</td>
                    <td className="px-2 py-1 border-r border-slate-300 text-right">{formatNumberDisplay(row.input)}</td>
                    <td className="px-2 py-1 border-r border-slate-300 text-right">{formatNumberDisplay(row.scrap)}</td>
                    <td className="px-2 py-1 border-r border-slate-300 text-right">{formatNumberDisplay(row.repairing)}</td>
                    <td className="px-2 py-1 text-left text-slate-700">{row.remarks}</td>
                  </tr>
                ))
              )}
            </tbody>
            <tfoot>
              <tr className="bg-slate-200/80 border-t-2 border-slate-900 font-bold text-slate-900">
                <td colSpan={3} className="px-2 py-1.5 border-r border-slate-400 uppercase text-[10px]">
                  Summary Total
                </td>
                <td className="px-2 py-1.5 border-r border-slate-400 text-right">
                  {formatNumberDisplay(summaryTotals.totalPacking)}
                </td>
                <td className="px-2 py-1.5 border-r border-slate-400 text-right">
                  {formatNumberDisplay(summaryTotals.totalInput)}
                </td>
                <td className="px-2 py-1.5 border-r border-slate-400 text-right">
                  {formatNumberDisplay(summaryTotals.totalScrap)}
                </td>
                <td className="px-2 py-1.5 border-r border-slate-400 text-right">
                  {formatNumberDisplay(summaryTotals.totalRepairing)}
                </td>
                <td className="px-2 py-1.5"></td>
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Section 6: Production Loss Details */}
        <div className="border-b-2 border-slate-900">
          <div className="bg-slate-800 text-white px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider flex justify-between items-center">
            <span>6. Production Loss Details</span>
            <span className="font-normal opacity-90 tabular-nums">
              Events: {lossTotals.totalLossEvents} | Total Loss: {lossTotals.totalLossTimeFormatted} ({lossTotals.totalLossMinutes} min)
            </span>
          </div>
          <table className="w-full border-collapse text-[10px] tabular-nums">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-900 text-slate-900">
                <th className="px-1.5 py-1.5 border-r border-slate-400 text-center w-8">Sr.</th>
                <th className="px-2 py-1.5 border-r border-slate-400 text-left w-20">Loss Date</th>
                <th className="px-1.5 py-1.5 border-r border-slate-400 text-center w-16">Start</th>
                <th className="px-1.5 py-1.5 border-r border-slate-400 text-center w-16">End</th>
                <th className="px-1.5 py-1.5 border-r border-slate-400 text-right w-16">Duration</th>
                <th className="px-2 py-1.5 border-r border-slate-400 text-left">Department</th>
                <th className="px-2 py-1.5 border-r border-slate-400 text-left">Concern Person</th>
                <th className="px-2 py-1.5 border-r border-slate-400 text-left">Dept. HOD</th>
                <th className="px-2 py-1.5 border-r border-slate-400 text-left">Loss Reason</th>
                <th className="px-2 py-1.5 text-left">Remarks</th>
              </tr>
            </thead>
            <tbody>
              {productionLosses.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-3 py-2.5 text-center text-slate-500 italic">
                    No production losses or stoppages recorded for this shift.
                  </td>
                </tr>
              ) : (
                productionLosses.map((loss) => (
                  <tr key={loss.id} className="border-b border-slate-300">
                    <td className="px-1.5 py-1 border-r border-slate-300 text-center">{loss.srNo}</td>
                    <td className="px-2 py-1 border-r border-slate-300">{loss.lossDate}</td>
                    <td className="px-1.5 py-1 border-r border-slate-300 text-center">{loss.startTime}</td>
                    <td className="px-1.5 py-1 border-r border-slate-300 text-center">
                      {loss.endTime}
                      {loss.crossesMidnight ? ' (+1d)' : ''}
                    </td>
                    <td className="px-1.5 py-1 border-r border-slate-300 text-right font-semibold">
                      {loss.lossDurationFormatted} ({loss.lossMinutes}m)
                    </td>
                    <td className="px-2 py-1 border-r border-slate-300">{loss.department || '—'}</td>
                    <td className="px-2 py-1 border-r border-slate-300">{loss.concernPerson || '—'}</td>
                    <td className="px-2 py-1 border-r border-slate-300">{loss.concernPersonHod || '—'}</td>
                    <td className="px-2 py-1 border-r border-slate-300 font-medium">{loss.lossReason || '—'}</td>
                    <td className="px-2 py-1 text-slate-700">{loss.detailedRemarks || '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Sign-off / Approval Footer */}
        <div className="grid grid-cols-3 divide-x divide-slate-900 text-[10.5px]">
          <div className="p-2.5 flex flex-col justify-between min-h-[64px]">
            <div className="text-[10px] font-semibold uppercase text-slate-600">Prepared By (Drafter)</div>
            <div className="pt-4 flex items-end justify-between border-b border-dotted border-slate-400 pb-0.5">
              <span className="font-semibold text-slate-900">{header.drafter || '____________________'}</span>
              <span className="text-[9.5px] text-slate-500">Sign & Date</span>
            </div>
          </div>
          <div className="p-2.5 flex flex-col justify-between min-h-[64px]">
            <div className="text-[10px] font-semibold uppercase text-slate-600">Checked By (Supervisor)</div>
            <div className="pt-4 flex items-end justify-between border-b border-dotted border-slate-400 pb-0.5">
              <span className="font-semibold text-slate-900">{header.supervisor || '____________________'}</span>
              <span className="text-[9.5px] text-slate-500">Sign & Date</span>
            </div>
          </div>
          <div className="p-2.5 flex flex-col justify-between min-h-[64px]">
            <div className="text-[10px] font-semibold uppercase text-slate-600">Approved By (HOD)</div>
            <div className="pt-4 flex items-end justify-between border-b border-dotted border-slate-400 pb-0.5">
              <span className="font-semibold text-slate-900">{header.hod || '____________________'}</span>
              <span className="text-[9.5px] text-slate-500">Sign & Date</span>
            </div>
          </div>
        </div>
      </div>

      {/* Print Metadata Footer */}
      <div className="mt-2 flex items-center justify-between text-[9.5px] text-slate-500 tabular-nums">
        <span>NARID ATDC Tracker — Official Daily Production Report</span>
        <span>
          Created by {record.createdBy || 'superadmin'}
          {record.updatedAt ? ` | Last Updated: ${new Date(record.updatedAt).toLocaleString('en-IN')}` : ''}
        </span>
      </div>
    </div>
  );
};
