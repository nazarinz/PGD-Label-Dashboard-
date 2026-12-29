// Run with node --import tsx tests/import-policy.mjs
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  parseDailyOutputBuffer,
  parsePrinterMaterialBuffer,
  parseTrackingBuffer,
} from '../src/utils/trackingParser.ts';
import {
  reconcile,
  compareRows,
  mergeDays,
  orderKey,
  orderSignature,
  reconcilePics,
  weekStart,
} from '../src/utils/importPolicy.ts';
const excel = (sheets) => {
  const book = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets))
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), name);
  return XLSX.write(book, { type: 'array', bookType: 'xlsx' });
};
const report = excel({
  'LPD ALL': [
    ['PO No', 'SO', 'Order Quantity', 'PO Delivery Date', 'Buyer'],
    ['', '', '', '', ''],
    ['0900000001', '101', 20, '2027-01-16', 'Test'],
    ['0900000002', '102', 50, '2027-01-17', 'Test'],
  ],
});
const orders = parseTrackingBuffer(report).orders;
assert.equal(orders.length, 2);
const label = {
  itemCode: 'K',
  category: 'Size label',
  qtyPrs: 20,
  printerGroup: 'Snap 500',
  status: 'Printed',
  parityCode: 'P',
  assignedPicId: 'pic-1',
  printDate: '12/20/2026',
};
const original = {
  ...orders[0],
  status: 'Selesai',
  printedPrs: 20,
  csReady: 'Y',
  printerGroup: 'Snap 500',
  assignedPicId: 'pic-1',
  labelBreakdown: [label],
};
const incoming = {
  ...original,
  id: 'moved',
  status: 'Antre',
  printedPrs: 0,
  assignedPicId: null,
  labelBreakdown: [{ ...label, status: 'Not ready', assignedPicId: null, printDate: undefined }],
};
const [merged] = reconcile([original], [incoming]);
assert.equal(merged.status, 'Selesai');
assert.equal(merged.labelBreakdown[0].assignedPicId, 'pic-1');
assert.equal(merged.assignedPicId, 'pic-1');
assert.equal(merged.id, original.id);
assert.equal(reconcile([original], [{ ...incoming, qtyPrs: 21 }])[0].labelBreakdown[0].status, 'Not ready');
assert.equal(
  reconcile([original], [{ ...incoming, csReady: 'N' }])[0].labelBreakdown[0].status,
  'Not ready',
);
const changes = compareRows(
  [original, orders[1]],
  [original, { ...incoming, poNumber: 'new' }, original],
  orderKey,
  orderSignature,
);
assert.deepEqual(changes.summary, {
  before: 2,
  incoming: 3,
  added: 1,
  changed: 0,
  same: 1,
  missing: 1,
  duplicates: 1,
  drop: true,
});
const all = Array.from({ length: 31 }, (_, i) => [
  '2025-12-' + String(i + 1).padStart(2, '0'),
  'Output',
  i,
]);
const daily = excel({ 'Summary Output Status': [['Date', 'Remark', 'ADTP (A)'], ...all] });
const parsed = parseDailyOutputBuffer(daily, []).dailyOutputs;
assert.equal(parsed.length, 31);
assert.equal(parsed[0].outputPrs, 0);
const days = mergeDays(parsed, [
  { ...parsed[30], outputPrs: 75 },
  { ...parsed[0], isoDate: '2026-01-01', outputPrs: 5 },
]);
assert.equal(days.length, 32);
assert.equal(days[30].outputPrs, 75);
assert.deepEqual(mergeDays(days, days), days);
assert.throws(() => mergeDays(days, [days[1], days[1]]));
const identical = parseDailyOutputBuffer(excel({'Summary Output Status': [['Date','Remark','ADTP (A)'], ...all, all[1]]}), []);
assert.equal(identical.dailyOutputs.length,31);
assert.equal(identical.dailyOutputs[1].outputPrs,1);
assert.throws(() => parseDailyOutputBuffer(excel({'Summary Output Status': [['Date','Remark','ADTP (A)'], ...all, [all[1][0],'Output',88]]}), []), /tidak dapat diverifikasi/);
const liveDay = {...parsed[1], outputPrs: 6, byGroup:{...parsed[1].byGroup,ADTP:6},byPic:{A:6},dashboardPrint:{outputPrs:5,byGroup:{ADTP:5},byPic:{A:5}}};
const pic = {id:'A',name:'A',primaryGroup:'ADTP'};
assert.throws(()=>mergeDays([liveDay],[parsed[1]],{pics:[pic]}),/Pilih apakah laporan/);
const excluded=mergeDays([liveDay],[parsed[1]],{pics:[pic],dailyPrintCoverage:false})[0];
assert.equal(excluded.outputPrs,6);
assert.equal(mergeDays([excluded],[parsed[1]],{pics:[pic],dailyPrintCoverage:false})[0].outputPrs,6);
const included=mergeDays([liveDay],[{...parsed[1],outputPrs:6,byPic:{A:6},byGroup:{...parsed[1].byGroup,ADTP:6}}],{pics:[pic],dailyPrintCoverage:true})[0];
assert.equal(included.outputPrs,6); assert.equal(included.dashboardPrint,undefined);
const stock = excel({
  'Material Stock': [
    ['Material Stock', 'Material Name', 'For Printer', 'Actual Stock'],
    ['A', 'Ribbon', 'ADTP', 50],
  ],
  'Spare Part': [
    ['Item Code', 'Spare Part', 'Qty'],
    ['001', 'Wheel', 10],
  ],
  'Printer Inhouse': [
    ['Printer', 'PIC', 'Unit', 'Capacity'],
    ['ADTP', 'Alice', 'prs', 2000],
  ],
});
const parsedStock = parsePrinterMaterialBuffer(stock);
assert.equal(parsedStock.spares[0].stockQty, 10);
assert.equal(parsedStock.materials[0].stockQty, 50);
assert.equal(weekStart('2027-01-01'), '2026-12-28');
assert.equal(
  reconcilePics([{ ...parsedStock.pics[0], id: 'original' }], parsedStock.pics)[0].id,
  'original',
);
console.log(
  'Tracking, full month, corrections, duplicate dates, missing rows, PIC, weekly stock and spare parts passed.',
);
