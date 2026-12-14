import * as XLSX from 'xlsx';
import {
  addWorkingDays,
  classifyLabelCellParity,
  cleanIdText,
  detectTableTextKind,
  formatExcelDateUtcShifted,
  formatPoNumber10Digits,
  mapCategoryToPrinterGroup,
  parseDailyOutputBuffer,
  parseDailyOutputText,
  parsePrinterMaterialBuffer,
  parseTrackingBuffer,
  projectOrderForPriorityBasis,
  schedulePendingQueue,
} from '../src/utils/trackingParser';
import {
  countWorkingDaysDiff,
  DEFAULT_INDONESIAN_HOLIDAYS,
  estimateClearanceCalendarDate,
} from '../src/utils/workCalendar';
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

// =========================================================
// 7. Excel Serial Date, Multi-Sheet Fallback & Production TSV Structure
// =========================================================
assertEq(classifyLabelCellParity('ATLL', 46328).code, 'D', 'excel serial number treated as Printed (D)');
assertEq(classifyLabelCellParity('ATLL', 46328).dateDisplay, '11/2/2026', 'excel serial 46328 -> 11/2/2026');

const userTsv = [
  'PO No\tSO\tCustomer PO item\tLine\tMarket Order No\tCRD\tModel Name\tGender\tArticle No\tArticle SAP\tOrder size Range\tSeason\tLead Time\tCategory\tVAS ShipTo\tCustomer No\tCustomer Name\tShip-to name\tOrder Quantity\tLPD\tPO Delivery Date\tPSDD\tPlan Date\tReceive Date\tPacking Type\tSegment\tOrder Type\tStyle Code\tCutting\tAssembly Date\tSize label\t\tShoebox label\t\tHangtag Standard\t\t"Hangtag RFID\nSpecial label inhouse print"\t\tShipping mark\t"Packing Plan\nInfor"\tSpecial label inhouse print\t\tSpecial label order to supplier\t\t\tVAS Maintain  Date\tPacking Plan SAP\tOrder Label By ILA \tLabel Status\tL&P Manual\t\t\tRemark 1\tRemark 2\tLevel Audit\tVAS SHAS Order\tVAS SHAS Ready\tSHAS cut-off Date\tActual SHAS cut-off in ILA\tBTP Ticket\tBTP create date\tConfirm L&P\t\t\tWHITE BASE/A0QM CORE BLACK S6 WORD COLOR MIGRATION HT 40033698\tWHITE BASE/A0QM CORE BLACK S6 WORD LEATHER CARE HT 40035634\tadidas ANTI WASHING HANGTAG 40068089\tUpdate S4P\tRun VAS Date\tRemark RFID\tProduct Hierarchy\tOld Customer\tOld SI\tOld Ship to SAP\tOrder in ILA Size label\tOrder in ILA Special label',
  '\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\t\tLabel item\tPrint date\tLabel item\t"Print date / \nReceive date"\tHangtag Standard\tPrint date\tLabel item\tPrint date\t\t\tLabel item\tPrint date\tSpecial label order to supplier\tReceived date\tLabel Order by MM\t\t\t\t\tGPS Cust No/Plan Code/Sold To S4 (Dedicated PO)\tSI\tCS\t\t\t\t\t\t\t\t\t\tDate\tMarketing\tQC/Prod\tML170002624\tML170002625\tML170002713\t\t\t\t\t\t\t\t\t',
  '0902866632\t10114210\t1\tC7-1\t307702085\t12/7/2026\tECLYPTIX 2000 EL C\tC\tKI3933\tFG0100000021230\tUK_10K~13-K,1~2-\tFW26\t60\tSPORTSWEAR\t104300\t516333\tGermany\tEUROPEAN CR CDC\t315\t11/30/2026\t12/7/2026\t12/7/2026\t11/30/2026\t4/24/2026\t10 SOLID 單裝\tFLT\tStandard Order\tOQM32\t11/13\t11/25\tATLL\t11/2/2026\tABSBOXCP\t9/7/2026\tNO NEED\t\tHSD2ERF\t11/20/2026\tNO NEED\t10/13/2026\t\t\t\t\tWiE Insert HT, Sticker (PPWR)\t10/19/2026\t10/12/2026\t8/28/2026\tOK\t516333\t516333\t\t\t\t\tNo\t1/0\t10/31\t\t\t\t\t\t\t\t\t\t\t\tRFID\tA0060B0400C0002550\t\t\t\t10/22/2026\t5/8/2026',
  '0902868461\t10114240\t1\tC6-2\t307668712\t12/7/2026\tSAMBAE W\tW\tJI1350\tFG0100000011092\tUK_3~9-\tFW24\t90\tORIGINALS\t104303\t516342\tGermany\tADIDAS INTL TRADING AG, GERMANY\t241\t12/15/2026\t1/8/2027\t12/7/2026\t11/30/2026\t4/24/2026\t10 SOLID 單裝\tFLT\tStandard Order\tNJH34\t12/09\t12/17\tATLL\t10/28/2026\tABSBOX\tNot ready\tNO NEED\t\tHSD2ERF\t12/7/2026\tNO NEED\t10/13/2026\t\t\t\t\tWiE Insert HT, Sticker (PPWR)\t10/21/2026\t10/12/2026\t\tNot ready\t516342\t516342\t\t\t\t\tNo\t1/0\t10/31\t\t\t\t\t\t\t\t\t\tV\t\tRFID\tA0060B0260C0000290\t\t\t\t10/23/2026\t5/8/2026',
  '0902868492\t10114242\t1\tC6-1\t307668713\t12/31/2026\tSAMBAE W\tW\tJI1350\tFG0100000011092\tUK_3~9-\tFW24\t90\tORIGINALS\t104303\t516342\tGermany\tADIDAS INTL TRADING AG, GERMANY\t131\t12/15/2026\t1/8/2027\t12/31/2026\t12/15/2026\t4/24/2026\t10 SOLID 單裝\tFLT\tStandard Order\tNJH34\t12/10\t12/17\tATLL\t12/7/2026\tABSBOX\tNot ready\tNO NEED\t\tHSD2ERF\t12/8/2026\tNO NEED\t11/11/2026\t\t\t\t\tWiE Insert HT, Sticker (PPWR)\t11/19/2026\t11/4/2026\t\tNot ready\t516342\t516342\t\t\t\t\tNo\t1/0\t11/15\t\t\t\t\t\t\t\t\t\tV\t\tRFID\tA0060B0260C0000290\t\t\t\t11/13/2026\t5/8/2026',
].join('\n');

