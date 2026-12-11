import * as XLSX from 'xlsx';
import {
  addWorkingDays,
  classifyLabelCellParity,
  cleanIdText,
  formatExcelDateUtcShifted,
  mapCategoryToPrinterGroup,
  parseDailyOutputBuffer,
  parsePrinterMaterialBuffer,
  parseTrackingBuffer,
  projectOrderForPriorityBasis,
  schedulePendingQueue,
} from '../src/utils/trackingParser';
import { formatBuyerDisplay } from '../src/utils/buyerFormat';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
}

function assertEq<T>(actual: T, expected: T, label: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    throw new Error(`MISMATCH [${label}]:\n  actual:   ${a}\n  expected: ${e}`);
  }
}

function wbToArrayBuffer(wb: XLSX.WorkBook): ArrayBuffer {
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
}

// =========================================================
// 1. 18+ Classification Vectors (Section 3 & Section 10)
// =========================================================
interface ClassVector {
  name: string;
  item: unknown;
  cell: unknown;
  expected: 'N' | 'D' | 'P' | 'B';
}

const CLASSIFICATION_VECTORS: ClassVector[] = [
  { name: '01_empty_item', item: '', cell: '12/03', expected: 'N' },
  { name: '02_none_item', item: null, cell: 'Not ready', expected: 'N' },
  { name: '03_item_no_need', item: 'NO NEED', cell: 'Not ready', expected: 'N' },
  { name: '04_item_blank_ht', item: 'BLANK HT', cell: '', expected: 'N' },
  { name: '05_item_no_special', item: 'No special label', cell: '', expected: 'N' },
  { name: '06_excel_date_cell', item: 'HSD2', cell: new Date(Date.UTC(2026, 11, 3, 0, 0, 0)), expected: 'D' },
  { name: '07_pakai_so_lama_lower', item: 'SHOEBOX', cell: 'pakai so lama', expected: 'N' },
  { name: '08_pakai_so_lama_mixed', item: 'SIZE', cell: 'Pakai SO Lama 12/01', expected: 'N' },
  { name: '09_date_and_not_ready_step4_before_6', item: 'HSD2', cell: '12/03/2026, Not ready', expected: 'P' },
  { name: '10_partial_not_ready_and_date', item: 'CARE', cell: 'CBSSFW-UK Not ready, COSS-UK 12/03', expected: 'P' },
  { name: '11_not_ready_plain', item: 'HSD2', cell: 'Not ready', expected: 'P' },
  { name: '12_not_yet_order', item: 'SPEC-01', cell: 'not yet order', expected: 'B' },
  { name: '13_wait_customer_release', item: 'SPEC-02', cell: 'wait customer release data', expected: 'B' },
  { name: '14_eta_supplier', item: 'SPEC-03', cell: 'ETA 12/15', expected: 'B' },
  { name: '15_unconfirmed', item: 'SPEC-04', cell: 'unconfirmed', expected: 'B' },
  { name: '16_multi_market_with_date', item: 'CARE', cell: 'CHANDEAN & CHLCFWI 12/03', expected: 'D' },
  { name: '17_plain_md_text', item: 'HSD2', cell: '12/03', expected: 'D' },
  { name: '18_empty_cell_with_item', item: 'HSD2', cell: '', expected: 'P' },
  { name: '19_null_cell_with_item', item: 'HSD2', cell: null, expected: 'P' },
  { name: '20_other_text_with_item', item: 'HSD2', cell: 'in progress review', expected: 'P' },
];

for (const vec of CLASSIFICATION_VECTORS) {
  const res = classifyLabelCellParity(vec.item, vec.cell);
  assertEq(res.code, vec.expected, `vector:${vec.name}`);
}

