import React from 'react';
import { formatIndonesianNumber } from '../data/initialData';
import { LabelBreakdownItem, LabelCategoryKey, PicOperator, TrackingOrder } from '../types';

interface OrderLabelInlineSummaryProps {
  order: TrackingOrder;
  highlightCategory?: 'Semua' | LabelCategoryKey;
}

const SHORT_CATEGORY_LABEL: Record<LabelCategoryKey, string> = {
  'Size label': 'Size',
  'Shoebox label': 'Box',
  'Hangtag Standard': 'HT Std',
  'Hangtag RFID': 'RFID',
  'Shipping mark': 'Ship Mark',
  'Special label': 'Special',
};

export function OrderLabelInlineSummary({
  order,
  highlightCategory = 'Semua',
}: OrderLabelInlineSummaryProps) {
  const breakdown = order.labelBreakdown ?? [];
  if (breakdown.length === 0) return null;

  const notReady = breakdown.filter((b) => b.status === 'Not ready');
  const activeNeeded = breakdown.filter((b) => b.status !== 'NO NEED');
  const printedCount = activeNeeded.filter(
    (b) => b.status === 'Printed' || b.status === 'Supplier'
  ).length;

  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-1 text-[11.5px] font-body">
      {notReady.length === 0 ? (
        <span className="text-status-safe font-medium tabular-nums">
          Semua label siap ({printedCount}/{activeNeeded.length})
        </span>
      ) : (
        <>
          <span className="text-light-on-surface-variant">Belum print:</span>
          {notReady.map((item, idx) => {
            const isHighlighted =
              highlightCategory !== 'Semua' && item.category === highlightCategory;
            const displayItem =
              item.itemCode && item.itemCode !== 'NO NEED' ? item.itemCode : item.category;
            return (
              <React.Fragment key={item.category}>
                {idx > 0 && (
                  <span aria-hidden="true" className="text-light-outline">
                    ·
                  </span>
                )}
                <span
                  className={`tabular-nums ${
                    isHighlighted
                      ? 'text-status-critical font-semibold underline decoration-status-critical/60 underline-offset-2'
                      : 'text-status-warning font-medium'
                  }`}
                  title={`${item.category}: ${displayItem} belum dicetak (${formatIndonesianNumber(item.qtyPrs)} pcs)`}
                >
                  {SHORT_CATEGORY_LABEL[item.category]}: {displayItem}
                </span>
              </React.Fragment>
            );
          })}
          {printedCount > 0 && (
            <span className="text-light-on-surface-variant tabular-nums">
              ({printedCount}/{activeNeeded.length} siap)
            </span>
          )}
        </>
      )}
    </div>
  );
}

interface OrderLabelBreakdownPanelProps {
  order: TrackingOrder;
  onMarkPrinted: (orderId: string, category: LabelCategoryKey) => void;
  highlightCategory?: 'Semua' | LabelCategoryKey;
  pics?: PicOperator[];
  onAssignComponentPic?: (orderId: string, category: LabelCategoryKey, picId: string) => void;
}

function renderStatusText(item: LabelBreakdownItem) {
  const rawLabelMap: Record<string, string> = {
    not_ordered: 'Belum Dipesan',
    wait_cs_data: 'Menunggu Data CS',
    check_mm: 'Periksa MM',
    mixed: 'Dicetak Sebagian',
    unknown: 'Perlu Pemeriksaan',
  };
  switch (item.status) {
    case 'Not ready': {
      const detail = item.rawStatus && rawLabelMap[item.rawStatus] ? rawLabelMap[item.rawStatus] : 'Not ready';
      return (
        <span className="font-medium text-status-critical">
          {detail}
          {item.printDate ? ` · ${item.printDate}` : ''}
        </span>
      );
    }
    case 'Printed':
      return (
        <span className="font-medium text-status-safe tabular-nums">
          Printed{item.printDate ? ` · ${item.printDate}` : ''}
        </span>
      );
    case 'Supplier':
      return (
        <span className="font-medium text-status-normal tabular-nums">
          Supplier{item.printDate ? ` · ${item.printDate}` : ''}
        </span>
      );
    case 'NO NEED':
    default:
      return <span className="text-light-on-surface-variant">Tidak perlu</span>;
  }
}