const userTsvRes = parseTrackingBuffer(new TextEncoder().encode(userTsv), {
  referenceDateIso: '2026-12-01',
});
assertEq(userTsvRes.summary.lines, 3, 'userTsv lines');
assertEq(userTsvRes.summary.qtyTotal, 687, 'userTsv qtyTotal');
assertEq(userTsvRes.orders[0].poNumber, '0902866632', 'userTsv preserves leading zero PO');
assertEq(userTsvRes.orders[0].cuttingDate, '2026-11-13', 'userTsv short cutting date uses PODD year');
assertEq(userTsvRes.orders[1].cuttingDate, '2026-12-09', 'userTsv Dec cutting w/ Jan 2027 PODD wraps to 2026');
assertEq(userTsvRes.orders[0].status, 'Selesai', 'userTsv row 0 all printed -> Selesai');
assertEq(userTsvRes.summary.pendingByGroup.P.ADTP, 372, 'userTsv Shoebox Not ready qty (241+131=372)');
assertEq(userTsvRes.orders[0].gpsCustNo, '516333', 'userTsv GPS Cust No parsed');

// Multi-sheet XLSX where sheet is named "Tracking Data" instead of "LPD ALL"
const nonStandardWb = XLSX.utils.book_new();
const rawAoaWb = XLSX.read(userTsv, { type: 'string', raw: true });
const rawAoa = XLSX.utils.sheet_to_json<unknown[]>(rawAoaWb.Sheets[rawAoaWb.SheetNames[0]], { header: 1, defval: '', raw: true });
XLSX.utils.book_append_sheet(nonStandardWb, XLSX.utils.aoa_to_sheet([['Summary'], ['Notes']]), 'Overview');
XLSX.utils.book_append_sheet(nonStandardWb, XLSX.utils.aoa_to_sheet(rawAoa), 'Tracking Data');
const nonStandardRes = parseTrackingBuffer(wbToArrayBuffer(nonStandardWb), {
  referenceDateIso: '2026-12-01',
});
assertEq(nonStandardRes.summary.sheetName, 'Tracking Data', 'auto-detects Tracking Data sheet in multi-sheet workbook');
assertEq(nonStandardRes.summary.lines, 3, 'non-standard sheet lines match');

