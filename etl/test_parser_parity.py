import datetime
import sys
import types
import unittest
from pathlib import Path

# Support running classification & pure logic parity tests even in stdlib-only containers
HAS_PANDAS = True
try:
    import pandas as pd  # noqa: F401
except ModuleNotFoundError:
    HAS_PANDAS = False

    class _FakeTimestamp(datetime.datetime):
        def __new__(cls, *args, **kwargs):
            if len(args) == 1 and not kwargs:
                val = args[0]
                if isinstance(val, datetime.datetime):
                    return super().__new__(
                        cls, val.year, val.month, val.day, val.hour, val.minute, val.second, val.microsecond
                    )
                if isinstance(val, datetime.date):
                    return super().__new__(cls, val.year, val.month, val.day)
                if isinstance(val, str):
                    dt = datetime.datetime.fromisoformat(val)
                    return super().__new__(cls, dt.year, dt.month, dt.day, dt.hour, dt.minute, dt.second)
            return super().__new__(cls, *args, **kwargs)

        def normalize(self):
            return _FakeTimestamp(self.year, self.month, self.day)

    stub = types.ModuleType("pandas")
    stub.Timestamp = _FakeTimestamp
    stub.Timedelta = datetime.timedelta
    stub.ExcelFile = object
    stub.DataFrame = object
    stub.Series = object
    stub.isna = lambda v: v is None or (isinstance(v, float) and v != v)
    sys.modules["pandas"] = stub

sys.path.insert(0, str(Path(__file__).resolve().parent))
import label_etl  # noqa: E402


CLASSIFICATION_VECTORS = [
    ("01_empty_item", "", "12/03", "N"),
    ("02_none_item", None, "Not ready", "N"),
    ("03_item_no_need", "NO NEED", "Not ready", "N"),
    ("04_item_blank_ht", "BLANK HT", "", "N"),
    ("05_item_no_special", "No special label", "", "N"),
    ("06_excel_date_cell", "HSD2", datetime.datetime(2026, 12, 3), "D"),
    ("07_pakai_so_lama_lower", "SHOEBOX", "pakai so lama", "N"),
    ("08_pakai_so_lama_mixed", "SIZE", "Pakai SO Lama 12/01", "N"),
    ("09_date_and_not_ready_step4_before_6", "HSD2", "12/03/2026, Not ready", "P"),
    ("10_partial_not_ready_and_date", "CARE", "CBSSFW-UK Not ready, COSS-UK 12/03", "P"),
    ("11_not_ready_plain", "HSD2", "Not ready", "P"),
    ("12_not_yet_order", "SPEC-01", "not yet order", "B"),
    ("13_wait_customer_release", "SPEC-02", "wait customer release data", "B"),
    ("14_eta_supplier", "SPEC-03", "ETA 12/15", "B"),
    ("15_unconfirmed", "SPEC-04", "unconfirmed", "B"),
    ("16_multi_market_with_date", "CARE", "CHANDEAN & CHLCFWI 12/03", "D"),
    ("17_plain_md_text", "HSD2", "12/03", "D"),
    ("18_empty_cell_with_item", "HSD2", "", "P"),
    ("19_null_cell_with_item", "HSD2", None, "P"),
    ("20_other_text_with_item", "HSD2", "in progress review", "P"),
]


