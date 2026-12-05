import React from 'react';
import { AlertTriangle, Plus, Trash2 } from 'lucide-react';
import type { Department } from '../types';
import type {
  DprProductionLossEntry,
  DprProductionLossTotals,
  DprProductionLossValidationIssue,
} from '../types/dpr';
import { DPR_PRODUCTION_LOSS_REASON_PRESETS } from '../utils/dprCalculations';

interface DprProductionLossSectionProps {
  reportDate: string;
  departments: Department[];
  lossRows: DprProductionLossEntry[];
  computedRows: DprProductionLossEntry[];
  totals: DprProductionLossTotals;
  issues: DprProductionLossValidationIssue[];
  overlappingRowIds: string[];
  allowOverlappingLosses: boolean;
  onToggleAllowOverlap: (allow: boolean) => void;
  onAddLossRow: () => void;
  onRemoveLossRow: (rowId: string) => void;
  onUpdateLossField: (
    rowId: string,
    field:
      | 'startTime'
      | 'endTime'
      | 'department'
      | 'concernPerson'
      | 'concernPersonHod'
      | 'lossReason'
      | 'detailedRemarks',
    value: string
  ) => void;
}

export const DprProductionLossSection: React.FC<DprProductionLossSectionProps> = ({
  reportDate,
  departments,
  lossRows,
  computedRows,
  totals,
  issues,
  overlappingRowIds,
  allowOverlappingLosses,
  onToggleAllowOverlap,
  onAddLossRow,
  onRemoveLossRow,
  onUpdateLossField,
}) => {
  const activeDepartments = departments.filter((d) => d.status === 'Active');
  const departmentOptions = Array.from(
    new Set([
      ...(activeDepartments.length > 0 ? activeDepartments : departments).map((d) => d.name),
      ...lossRows.map((r) => r.department).filter(Boolean),
    ])
  ).sort((a, b) => a.localeCompare(b));

  const issueByRowId = new Map<string, DprProductionLossValidationIssue[]>();
  for (const issue of issues) {
    const existing = issueByRowId.get(issue.rowId) || [];
    existing.push(issue);
    issueByRowId.set(issue.rowId, existing);
  }

  const overlapSet = new Set(overlappingRowIds);
  const hasOverlapDifference =
    totals.totalLossMinutes > 0 && totals.mergedUniqueLossMinutes < totals.totalLossMinutes;

  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      {/* Header Bar */}
      <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
            6. Production Loss Details
          </h3>
          <p className="text-[11px] text-slate-500">
            Record shift stoppages and downtime. Total Loss Time auto-calculates (midnight crossover supported) and feeds directly into Point 7 UPH analysis.
          </p>
        </div>
        <button
          type="button"
          onClick={onAddLossRow}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          Add Loss Row
        </button>
      </div>

      {/* Summary Strip + Overlap Policy */}
      <div className="px-4 py-3 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-4">
        <div className="grid grid-cols-3 gap-3 flex-1 min-w-[300px] max-w-2xl">
          <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
            <div className="text-[11px] font-medium text-slate-500">Total Loss Events</div>
            <div className="text-lg font-bold text-slate-900 tabular-nums mt-0.5">
              {totals.totalLossEvents}
            </div>
          </div>
          <div className="bg-amber-50/70 border border-amber-200 rounded-lg px-3 py-2">
            <div className="text-[11px] font-medium text-amber-800">Total Production Loss Time</div>
            <div className="text-lg font-bold text-amber-900 tabular-nums mt-0.5">
              {totals.totalLossTimeFormatted}
              <span className="text-[11px] font-normal text-amber-700 ml-1">HH:MM</span>
            </div>
          </div>
          <div className="bg-red-50/70 border border-red-200 rounded-lg px-3 py-2">
            <div className="text-[11px] font-medium text-red-800">Total Loss Minutes</div>
            <div className="text-lg font-bold text-red-900 tabular-nums mt-0.5">
              {totals.totalLossMinutes}
              <span className="text-[11px] font-normal text-red-700 ml-1">min</span>
            </div>
            {hasOverlapDifference && (
              <div className="text-[10px] text-red-700 tabular-nums">
                Unique line downtime: {totals.mergedUniqueLossMinutes} min ({totals.mergedUniqueLossTimeFormatted})
              </div>
            )}
          </div>
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={allowOverlappingLosses}
            onChange={(e) => onToggleAllowOverlap(e.target.checked)}
            className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
          />
          <span>Allow overlapping loss entries</span>
        </label>
      </div>

      {/* Validation Banner */}
      {issues.length > 0 && (
        <div className="mx-4 mt-3 px-3.5 py-2.5 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800 space-y-1">
          <div className="font-semibold flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>Production Loss Validation ({issues.length} issue{issues.length > 1 ? 's' : ''})</span>
          </div>
          <ul className="list-disc pl-5 space-y-0.5">
            {issues.map((issue, idx) => (
              <li key={`${issue.rowId}_${issue.code}_${idx}`}>{issue.message}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Loss Reason Datalist */}
      <datalist id="dpr-loss-reason-presets">
        {DPR_PRODUCTION_LOSS_REASON_PRESETS.map((reason) => (
          <option key={reason} value={reason} />
        ))}
      </datalist>

      {/* Loss Entries Table */}
      <div className="overflow-x-auto mt-2">
        {lossRows.length === 0 ? (
          <div className="px-4 py-7 text-center text-xs text-slate-500">
            No production losses or stoppages recorded for this shift. Click{' '}
            <button
              type="button"
              onClick={onAddLossRow}
              className="font-semibold text-blue-600 hover:underline"
            >
              + Add Loss Row
            </button>{' '}
            to log downtime.
          </div>
        ) : (
          <table className="w-full border-collapse text-xs tabular-nums">
            <thead>
              <tr className="bg-slate-100 border-y border-slate-200 text-slate-700">
                <th className="px-2 py-2 border-r border-slate-200 text-center w-10">Sr.</th>
                <th className="px-2.5 py-2 border-r border-slate-200 text-left min-w-[104px]">
                  Loss Date <span className="font-normal text-slate-400">(Auto)</span>
                </th>
                <th className="px-2 py-2 border-r border-slate-200 text-left min-w-[116px]">
                  Loss Start Time
                </th>
                <th className="px-2 py-2 border-r border-slate-200 text-left min-w-[116px]">
                  Loss End Time
                </th>
                <th className="px-2.5 py-2 border-r border-slate-200 text-right min-w-[96px]">
                  Total Loss <span className="font-normal text-slate-400">(HH:MM)</span>
                </th>
                <th className="px-2 py-2 border-r border-slate-200 text-left min-w-[145px]">
                  Concern Department
                </th>
                <th className="px-2 py-2 border-r border-slate-200 text-left min-w-[130px]">
                  Concern Person
                </th>
                <th className="px-2 py-2 border-r border-slate-200 text-left min-w-[130px]">
                  Concern Person HOD
                </th>
                <th className="px-2 py-2 border-r border-slate-200 text-left min-w-[170px]">
                  Production Loss Reason
                </th>
                <th className="px-2 py-2 border-r border-slate-200 text-left min-w-[175px]">
                  Detailed Remarks
                </th>
                <th className="px-2 py-2 text-center w-10"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {lossRows.map((row, idx) => {
                const computed = computedRows[idx];
                const rowIssues = issueByRowId.get(row.id) || [];
                const hasError = rowIssues.length > 0;
                const isOverlapping = overlapSet.has(row.id);

                return (
                  <tr
                    key={row.id}
                    className={
                      hasError
                        ? 'bg-red-50/40'
                        : isOverlapping
                          ? 'bg-amber-50/30'
                          : 'hover:bg-slate-50/70'
                    }
                  >
                    <td className="px-2 py-1.5 border-r border-slate-200 text-center font-medium text-slate-500">
                      {idx + 1}
                    </td>
                    <td className="px-2.5 py-1.5 border-r border-slate-200 bg-slate-50/60 text-slate-700 whitespace-nowrap">
                      {reportDate || '—'}
                    </td>
                    <td className="px-1.5 py-1.5 border-r border-slate-200">
                      <input
                        type="time"
                        value={row.startTime}
                        onChange={(e) => onUpdateLossField(row.id, 'startTime', e.target.value)}
                        aria-label={`Loss ${idx + 1} start time`}
                        className={`w-full px-1.5 py-1 text-xs border rounded focus:outline-none focus:border-blue-600 ${
                          hasError ? 'border-red-400 bg-white' : 'border-slate-200'
                        }`}
                      />
                    </td>
                    <td className="px-1.5 py-1.5 border-r border-slate-200">
                      <input
                        type="time"
                        value={row.endTime}
                        onChange={(e) => onUpdateLossField(row.id, 'endTime', e.target.value)}
                        aria-label={`Loss ${idx + 1} end time`}
                        className={`w-full px-1.5 py-1 text-xs border rounded focus:outline-none focus:border-blue-600 ${
                          hasError ? 'border-red-400 bg-white' : 'border-slate-200'
                        }`}
                      />
                    </td>
                    <td className="px-2.5 py-1.5 border-r border-slate-200 text-right bg-slate-50/70">
                      <div className="font-bold text-slate-900">
                        {computed && computed.lossMinutes > 0
                          ? computed.lossDurationFormatted
                          : '00:00'}
                      </div>
                      {computed && computed.lossMinutes > 0 && (
                        <div className="text-[10px] text-slate-500">
                          {computed.lossMinutes} min{computed.crossesMidnight ? ' · +1d' : ''}
                        </div>
                      )}
                    </td>
                    <td className="px-1.5 py-1.5 border-r border-slate-200">
                      {departmentOptions.length > 0 ? (
                        <select
                          value={row.department}
                          onChange={(e) => onUpdateLossField(row.id, 'department', e.target.value)}
                          aria-label={`Loss ${idx + 1} concern department`}
                          className="w-full px-2 py-1 text-xs border border-slate-200 rounded bg-white focus:outline-none focus:border-blue-600"
                        >
                          <option value="">Select Department</option>
                          {departmentOptions.map((deptName) => (
                            <option key={deptName} value={deptName}>
                              {deptName}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          value={row.department}
                          onChange={(e) => onUpdateLossField(row.id, 'department', e.target.value)}
                          placeholder="Department"
                          className="w-full px-2 py-1 text-xs border border-slate-200 rounded focus:outline-none focus:border-blue-600"
                        />
                      )}
                    </td>
                    <td className="px-1.5 py-1.5 border-r border-slate-200">
                      <input
                        type="text"
                        value={row.concernPerson}
                        onChange={(e) => onUpdateLossField(row.id, 'concernPerson', e.target.value)}
                        placeholder="Responsible person"
                        className="w-full px-2 py-1 text-xs border border-slate-200 rounded focus:outline-none focus:border-blue-600"
                      />
                    </td>
                    <td className="px-1.5 py-1.5 border-r border-slate-200">
                      <input
                        type="text"
                        value={row.concernPersonHod}
                        onChange={(e) =>
                          onUpdateLossField(row.id, 'concernPersonHod', e.target.value)
                        }
                        placeholder="Department HOD"
                        className="w-full px-2 py-1 text-xs border border-slate-200 rounded focus:outline-none focus:border-blue-600"
                      />
                    </td>
                    <td className="px-1.5 py-1.5 border-r border-slate-200">
                      <input
                        type="text"
                        list="dpr-loss-reason-presets"
                        value={row.lossReason}
                        onChange={(e) => onUpdateLossField(row.id, 'lossReason', e.target.value)}
                        placeholder="Select or type reason"
                        className="w-full px-2 py-1 text-xs border border-slate-200 rounded focus:outline-none focus:border-blue-600"
                      />
                    </td>
                    <td className="px-1.5 py-1.5 border-r border-slate-200">
                      <input
                        type="text"
                        value={row.detailedRemarks}
                        onChange={(e) =>
                          onUpdateLossField(row.id, 'detailedRemarks', e.target.value)
                        }
                        placeholder="Optional description"
                        className="w-full px-2 py-1 text-xs border border-slate-200 rounded focus:outline-none focus:border-blue-600"
                      />
                    </td>
                    <td className="px-1.5 py-1.5 text-center">
                      <button
                        type="button"
                        onClick={() => onRemoveLossRow(row.id)}
                        title="Remove loss row"
                        className="p-1 text-slate-400 hover:text-red-600 rounded transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            {lossRows.length > 0 && (
              <tfoot>
                <tr className="bg-slate-100 border-t-2 border-slate-300 font-bold text-slate-900">
                  <td colSpan={4} className="px-3 py-2 border-r border-slate-300 uppercase text-[11px]">
                    Total Production Loss ({totals.totalLossEvents} Valid Event
                    {totals.totalLossEvents === 1 ? '' : 's'})
                  </td>
                  <td className="px-2.5 py-2 border-r border-slate-300 text-right text-amber-900">
                    {totals.totalLossTimeFormatted} ({totals.totalLossMinutes}m)
                  </td>
                  <td colSpan={6} className="px-2.5 py-2 text-[11px] font-normal text-slate-600">
                    Scheduled breaks are excluded from downtime in Point 7 and are never double-counted.
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        )}
      </div>
    </section>
  );
};