// =========================================================
// 8. Matrix Daily Output Format (Name | Label item | Qty | 12/1..)
// =========================================================
const dailyMatrixTsv = [
  'Name\tLabel item\tQty\t12/1\t12/2\t12/3\t12/4\t12/5\t12/7\t12/8\t12/9\t12/10',
  'Lyla\tPAXAR\tILA Send Qty (Pcs)\t288,790 \t77,653 \t16,883 \t438,854 \t0 \t238,895 \t709,381 \t164,248 \t',
  'Ivan\tATLL,ATLLAR,ATLLARGLOC,ATLLBR,ATLLMEX,ATLLNSAM,ATLSAD,ATLSCHILE, ATLSMEX\tPO Qty (prs)\t27,587 \t27,688 \t16,552 \t0 \t0 \t29,802 \t28,262 \t26,235 \t',
  '\t\tActual Qty (pcs)\t55,174 \t55,376 \t33,104 \t0 \t0 \t59,604 \t56,524 \t52,470 \t',
  '\t\tPrinted Qty (pcs)\t55,174 \t55,376 \t33,104 \t0 \t0 \t57,106 \t56,524 \t52,470 \t',
  '\tATLS,ATLSAR,ATLSARGLOC,ATLSBR,ATLSNSAM\tPrinted Qty (pcs)\t0 \t0 \t0 \t3,420 \t0 \t0 \t0 \t0 \t',
  '\tReason\t\t\t\t\tAudit by AD\t\t\t\t\t',
  'Magie\tATLL,ATLLAR\tPrinted Qty (pcs)\t55,154 \t55,280 \t31,812 \t3,704 \t0 \t41,968 \t55,184 \t55,112 \t',
  '\tATLS,ATLSAR\tPrinted Qty (pcs)\t0 \t0 \t0 \t8,918 \t0 \t7,650 \t0 \t0 \t',
  '\t\tReason\t\t\t\tAudit by AD\t\t\tRepair Printhead (Blur Label)\t\t',
  'Novan\tATLL,ATLLAR\tPrinted Qty (pcs)\t55,107 \t36,973 \t26,450 \t28,352 \t0 \t2,538 \t44,123 \t39,548 \t',
  '\tATLS,ATLSAR\tPrinted Qty (pcs)\t0 \t110 \t0 \t0 \t0 \t0 \t0 \t0 \t',
  'Rio\tATLL,ATLLAR\tPrinted Qty (pcs)\t54,297 \t56,355 \t31,648 \t55,310 \t0 \t50,823 \t38,300 \t55,434 \t',
  '\tATLS,ATLSAR\tPrinted Qty (pcs)\t1,109 \t0 \t0 \t0 \t0 \t588 \t18,108 \t0 \t',
  '\tTotal Printing Qty\t\t220,841 \t204,094 \t123,014 \t99,704 \t0 \t160,673 \t212,239 \t202,564 \t0',
  'Lyla\tAVERYIPPS\tILA Send Qty (Pcs)\t251,088 \t146,348 \t70,901 \t261,416 \t51,482 \t194,606 \t508,287 \t113,274 \t',
  'Annis\tABSBOX,ABSBOXAR\tPrinted Qty (pcs)\t0 \t0 \t0 \t0 \t31,051 \t0 \t0 \t0 \t',
  '\tHSD2ERF, SAMRFIDHT\tPrinted Qty (pcs)\t32,395 \t35,533 \t32,312 \t35,310 \t0 \t35,303 \t35,348 \t35,145 \t',
  'Fajar\tHSD2ERF, SAMRFIDHT\tPrinted Qty (pcs)\t33,194 \t35,052 \t33,162 \t8,069 \t0 \t6,799 \t18,331 \t33,029 \t',
  'Tia\tABSBOX,ABSBOXAR\tPrinted Qty (pcs)\t26,482 \t27,539 \t14,787 \t32,357 \t25,066 \t22,978 \t30,714 \t32,562 \t',
  '\tCPHISBPST, CSBOSFW\tPrinted Qty (pcs)\t0 \t636 \t0 \t0 \t2,746 \t264 \t2,563 \t718 \t',
  '\tCJABCST,PERUBCL\tPrinted Qty (pcs)\t1,200 \t0 \t0 \t0 \t0 \t2,472 \t0 \t0 \t',
  '\t"CBSSFW-UK,CSBATA,\nCSUSKACL"\tPrinted Qty (pcs)\t2,625 \t2,526 \t14,850 \t0 \t2,744 \t3,993 \t1,760 \t2,216 \t',
  '\tANFLOC,COBOS\tPrinted Qty (pcs)\t0 \t0 \t0 \t0 \t0 \t516 \t0 \t0 \t',
  '\tCASOSOC,CODEC\tPrinted Qty (pcs)\t0 \t0 \t1,018 \t0 \t0 \t0 \t0 \t0 \t',
  'Yuyu\tABSBOX,ABSBOXAR\tPrinted Qty (pcs)\t31,262 \t27,033 \t28,552 \t30,449 \t0 \t38,027 \t32,272 \t35,270 \t',
  'Yudi\tCHANDEAN,CHLCFW,HSD2,HSD2E\tPrinted Qty (pcs)\t36,230 \t35,730 \t41,174 \t46,096 \t0 \t35,340 \t35,720 \t35,645 \t',
  '\tTotal Printing Qty\t\t163,388 \t164,049 \t165,855 \t152,281 \t61,607 \t145,692 \t156,708 \t174,585 \t0',
  'Shipping mark & Packing plan\t\t\t\t\t\t\t\t\t\t\t',
  'Riki\tShipping Mark - A5\tPrinted Qty (pcs)\t0 \t0 \t0 \t0 \t0 \t0 \t301 \t0 \t',
  'Diana\tPacking plan\tPO Qty (PO)\t39 \t35 \t42 \t47 \t0 \t40 \t21 \t24 \t',
  '\tDecember Monthly Total Qty\tPrint Qty (pcs)\t\t\t\t\t\t\t\t\t',
  '\tsize label ATLL, etc\t1,183,226 \t\t\t\t\t\t\t\t\t',
].join('\n');