// Section 4: Column-origin printer mapping (HSD2 vs HSD2ERF collision guard)
assertEq(mapCategoryToPrinterGroup('Size label'), 'Snap 500', 'map:Size label');
assertEq(mapCategoryToPrinterGroup('Shoebox label'), 'ADTP', 'map:Shoebox label');
assertEq(mapCategoryToPrinterGroup('Hangtag Standard'), 'Snap 700', 'map:Hangtag Standard');
assertEq(mapCategoryToPrinterGroup('Hangtag RFID'), 'RFID', 'map:Hangtag RFID');
assertEq(mapCategoryToPrinterGroup('Special label'), 'ADTP', 'map:Special label');

// Section 6: UTC + 12h shift & 10-digit ID text preservation
assertEq(
  formatExcelDateUtcShifted(new Date('2026-11-04T18:00:00.000Z')).iso,
  '2026-11-05',
  'utc+12h shift avoids -1 day rollback'
);
assertEq(cleanIdText(4500123456), '4500123456', '10-digit numeric PO preserved');
assertEq(cleanIdText('1234567890.0'), '1234567890', 'trailing .0 stripped');

// =========================================================
// 2. Synthetic 3-File Parity Workbook (Normal + Reordered/Extra Cols)
// =========================================================
function buildSyntheticTrackingWorkbook(reorderAndExtraCols = false): ArrayBuffer {
  // Row 1: merged-style header (merged pairs keep text only in left cell, right cell is blank)
  const row1: unknown[] = [
    'PO No',
    'SO',
    'Line',
    'Model Name',
    'Customer Name',
    'GPS Cust No/Plan Code/Sold To S4 (Dedicated PO)',
    'SI',
    'Order Quantity',
    'LPD',
    'PO Delivery Date',
    'Cutting',
    'Assembly Date',
    'Size label',
    '',
    'Shoebox label',
    '',
    'Hangtag Standard',
    '',
    'Hangtag RFID\nSpecial RFID Label',
    '',
    'Special label inhouse print',
    '',
    'Confirm',
  ];
  const row2: unknown[] = [
    '', '', '', '', '', '', '', '', '', '', '', '',
    'Item', 'Print Date',
    'Item', 'Print Date',
    'Item', 'Print Date',
    'Item', 'Print Date',
    'Item', 'Print Date',
    'CS',
  ];
  if (reorderAndExtraCols) {
    row1.push('Extra Trailing Note');
    row2.push('Remark Extra');
  }

  // Row 3..6: 4 POs (1 cancelled via CANCEL&RE-ROUTE -> 3 active POs, 2 distinct POs!)
  const d1 = new Date(Date.UTC(2026, 10, 20)); // 2026-11-20 PODD
  const lpd1 = new Date(Date.UTC(2026, 10, 12)); // 2026-11-12 LPD
  const d2 = new Date(Date.UTC(2026, 10, 25)); // 2026-11-25 PODD
  const lpd2 = new Date(Date.UTC(2026, 10, 15)); // 2026-11-15 LPD

  const rowsData: unknown[][] = [
    // Row 1 active: PO 4500123456 (10 digit), qty 1000, CS = N
    // Size=P (Snap 500: +1000 P), Shoebox=D, Hangtag Std HSD2=P (Snap 700: +1000 P),
    // Hangtag RFID HSD2ERF=B (RFID: +1000 B), Special=P with CS=N -> A (ADTP: +1000 A)
    [
      4500123456, 1234567890, 'L1', 'SAMBA OG', 'ADIDAS AMERICA INC', '516333', '516333',
      1000, lpd1, d1, '11/24ok', d1,
      'SIZE-CORE', '12/03/2026, Not ready',
      'SB-STD', new Date(Date.UTC(2026, 10, 10)),
      'HSD2', '',
      'HSD2ERF', 'wait customer release data',
      'USHSDRFID', 'Not ready',
      'N',
      ...(reorderAndExtraCols ? ['ignored'] : []),
    ],
    // Row 2 active: same PO 4500123456, different SO 1234567891, qty 500, CS = Y
    // Size=N (pakai so lama), Shoebox=P (ADTP: +500 P), Hangtag Std=D, Hangtag RFID=P (RFID: +500 P), Special=B (not yet order -> ADTP: +500 B)
    [
      '4500123456', '1234567891', 'L2', 'GAZELLE', 'NIKE RETAIL', '', '',
      500, lpd2, d2, lpd2, d2,
      'SIZE-CORE', 'pakai so lama',
      'SB-02', null,
      'HSD2', 'CHANDEAN & CHLCFWI 12/03',
      'HSD2ERF', 'Not ready',
      'SPEC-X', 'not yet order',
      'Y',
      ...(reorderAndExtraCols ? ['ignored2'] : []),
    ],
    // Row 3 active: distinct PO 4500999999, SO 1234567892, qty 2000, CS = '' (blank -> allowed!)
    // Size=P (Snap 500: +2000 P), Shoebox=NO NEED -> N, Hangtag Std=NO NEED -> N, Hangtag RFID=NO NEED -> N, Special=P (ADTP: +2000 P, allowed because CS blank)
    [
      4500999999, 1234567892, 'L3', 'STAN SMITH', 'PUMA SE', '', '',
      2000, lpd2, d2, lpd2, d2,
      'SIZE-2', 'CBSSFW-UK Not ready, COSS-UK 12/03',
      'NO NEED', '',
      'NO NEED', '',
      'NO NEED', '',
      'SPEC-ALLOW', '',
      '',
      ...(reorderAndExtraCols ? ['ignored3'] : []),
    ],
    // Row 4: Cancelled via CANCEL&RE-ROUTE -> excluded
    [
      4500888888, 9999999999, 'L9', 'CANCELLED', 'TEST', '', '',
      9000, lpd1, d1, lpd1, d1,
      'SIZE-X', 'Not ready',
      'SB-X', 'Not ready',
      'HSD2', 'Not ready',
      'HSD2ERF', 'Not ready',
      'SPEC-X', 'Not ready',
      'N',
      ...(reorderAndExtraCols ? ['ignored4'] : []),
    ],
  ];

  const aoa = [row1, row2, ...rowsData];
  const lpdSheet = XLSX.utils.aoa_to_sheet(aoa);
  lpdSheet['!merges'] = [
    { s: { r: 0, c: 12 }, e: { r: 0, c: 13 } },
    { s: { r: 0, c: 14 }, e: { r: 0, c: 15 } },
    { s: { r: 0, c: 16 }, e: { r: 0, c: 17 } },
    { s: { r: 0, c: 18 }, e: { r: 0, c: 19 } },
    { s: { r: 0, c: 20 }, e: { r: 0, c: 21 } },
  ];

  const cancelSheet = XLSX.utils.aoa_to_sheet([
    ['Cancel Report'],
    ['SO'],
    ['9999999999'],
  ]);

  const wb = XLSX.utils.book_new();
  if (reorderAndExtraCols) {
    XLSX.utils.book_append_sheet(wb, cancelSheet, 'CANCEL&RE-ROUTE');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Dummy']]), 'Extra Sheet');
    XLSX.utils.book_append_sheet(wb, lpdSheet, 'LPD ALL');
  } else {
    XLSX.utils.book_append_sheet(wb, lpdSheet, 'LPD ALL');
    XLSX.utils.book_append_sheet(wb, cancelSheet, 'CANCEL&RE-ROUTE');
  }
  return wbToArrayBuffer(wb);
}