class TestParserParity(unittest.TestCase):
    def test_classification_vectors(self):
        for name, item, cell, expected in CLASSIFICATION_VECTORS:
            with self.subTest(vector=name):
                code, _, _ = label_etl.classify_label_parity(item, cell)
                self.assertEqual(code, expected)

    def test_column_origin_mapping(self):
        self.assertEqual(label_etl.COMPONENT_TO_PRINTER_GROUP["size_label"], "Snap 500")
        self.assertEqual(label_etl.COMPONENT_TO_PRINTER_GROUP["shoebox_label"], "ADTP")
        self.assertEqual(label_etl.COMPONENT_TO_PRINTER_GROUP["hangtag_std"], "Snap 700")
        self.assertEqual(label_etl.COMPONENT_TO_PRINTER_GROUP["hangtag_rfid"], "RFID")
        self.assertEqual(label_etl.COMPONENT_TO_PRINTER_GROUP["special_label"], "ADTP")

    def test_for_printer_mapping_and_id_text(self):
        self.assertEqual(label_etl._map_for_printer("Snap 500"), "Snap 500")
        self.assertEqual(label_etl._map_for_printer("Snap 700"), "Snap 700")
        self.assertEqual(label_etl._map_for_printer("Snap 700 RFID"), "RFID")
        self.assertEqual(label_etl._map_for_printer("ADTP 1"), "ADTP")
        self.assertEqual(label_etl._id_text(4500123456), "4500123456")
        self.assertEqual(label_etl._id_text("1234567890.0"), "1234567890")
        self.assertEqual(label_etl.GROUP_DEFAULT_DAILY_CAPACITY["Snap 500"], 27500)

    def test_dates_and_fifo_schedule_parity(self):
        self.assertIsNone(label_etl._parse_date("11/24ok"))
        self.assertEqual(label_etl._parse_date("11/20/2026").strftime("%Y-%m-%d"), "2026-11-20")
        self.assertEqual(label_etl._parse_date("11/13", fallback_year=2026).strftime("%Y-%m-%d"), "2026-11-13")
        serial_code, serial_dt, _ = label_etl.classify_label_parity("ATLL", 46328)
        self.assertEqual(serial_code, "D")
        self.assertEqual(serial_dt.strftime("%Y-%m-%d"), "2026-11-02")
        fri = label_etl.pd.Timestamp("2026-11-13")
        self.assertEqual(label_etl.add_working_days(fri, 1).strftime("%Y-%m-%d"), "2026-11-16")
        self.assertEqual(
            label_etl.add_working_days(fri, 1, {"2026-11-16"}).strftime("%Y-%m-%d"),
            "2026-11-17",
        )
        sample_orders = [
            {
                "status": "Antre",
                "poddDate": "2026-11-20",
                "labelBreakdown": [
                    {"printerGroup": "Snap 500", "category": "Size label", "itemCode": "SIZE-CORE", "parityCode": "P", "qtyPrs": 1000},
                ],
            },
            {
                "status": "Antre",
                "poddDate": "2026-11-25",
                "labelBreakdown": [
                    {"printerGroup": "Snap 500", "category": "Size label", "itemCode": "SIZE-2", "parityCode": "P", "qtyPrs": 2000},
                ],
            },
        ]
        sample_daily = [{"isoDate": "2026-11-11", "byGroup": {"ADTP": 1000, "Snap 700": 2000, "Snap 500": 5000, "RFID": 0}}]
        sched = label_etl.schedule_pending_queue(
            sample_orders, "2026-11-10", sample_daily,
            {"ADTP": 83000, "Snap 700": 67000, "Snap 500": 27500, "RFID": 69000},
            buffer_working_days=2, today_iso="2026-11-10",
        )
        self.assertTrue(all(b["remainingQtyPrs"] == 0 for b in sched))

    @unittest.skipUnless(HAS_PANDAS, "pandas/openpyxl not installed in runtime container")
    def test_full_workbook_parity(self):
        import tempfile
        import openpyxl

        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            wb_tr = openpyxl.Workbook()
            ws = wb_tr.active
            ws.title = "LPD ALL"
            ws.append([
                "PO No", "SO", "Line", "Model Name", "Customer Name",
                "GPS Cust No/Plan Code/Sold To S4 (Dedicated PO)", "SI",
                "Order Quantity", "LPD", "PO Delivery Date", "Cutting", "Assembly Date",
                "Size label", None, "Shoebox label", None,
                "Hangtag Standard", None, "Hangtag RFID\nSpecial", None,
                "Special label inhouse print", None, "Confirm",
            ])
            ws.append([
                None, None, None, None, None, None, None, None, None, None, None, None,
                "Item", "Print Date", "Item", "Print Date", "Item", "Print Date",
                "Item", "Print Date", "Item", "Print Date", "CS",
            ])
            d1 = datetime.datetime(2026, 11, 20)
            lpd1 = datetime.datetime(2026, 11, 12)
            d2 = datetime.datetime(2026, 11, 25)
            lpd2 = datetime.datetime(2026, 11, 15)
            ws.append([
                4500123456, 1234567890, "L1", "SAMBA OG", "ADIDAS AMERICA INC", "516333", "516333",
                1000, lpd1, d1, "11/24ok", d1,
                "SIZE-CORE", "12/03/2026, Not ready",
                "SB-STD", datetime.datetime(2026, 11, 10),
                "HSD2", "",
                "HSD2ERF", "wait customer release data",
                "USHSDRFID", "Not ready",
                "N",
            ])
            ws.append([
                "4500123456", "1234567891", "L2", "GAZELLE", "NIKE RETAIL", "", "",
                500, lpd2, d2, lpd2, d2,
                "SIZE-CORE", "pakai so lama",
                "SB-02", None,
                "HSD2", "CHANDEAN & CHLCFWI 12/03",
                "HSD2ERF", "Not ready",
                "SPEC-X", "not yet order",
                "Y",
            ])
            ws.append([
                4500999999, 1234567892, "L3", "STAN SMITH", "PUMA SE", "", "",
                2000, lpd2, d2, lpd2, d2,
                "SIZE-2", "CBSSFW-UK Not ready, COSS-UK 12/03",
                "NO NEED", "", "NO NEED", "", "NO NEED", "",
                "SPEC-ALLOW", "", "",
            ])
            tr_file = tmp_path / "tracking.xlsx"
            wb_tr.save(tr_file)

            orders, labels, cancel = label_etl.parse_tracking(tr_file)
            self.assertEqual(len(orders), 3)
            self.assertEqual(int(orders["qty"].sum()), 3500)
            self.assertEqual(int(orders["po_no"].nunique()), 2)
            self.assertEqual(orders.loc[0, "po_no"], "4500123456")
            self.assertEqual(orders.loc[0, "customer"], "ADIDAS AMERICA INC")

            golden = label_etl.compute_golden_metrics(
                orders, labels, cancel, pd.DataFrame(), pd.DataFrame()
            )
            self.assertEqual(
                golden["pending_prs_by_group"],
                {
                    "P": {"ADTP": 2500, "Snap 700": 1000, "Snap 500": 3000, "RFID": 500},
                    "B": {"ADTP": 500, "Snap 700": 0, "Snap 500": 0, "RFID": 1000},
                    "A": {"ADTP": 1000, "Snap 700": 0, "Snap 500": 0, "RFID": 0},
                },
            )

    def test_po_number_10_digit_padding(self):
        self.assertEqual(label_etl._format_po_10(902868791), "0902868791")
        self.assertEqual(label_etl._format_po_10("902868791.0"), "0902868791")
        self.assertEqual(label_etl._format_po_10("0902866632"), "0902866632")


if __name__ == "__main__":
    unittest.main(verbosity=2)