assertEq(detectTableTextKind(dailyMatrixTsv), 'daily', 'detectTableTextKind detects daily matrix');
const matrixDailyRes = parseDailyOutputText(dailyMatrixTsv, [], 2026);
assertEq(matrixDailyRes.dailyOutputs.length, 8, '8 active printed days (12/10 zero excluded)');
assertEq(matrixDailyRes.dailyOutputs[0].byGroup, {
  ADTP: 61569,
  'Snap 700': 36230,
  'Snap 500': 110421,
  RFID: 65589,
}, 'matrix day 12/1 exact byGroup prs (Snap 500 pcs/2)');
assertEq(matrixDailyRes.dailyOutputs[7].outputPrs, 275867, 'matrix day 12/9 total 275,867 prs');
assertEq(matrixDailyRes.detectedPics?.length, 10, 'detected 10 printer PIC operators (excluding Lyla/Diana/Restu)');

// =========================================================
// 9. PO Number 10-Digit Zero-Padding & 5-Day + Holiday Calendar
// =========================================================
assertEq(formatPoNumber10Digits(902868791), '0902868791', 'numeric 9-digit PO padded to 10 digits');
assertEq(formatPoNumber10Digits('902868791'), '0902868791', 'string 9-digit PO padded to 10 digits');
assertEq(formatPoNumber10Digits('0902866632'), '0902866632', '10-digit PO unchanged');
assertEq(formatPoNumber10Digits('902868791.0'), '0902868791', 'float-like 9-digit PO padded to 10 digits');

const paddedPoTsv = userTsv.replace('0902866632', '902866632');
const paddedPoRes = parseTrackingBuffer(new TextEncoder().encode(paddedPoTsv), {
  referenceDateIso: '2026-12-01',
});
assertEq(paddedPoRes.orders[0].poNumber, '0902866632', 'parser pads 9-digit PO to 10 digits');

const holidayIsoSet = new Set(DEFAULT_INDONESIAN_HOLIDAYS.map((h) => h.isoDate));
// 2026-12-24 (Thu) -> +1 working day skips 2026-12-25 (Christmas) & 2026-12-26/27 (Sat/Sun) -> 2026-12-28 (Mon)
const xmasEst = estimateClearanceCalendarDate('2026-12-24', 1, holidayIsoSet);
assertEq(xmasEst.finishIso, '2026-12-28', 'clearance skips Christmas (Dec 25) and weekend (Dec 26-27)');
assertEq(xmasEst.skippedHolidays, 1, 'counted 1 skipped holiday (Dec 25)');
assertEq(xmasEst.skippedWeekends, 2, 'counted 2 skipped weekend days (Dec 26-27)');

// Working days diff from Fri 2026-12-11 to Mon 2026-12-14 is 1 working day (Sat/Sun excluded)
assertEq(
  countWorkingDaysDiff('2026-12-14', '2026-12-11', holidayIsoSet),
  1,
  'Fri Dec 11 -> Mon Dec 14 is 1 working day'
);
assertEq(
  countWorkingDaysDiff('2026-12-28', '2026-12-24', holidayIsoSet),
  1,
  'Thu Dec 24 -> Mon Dec 28 with Dec 25 holiday is 1 working day'
);

const workdayProjected = projectOrderForPriorityBasis(parsedPodd.orders[0], 'lpd', {
  workdayMode: true,
  holidayIsoSet,
  referenceIso: '2026-12-11',
});
assertEq(
  workdayProjected.poNumber,
  '4500123456',
  'workdayMode preserves 10-digit PO'
);

console.log(
  `ALL TYPESCRIPT PARSER PARITY TESTS PASSED (${CLASSIFICATION_VECTORS.length} classification vectors + workbook/matrix/FIFO/PO10/holiday checks)`
);