const trackingBufNormal = buildSyntheticTrackingWorkbook(false);
const trackingBufReordered = buildSyntheticTrackingWorkbook(true);

const parsedPodd = parseTrackingBuffer(trackingBufNormal, {
  priorityDateField: 'podd',
  referenceDateIso: '2026-11-10',
});
const parsedReordered = parseTrackingBuffer(trackingBufReordered, {
  priorityDateField: 'podd',
  referenceDateIso: '2026-11-10',
});
const parsedLpd = parseTrackingBuffer(trackingBufNormal, {
  priorityDateField: 'lpd',
  referenceDateIso: '2026-11-10',
});
const parsedCuttingInvalid = parseTrackingBuffer(trackingBufNormal, {
  priorityDateField: 'cutting',
  referenceDateIso: '2026-11-10',
});

// Verify Golden summary metrics
assertEq(parsedPodd.summary.lines, 3, 'lines');
assertEq(parsedPodd.summary.qtyTotal, 3500, 'qtyTotal');
assertEq(parsedPodd.summary.distinctPo, 2, 'distinctPo');
assertEq(parsedPodd.summary.cancelledExcluded, 1, 'cancelledExcluded');

// P / B / A by group:
// ADTP: P = 500 (row2 shoebox) + 2000 (row3 special w/ blank CS) = 2500; B = 500 (row2 special); A = 1000 (row1 special w/ CS=N)
// Snap 700: P = 1000 (row1 HSD2); B = 0; A = 0
// Snap 500: P = 1000 (row1 size) + 2000 (row3 size) = 3000; B = 0; A = 0
// RFID: P = 500 (row2 HSD2ERF); B = 1000 (row1 HSD2ERF); A = 0
assertEq(parsedPodd.summary.pendingByGroup, {
  P: { ADTP: 2500, 'Snap 700': 1000, 'Snap 500': 3000, RFID: 500 },
  B: { ADTP: 500, 'Snap 700': 0, 'Snap 500': 0, RFID: 1000 },
  A: { ADTP: 1000, 'Snap 700': 0, 'Snap 500': 0, RFID: 0 },
}, 'pendingByGroup');