export function OrderLabelBreakdownPanel({
  order,
  onMarkPrinted,
  highlightCategory = 'Semua',
  pics = [],
  onAssignComponentPic,
}: OrderLabelBreakdownPanelProps) {
  const breakdown = order.labelBreakdown ?? [];
  const notReadyItems = breakdown.filter((b) => b.status === 'Not ready');
  const totalNotReadyLabelQty = notReadyItems.reduce((sum, b) => sum + b.qtyPrs, 0);

  return (
    <div className="pt-2 pb-1 px-2 flex flex-col gap-2.5 border-t border-light-outline-variant/60">
      {/* Unboxed Metadata Line */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-light-on-surface-variant">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          {order.line && (
            <span>
              Line <strong className="text-light-on-surface tabular-nums">{order.line}</strong>
            </span>
          )}
          {order.gpsCustNo && (
            <>
              {order.line && <span aria-hidden="true">·</span>}
              <span>
                GPS Cust <strong className="text-light-on-surface tabular-nums">{order.gpsCustNo}</strong>
              </span>
            </>
          )}
          {order.siCode && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                SI <strong className="text-light-on-surface tabular-nums">{order.siCode}</strong>
              </span>
            </>
          )}
          {order.modelName && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                Model <strong className="text-light-on-surface">{order.modelName}</strong>
              </span>
            </>
          )}
          {order.articleNo && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                Article <strong className="text-light-on-surface tabular-nums">{order.articleNo}</strong>
              </span>
            </>
          )}
          {order.rfidType && (
            <>
              <span aria-hidden="true">·</span>
              <span>{order.rfidType}</span>
            </>
          )}
          {order.lpdDate && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                LPD <strong className="text-light-on-surface tabular-nums">{order.lpdDate}</strong>
              </span>
            </>
          )}
          {order.cuttingDate && (
            <>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                Cut/Assy {order.cuttingDate}/{order.assemblyDate ?? '-'}
              </span>
            </>
          )}
        </div>
        <div className="font-mono-num text-[11px] tabular-nums">
          Belum print:{' '}
          <strong className={notReadyItems.length > 0 ? 'text-status-critical' : 'text-status-safe'}>
            {notReadyItems.length} item ({formatIndonesianNumber(totalNotReadyLabelQty)} pcs)
          </strong>
        </div>
      </div>

      {/* Flat Component Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-light-outline-variant text-light-on-surface-variant font-label text-[11px] font-semibold">
              <th className="py-1.5 pr-3">Kategori</th>
              <th className="py-1.5 px-3">Item Code</th>
              <th className="py-1.5 px-3">Grup Printer</th>
              <th className="py-1.5 px-3">PIC Penanggung Jawab</th>
              <th className="py-1.5 px-3 text-right">Qty (pcs)</th>
              <th className="py-1.5 px-3">Status &amp; Tanggal Cetak</th>
              <th className="py-1.5 pl-3 text-right">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-light-outline-variant/50 font-body text-[12px]">
            {breakdown.map((item) => {
              const isHighlighted =
                highlightCategory !== 'Semua' && item.category === highlightCategory;
              const eligiblePics = pics.filter((p) => p.primaryGroup === item.printerGroup);
              const validAssignedId =
                item.assignedPicId && eligiblePics.some((p) => p.id === item.assignedPicId)
                  ? item.assignedPicId
                  : eligiblePics.length === 1
                  ? eligiblePics[0].id
                  : '';
              const assignedPic = eligiblePics.find((p) => p.id === validAssignedId);

              return (
                <tr
                  key={item.category}
                  className={isHighlighted ? 'bg-status-warning-container/25' : undefined}
                >
                  <td className="py-2 pr-3 font-medium text-light-on-surface whitespace-nowrap">
                    {item.category}
                  </td>
                  <td className="py-2 px-3 font-mono-num font-medium text-light-on-surface tabular-nums">
                    {item.itemCode}
                  </td>
                  <td className="py-2 px-3 text-light-on-surface-variant whitespace-nowrap">
                    {item.status === 'NO NEED' ? '—' : item.printerGroup}
                  </td>
                  <td className="py-2 px-3 whitespace-nowrap">
                    {item.status === 'NO NEED' ? (
                      <span className="text-light-outline">—</span>
                    ) : eligiblePics.length === 0 ? (
                      <span className="text-light-on-surface-variant">Grup {item.printerGroup}</span>
                    ) : onAssignComponentPic && item.status === 'Not ready' && eligiblePics.length > 1 ? (
                      <select
                        aria-label={`Pilih PIC ${item.printerGroup} untuk ${item.category}`}
                        value={validAssignedId}
                        onChange={(e) => onAssignComponentPic(order.id, item.category, e.target.value)}
                        className="rounded border border-light-outline-variant bg-light-surface-container-lowest px-2 py-1 text-[11.5px] text-light-on-surface focus:outline-none focus:border-brand-teal"
                      >
                        <option value="" disabled>
                          Pilih PIC ({item.printerGroup})...
                        </option>
                        {eligiblePics.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.shift.split(' ')[0]} {p.shift.split(' ')[1]})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span
                        className={
                          assignedPic
                            ? 'text-light-on-surface font-medium'
                            : 'text-light-on-surface-variant'
                        }
                        title={`Hanya dapat dicetak oleh PIC grup ${item.printerGroup}`}
                      >
                        {assignedPic
                          ? assignedPic.name
                          : eligiblePics.map((p) => p.name).join(' / ')}
                      </span>
                    )}
                  </td>
                  <td className="py-2 px-3 text-right font-mono-num tabular-nums">
                    {item.qtyPrs > 0 ? formatIndonesianNumber(item.qtyPrs) : '—'}
                  </td>
                  <td className="py-2 px-3 whitespace-nowrap">{renderStatusText(item)}</td>
                  <td className="py-2 pl-3 text-right whitespace-nowrap">
                    {item.status === 'Not ready' ? (
                      <button
                        type="button"
                        disabled={order.csReady === 'N'}
                        onClick={() => onMarkPrinted(order.id, item.category)}
                        title={
                          order.csReady === 'N'
                            ? 'Artwork CS belum siap (CS = N)'
                            : `Tandai ${item.category} sudah dicetak (${item.printerGroup})`
                        }
                        className="px-2.5 py-1 rounded bg-brand-teal text-on-brand-teal font-label text-[11px] font-semibold hover:opacity-90 disabled:opacity-40 transition-opacity"
                      >
                        Selesai Print
                      </button>
                    ) : (
                      <span className="text-light-outline">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