// 10-digit PO & SO stored as pure text
assertEq(parsedPodd.orders[0].poNumber, '4500123456', '10-digit PO string');
assertEq(parsedPodd.orders[0].soNumber, '1234567890', '10-digit SO string');

// Buyer kept raw in parser; formatted only in UI helper
assertEq(parsedPodd.orders[0].buyer, 'ADIDAS AMERICA INC', 'parser keeps raw buyer');
assertEq(formatBuyerDisplay(parsedPodd.orders[0]), '516333 (SI 516333)', 'UI formats ADIDAS AMERICA to GPS/SI');

// Priority LPD switch vs Cutting fallback when '11/24ok' invalid text
assertEq(parsedPodd.orders[0].poddDate, '2026-11-20', 'PODD priority date');
assertEq(parsedLpd.orders[0].poddDate, '2026-11-12', 'LPD priority date switch');
assertEq(parsedCuttingInvalid.orders[0].poddDate, '2026-11-20', 'invalid 11/24ok falls back to PODD');

// Live UI basis switcher (PODD <-> LPD + missing LPD fallback)
const asLpd = projectOrderForPriorityBasis(parsedPodd.orders[0], 'lpd');
assertEq(asLpd.priorityDate, '2026-11-12', 'project PODD->LPD uses lpdDate');
assertEq(asLpd.daysDelta, 2, 'project PODD->LPD shifts daysDelta from +10 to +2');
assertEq(asLpd.urgency, 'kritis', 'project PODD->LPD updates urgency to kritis');
assertEq(asLpd.poddDate, '2026-11-20', 'project PODD->LPD preserves true poddDate');

const backToPodd = projectOrderForPriorityBasis(parsedLpd.orders[0], 'podd');
assertEq(backToPodd.priorityDate, '2026-11-20', 'project LPD->PODD restores rawPoddDate');
assertEq(backToPodd.daysDelta, 10, 'project LPD->PODD restores +10 daysDelta');
assertEq(backToPodd.urgency, 'aman', 'project LPD->PODD restores urgency aman');

const missingLpdOrder = { ...parsedPodd.orders[0], lpdDate: undefined };
const lpdFallback = projectOrderForPriorityBasis(missingLpdOrder, 'lpd');
assertEq(lpdFallback.priorityDate, '2026-11-20', 'missing LPD falls back to PODD');
assertEq(lpdFallback.daysDelta, 10, 'missing LPD keeps PODD daysDelta');

// Sheet reorder + extra trailing column parity
assertEq(parsedReordered.summary.lines, parsedPodd.summary.lines, 'reordered lines');
assertEq(parsedReordered.summary.qtyTotal, parsedPodd.summary.qtyTotal, 'reordered qtyTotal');
assertEq(parsedReordered.summary.pendingByGroup, parsedPodd.summary.pendingByGroup, 'reordered pendingByGroup');

// =========================================================
// 3. Daily Output Parity + Snap 500 / 2 + Idempotency (Section 7 & 8)
// =========================================================
function buildDailyOutputWorkbook(duplicateRows = false): ArrayBuffer {
  const rows: unknown[][] = [
    ['Date', 'Remark', 'ADTP 1 (Andi)', 'Snap 500-1 (Budi)', 'Snap 700 (Citra)', 'Snap 700 RFID (Dina)'],
    [new Date(Date.UTC(2026, 10, 11)), 'WH', 8, 8, 8, 8],
    [new Date(Date.UTC(2026, 10, 11)), 'Output', 1000, 10000, 2000, ''], // Snap 500: 10000 pcs -> 5000 prs; RFID empty -> ignored!
    [new Date(Date.UTC(2026, 10, 11)), 'Target', 40000, 55000, 30000, 30000], // Snap 500 target: 55000 pcs -> 27500 prs
    [new Date(Date.UTC(2026, 10, 11)), 'Gain/Loss', -39000, -45000, -28000, ''],
    [new Date(Date.UTC(2026, 10, 11)), 'Reason Loss', 'Setup', '', 'Ganti Ribbon', ''],
    [new Date(Date.UTC(2026, 10, 11)), 'Reason-Hour', '1h 30min', '', '45min', ''],
  ];
  if (duplicateRows) {
    // Re-uploading / duplicate date+PIC row must overwrite, NOT double
    rows.push([new Date(Date.UTC(2026, 10, 11)), 'Output', 1000, 10000, 2000, '']);
  }
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'Summary Output Status');
  return wbToArrayBuffer(wb);
}

const dailyRes1 = parseDailyOutputBuffer(buildDailyOutputWorkbook(false), []);
const dailyRes2 = parseDailyOutputBuffer(buildDailyOutputWorkbook(true), []);
assertEq(dailyRes1.dailyOutputs[0].byGroup, {
  ADTP: 1000,
  'Snap 700': 2000,
  'Snap 500': 5000,
  RFID: 0,
}, 'dailyOutput Snap 500 pcs/2 & empty ignored');
assertEq(dailyRes2.dailyOutputs[0].outputPrs, dailyRes1.dailyOutputs[0].outputPrs, 'dailyOutput duplicate upload idempotent');
assertEq(dailyRes1.dailyOutputs[0].downtimeMinutes, 135, 'downtime 90 + 45 = 135 min');

// =========================================================
// 4. Material Stock & Printer Inhouse Parity (Section 7 & 9)
// =========================================================
function buildPrinterMaterialWorkbook(): ArrayBuffer {
  const prRows = [
    ['Printer', 'PIC', 'Status', 'Capacity', 'Unit'],
    ['ADTP 1', 'Andi', 'Rent', 83000, 'prs'],
    ['Snap 500-1', 'Budi', 'Buy', 55000, 'pcs'],
    ['Snap 700', 'Citra', 'Buy', 67000, 'prs'],
    ['Snap 700 RFID', 'Dina', 'Rent', 69000, 'prs'],
  ];
  // Group Snap 500 has 2 materials with notPrinted 1000 and 3000 (1:3 ratio).
  // Post-report output = 2000 prs -> deduct 500 and 1500 proportionally!
  const msRows = [
    ['Material Stock', 'Material Name', 'For Printer', 'Kit', 'Qty (prs)/Kit', 'Actual Stock', 'Qty Not printed (Actual Orders prs)', 'Gap', 'Remark'],
    ['MAT-TAF-A', 'Taffeta A', 'Snap 500', 10, 500, 5000, 1000, 4000, 'Aman'],
    ['MAT-TAF-B', 'Taffeta B', 'Snap 500', 10, 500, 5000, 3000, 2000, 'Aman'],
    ['MAT-RFD-U9', 'RFID Inlay', 'Snap 700 RFID', 5, 1000, 5000, 8000, -3000, 'Kurang'],
    ['MAT-ADTP-1', 'Sticker Box', 'ADTP 1', 10, 1000, 10000, 2000, 8000, 'Aman'],
  ];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(msRows), 'Material Stock');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(prRows), 'Printer Inhouse');
  return wbToArrayBuffer(wb);
}

const pmRes = parsePrinterMaterialBuffer(buildPrinterMaterialWorkbook(), {
  'Snap 500': 2000,
});
assertEq(pmRes.groupCapacities['Snap 500']?.dailyCapacityPrs, 27500, 'Snap 500 capacity 55000 pcs -> 27500 prs');
assertEq(pmRes.materials.find((m) => m.code === 'MAT-TAF-A')?.stockQty, 4500, 'Material proportional subtraction 5000 - 500');
assertEq(pmRes.materials.find((m) => m.code === 'MAT-TAF-B')?.stockQty, 3500, 'Material proportional subtraction 5000 - 1500');
assertEq(pmRes.materials.find((m) => m.code === 'MAT-RFD-U9')?.printerGroup, 'RFID', 'Snap 700 RFID -> RFID');

// =========================================================
// 5. FIFO Scheduling & Working Days (Section 7)
// =========================================================
// 2026-11-13 is Friday -> +1 working day skips Sat/Sun -> 2026-11-16 (Monday)
assertEq(addWorkingDays('2026-11-13', 1), '2026-11-16', 'addWorkingDays skips weekend');
assertEq(
  addWorkingDays('2026-11-13', 1, new Set(['2026-11-16'])),
  '2026-11-17',
  'addWorkingDays skips holiday'
);

const scheduled = schedulePendingQueue(
  parsedPodd.orders,
  '2026-11-10', // tracking date (post output on 2026-11-11 deducts FIFO!)
  dailyRes1.dailyOutputs,
  { ADTP: 83000, 'Snap 700': 67000, 'Snap 500': 27500, RFID: 69000 },
  { bufferWorkingDays: 2, todayIso: '2026-11-10' }
);
// Snap 500 had 1000 (2026-11-20) and 2000 (2026-11-25) = 3000 prs.
// Post-tracking output on 2026-11-11 for Snap 500 = 5000 prs -> clears ALL 3000 prs!
const snap500Batches = scheduled.filter((b) => b.printerGroup === 'Snap 500');
assertEq(snap500Batches.every((b) => b.remainingQtyPrs === 0), true, 'FIFO post-tracking clears Snap 500 queue');

// =========================================================
// 6. Missing Column Error Naming Check (Section 10)
// =========================================================
let caughtMissingCol = '';
try {
  const badWb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    badWb,
    XLSX.utils.aoa_to_sheet([
      ['PO No', 'SO', 'PO Delivery Date'],
      ['', '', ''],
      ['4500111', '123456', '12/01/2026'],
    ]),
    'LPD ALL'
  );
  parseTrackingBuffer(wbToArrayBuffer(badWb));
} catch (err) {
  caughtMissingCol = err instanceof Error ? err.message : String(err);
}
assert(
  caughtMissingCol.includes('Order Quantity'),
  `Missing column error must name "Order Quantity", got: ${caughtMissingCol}`
);

console.log(
  `ALL TYPESCRIPT PARSER PARITY TESTS PASSED (${CLASSIFICATION_VECTORS.length} classification vectors + workbook/FIFO/error checks)`
);
