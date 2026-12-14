"""
Label Print Control - Python ETL Pipeline (Spec-Aligned with Parser_Parity_Spec.md)

Input  : 3 Excel files uploaded every day
  1. Label_Tracking_Report_*.xlsx                  -> orders + per-label status + cancel list
  2. PGD_Daily_Label_Printing_Report_*.xlsx        -> daily output per printer & PIC + loss reasons
  3. Printer_Material_Spare_Part_Label_Report_*.xlsx -> printer master, material stock, spare parts

Output :
  - Clean CSV tables (orders, labels, cancel, daily_output, printers, material_stock, spare_parts)
  - validation_report.json (cross-file data freshness & integrity checks)
  - dashboard_bundle.json (ready-to-upload JSON bundle for the web app)
  - Optional direct idempotent upsert into Supabase (--supabase)
"""
import argparse
import datetime
import json
import os
import re
import warnings
from pathlib import Path

import pandas as pd

warnings.filterwarnings("ignore")

GROUP_DEFAULT_DAILY_CAPACITY = {
    "ADTP": 83000,
    "Snap 700": 67000,
    "Snap 500": 27500,  # 55.000 pcs/hari = 27.500 prs/hari
    "RFID": 69000,
}

# Section 4: Map printer group strictly from label column origin
COMPONENT_TO_PRINTER_GROUP = {
    "size_label": "Snap 500",
    "shoebox_label": "ADTP",
    "hangtag_std": "Snap 700",
    "hangtag_rfid": "RFID",
    "special_label": "ADTP",
    "special_supplier": "ADTP",
    "shipping_mark": "ADTP",
}

COMPONENT_TO_DASHBOARD_CAT = {
    "size_label": "Size label",
    "shoebox_label": "Shoebox label",
    "hangtag_std": "Hangtag Standard",
    "hangtag_rfid": "Hangtag RFID",
    "special_label": "Special label",
    "special_supplier": "Special label",
    "shipping_mark": "Shipping mark",
}

# ----------------------------------------------------------------- helpers
def _blank(v):
    return v is None or (isinstance(v, float) and pd.isna(v)) or (isinstance(v, str) and not v.strip())


def _txt(v):
    return None if _blank(v) else re.sub(r"\s+", " ", str(v)).strip()


def _id_text(v):
    """Store PO No / SO / IDs strictly as text without trailing `.0` or scientific notation."""
    if _blank(v):
        return ""
    if isinstance(v, bool):
        return str(v)
    if isinstance(v, int):
        return str(v)
    if isinstance(v, float):
        if v.is_integer():
            return str(int(v))
        return str(v).strip()
    s = _txt(v) or ""
    return re.sub(r"\.0+$", "", s) if re.match(r"^\d+\.0+$", s) else s


def _format_po_10(v):
    s = _id_text(v)
    if re.fullmatch(r"\d{1,9}", s):
        return s.zfill(10)
    return s


def _num(v):
    if _blank(v):
        return None
    if isinstance(v, (int, float)):
        return None if pd.isna(v) else float(v)
    m = re.search(r"-?\d[\d,]*\.?\d*", str(v))
    return float(m.group().replace(",", "")) if m else None


def _is_date(v):
    return isinstance(v, (pd.Timestamp, datetime.datetime, datetime.date))


def _norm(s):
    return re.sub(r"\s+", " ", str(s)).strip().lower()


def _iso_str(v):
    if v is None or (isinstance(v, float) and pd.isna(v)):
        return None
    if isinstance(v, pd.Timestamp):
        return None if pd.isna(v) else v.strftime("%Y-%m-%d")
    if isinstance(v, (datetime.datetime, datetime.date)):
        return v.strftime("%Y-%m-%d")
    return str(v)


def _short_date_id(dt: pd.Timestamp) -> str:
    months = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agt", "Sep", "Okt", "Nov", "Des"]
    return f"{dt.day:02d} {months[dt.month - 1]}"


def _parse_date(v, fallback_year=None):
    """Strict date parser: returns pd.Timestamp (normalized) or None (rejects e.g. '11/24ok')."""
    if _blank(v):
        return None
    if _is_date(v):
        ts = pd.Timestamp(v)
        return None if pd.isna(ts) else ts.normalize()
    if isinstance(v, (int, float)) and not isinstance(v, bool) and 20000 < float(v) < 90000:
        ts = pd.Timestamp("1899-12-30") + pd.Timedelta(days=float(v))
        return ts.normalize()
    raw = _txt(v)
    if not raw:
        return None
    m_iso = re.match(r"^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$", raw)
    if m_iso:
        y, m, d = int(m_iso.group(1)), int(m_iso.group(2)), int(m_iso.group(3))
        if 1 <= m <= 12 and 1 <= d <= 31:
            try:
                return pd.Timestamp(year=y, month=m, day=d)
            except Exception:
                return None
    m_slash = re.match(r"^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$", raw)
    if m_slash:
        first, second, y = int(m_slash.group(1)), int(m_slash.group(2)), int(m_slash.group(3))
        if y < 100:
            y += 2000
        m, d = (second, first) if (first > 12 and second <= 12) else (first, second)
        if 1 <= m <= 12 and 1 <= d <= 31:
            try:
                return pd.Timestamp(year=y, month=m, day=d)
            except Exception:
                return None
    if fallback_year is not None:
        m_short = re.match(r"^(\d{1,2})[/-](\d{1,2})$", raw)
        if m_short:
            first, second = int(m_short.group(1)), int(m_short.group(2))
            m, d = (second, first) if (first > 12 and second <= 12) else (first, second)
            if 1 <= m <= 12 and 1 <= d <= 31:
                try:
                    return pd.Timestamp(year=int(fallback_year), month=m, day=d)
                except Exception:
                    return None
    return None


def _find_sheet_name(xl: pd.ExcelFile, target_norm: str, allow_single_fallback: bool = False):
    for name in xl.sheet_names:
        if _norm(name) == target_norm:
            return name
    if allow_single_fallback and len(xl.sheet_names) == 1:
        return xl.sheet_names[0]
    return None


def _sheet_has_tracking_headers(raw: pd.DataFrame) -> bool:
    for r in range(min(len(raw), 25)):
        row_norm = [_norm(v) if not _blank(v) else "" for v in raw.iloc[r].tolist()]
        if any(c in ("po no", "po number", "no po") for c in row_norm):
            if any(
                c in ("order quantity", "qty", "qty (prs)", "quantity", "order qty", "so", "new so fvb", "po delivery date", "podd", "lpd")
                for c in row_norm
            ):
                return True
    return False


def _find_tracking_sheet(xl: pd.ExcelFile):
    exact = _find_sheet_name(xl, "lpd all", allow_single_fallback=False)
    if exact:
        return exact
    prioritized = [
        *[
            n for n in xl.sheet_names
            if not any(tok in _norm(n) for tok in ("cancel", "summary output", "material stock", "printer inhouse"))
        ],
        *xl.sheet_names,
    ]
    seen = set()
    for name in prioritized:
        if name in seen:
            continue
        seen.add(name)
        try:
            probe = pd.read_excel(xl, sheet_name=name, header=None, nrows=25, dtype=object)
            if _sheet_has_tracking_headers(probe):
                return name
        except Exception:
            continue
    return xl.sheet_names[0] if len(xl.sheet_names) == 1 else None


# ============================================================ 1. TRACKING
def classify_label_parity(item, cell):
    """Section 3: Exact 7-step classification order.
    Returns (code, date_ts_or_none, raw_text_or_none) where code in ('N', 'D', 'P', 'B').
    """
    item_t = _txt(item) or ""
    item_upper = item_t.upper()
    item_lower = item_t.lower()

    # 1. Item kosong atau NO NEED -> N
    if not item_t or item_upper in ("NO NEED", "BLANK HT") or item_lower.startswith("no special"):
        return "N", None, None

    # 2. Sel berisi tanggal (tipe tanggal Excel atau serial Excel 20000..90000) -> D
    if _is_date(cell) and not pd.isna(cell):
        return "D", pd.Timestamp(cell).normalize(), None
    if isinstance(cell, (int, float)) and not isinstance(cell, bool) and not pd.isna(cell) and 20000 < float(cell) < 90000:
        return "D", (pd.Timestamp("1899-12-30") + pd.Timedelta(days=float(cell))).normalize(), None

    t = _txt(cell) or ""
    tl = t.lower()

    # 3. Teks mengandung 'pakai so lama' (tanpa membedakan huruf besar/kecil) -> N
    if "pakai so lama" in tl:
        return "N", None, t

    # 4. Teks mengandung 'not ready' -> P (HARUS sebelum langkah 6)
    if "not ready" in tl:
        return "P", None, t

    # 5. Teks mengandung 'not yet order', 'wait', 'eta', atau 'unconfirmed' -> B
    if any(k in tl for k in ("not yet order", "wait", "eta", "unconfirmed")):
        return "B", None, t

    # 6. Teks mengandung pola tanggal m/d (mis. 12/03) -> D
    if re.search(r"\d{1,2}/\d{1,2}", t) or re.match(r"^\d{4}-\d{1,2}-\d{1,2}$", t):
        parsed = _parse_date(t)
        return "D", parsed, t

    # 7. Selain itu (termasuk kosong atau null dengan item terisi) -> P
    return "P", None, (t or None)


def _parity_code_to_legacy_status(code: str, raw_text: str = None) -> str:
    if code == "N":
        return "no_need"
    if code == "D":
        return "printed"
    if code == "B":
        tl = (raw_text or "").lower()
        if "not yet order" in tl:
            return "not_ordered"
        if "wait" in tl:
            return "wait_cs_data"
        return "wait_supplier"
    return "not_ready"


def _build_tracking_column_map(raw: pd.DataFrame):
    """Section 2: Read 2-row merged header dynamically by row 1 / row 2 header text."""
    main_header_idx = -1
    max_scan = min(len(raw), 20)
    for r in range(max_scan):
        row_norm = [_norm(v) if not _blank(v) else "" for v in raw.iloc[r].tolist()]
        if any(c in ("po no", "po number", "no po") for c in row_norm):
            main_header_idx = r
            break

    if main_header_idx == -1:
        raise ValueError('Kolom wajib "PO No" tidak ditemukan di sheet LPD ALL.')

    row1 = [_norm(v) if not _blank(v) else "" for v in raw.iloc[main_header_idx].tolist()]
    row2 = (
        [_norm(v) if not _blank(v) else "" for v in raw.iloc[main_header_idx + 1].tolist()]
        if main_header_idx + 1 < len(raw)
        else []
    )
    max_len = max(len(row1), len(row2))

    def find_exact_row1(candidates):
        for cand in candidates:
            if cand in row1:
                return row1.index(cand)
        return -1

    def find_starts_row1(prefixes):
        for prefix in prefixes:
            for idx, val in enumerate(row1):
                if val.startswith(prefix):
                    return idx
        return -1

    po_col = find_exact_row1(["po no", "po number", "po", "no po"])
    so_col = find_exact_row1(["so", "new so fvb", "so no", "so number"])
    qty_col = find_exact_row1(["order quantity", "qty", "qty (prs)", "quantity", "order qty"])
    podd_col = find_exact_row1(["po delivery date", "podd"])
    lpd_col = find_exact_row1(["lpd"])

    missing = []
    if po_col == -1:
        missing.append("PO No")
    if so_col == -1:
        missing.append("SO")
    if qty_col == -1:
        missing.append("Order Quantity")
    if podd_col == -1 and lpd_col == -1:
        missing.append("PO Delivery Date")
    if missing:
        raise ValueError(f"Kolom wajib tidak ditemukan pada sheet LPD ALL: {', '.join(missing)}.")

    def resolve_pair(match_fn, label_name):
        ic = match_fn()
        if ic == -1:
            return -1, -1
        sc = ic + 1 if ic + 1 < max_len else -1
        if sc == -1:
            raise ValueError(f"Kolom tanggal print di sebelah kanan '{label_name}' tidak ditemukan.")
        return ic, sc

    # Section 2: label group in row 1, print date directly to the right (c + 1)
    label_pairs = {
        "size_label": resolve_pair(lambda: find_exact_row1(["size label"]), "Size label"),
        "shoebox_label": resolve_pair(lambda: find_exact_row1(["shoebox label"]), "Shoebox label"),
        "hangtag_std": resolve_pair(lambda: find_exact_row1(["hangtag standard"]), "Hangtag Standard"),
        "hangtag_rfid": resolve_pair(lambda: find_starts_row1(["hangtag rfid"]), "Hangtag RFID"),
        "special_label": resolve_pair(
            lambda: (
                find_exact_row1(["special label inhouse print", "special label inhouse"])
                if find_exact_row1(["special label inhouse print", "special label inhouse"]) != -1
                else find_starts_row1(["special label inhouse"])
            ),
            "Special label inhouse print",
        ),
        "special_supplier": resolve_pair(
            lambda: find_starts_row1(["special label order to supplier"]),
            "Special label order to supplier",
        ),
    }

    shipping_item = find_exact_row1(["shipping mark"])
    shipping_date = (
        shipping_item + 1
        if (shipping_item != -1 and shipping_item + 1 < len(row2) and "print" in row2[shipping_item + 1])
        else shipping_item
    )

    # Section 2: CS is located in header row 2
    cs_col = row2.index("cs") if "cs" in row2 else find_exact_row1(["cs", "status cs", "cs status", "confirm l&p"])

    gps_col = next(
        (
            i
            for i, val in enumerate(row1)
            if any(tok in val for tok in ("gps cust", "sold to s4", "dedicated po", "plan code"))
        ),
        -1,
    )
    if gps_col == -1:
        gps_col = next(
            (
                i
                for i, val in enumerate(row2)
                if any(tok in val for tok in ("gps cust", "sold to s4", "dedicated po", "plan code"))
            ),
            -1,
        )

    si_col = find_exact_row1(["si", "si no", "si code"])
    if si_col == -1:
        si_col = next((i for i, val in enumerate(row2) if val in ("si", "si no", "si code")), -1)

    cols = {
        "po_no": po_col,
        "so": so_col,
        "line": find_exact_row1(["line"]),
        "crd": find_exact_row1(["crd"]),
        "model": find_exact_row1(["model name", "model"]),
        "article": find_exact_row1(["article no", "article"]),
        "season": find_exact_row1(["season"]),
        "category": find_exact_row1(["category"]),
        "customer": find_exact_row1(["customer name", "buyer"]),
        "ship_to": find_exact_row1(["ship-to name", "ship to name"]),
        "gps_cust_no": gps_col,
        "si": si_col,
        "qty": qty_col,
        "lpd": lpd_col,
        "podd": podd_col,
        "psdd": find_exact_row1(["psdd"]),
        "plan_date": find_exact_row1(["plan date"]),
        "cutting": find_exact_row1(["cutting"]),
        "assembly": find_exact_row1(["assembly date", "assembly"]),
        "segment": find_exact_row1(["segment"]),
        "label_status": find_exact_row1(["label status"]),
        "cs": cs_col,
        "vas_shas_order": find_exact_row1(["vas shas order"]),
        "rfid_flag": find_exact_row1(["remark rfid"]),
        "remark_1": find_exact_row1(["remark 1"]),
        "remark_2": find_exact_row1(["remark 2"]),
        "shipping_mark": (shipping_item, shipping_date),
    }
    return main_header_idx + 2, cols, label_pairs


def parse_tracking(path, priority_date_field: str = "podd"):
    xl = pd.ExcelFile(path)
    lpd_sheet = _find_tracking_sheet(xl)
    if not lpd_sheet:
        raise ValueError('Sheet "LPD ALL" atau tabel Tracking Report dengan kolom PO No tidak ditemukan.')

    raw = pd.read_excel(xl, sheet_name=lpd_sheet, header=None, dtype=object)
    if len(raw) < 3:
        raise ValueError("Sheet LPD ALL kosong atau tidak memiliki baris data (mulai baris ke-3).")

    data_start_row, cols, label_pairs = _build_tracking_column_map(raw)
    body = raw.iloc[data_start_row:].reset_index(drop=True)

    # Keep only rows with valid PO No (pad numeric PO < 10 digits with leading zeros)
    po_series = body[cols["po_no"]].map(_format_po_10)
    valid_mask = po_series.ne("") & ~po_series.str.lower().isin(["po no", "po number", "total"])
    body = body[valid_mask].reset_index(drop=True)

    def col_series(key, mapper=None, default=None):
        idx = cols.get(key, -1)
        if idx is None or idx == -1:
            return pd.Series([default] * len(body), index=body.index)
        s = body[idx]
        return s.map(mapper) if mapper else s

    podd_s = col_series("podd", _parse_date)
    lpd_s = col_series("lpd", _parse_date)
    psdd_s = col_series("psdd", _parse_date)
    plan_s = col_series("plan_date", _parse_date)
    anchor_s = podd_s.fillna(lpd_s).fillna(psdd_s).fillna(plan_s)

    def _short_date_with_anchor(col_key):
        idx = cols.get(col_key, -1)
        if idx is None or idx == -1:
            return pd.Series([None] * len(body), index=body.index)
        vals = body[idx].tolist()
        anchors = anchor_s.tolist()
        out = []
        for val, anc in zip(vals, anchors):
            full = _parse_date(val)
            if full is not None or anc is None or pd.isna(anc):
                out.append(full)
                continue
            cand = _parse_date(val, fallback_year=anc.year)
            if cand is not None and anc.month <= 3 and cand.month >= 10:
                cand = _parse_date(val, fallback_year=anc.year - 1)
            out.append(cand)
        return pd.Series(out, index=body.index)

    orders = pd.DataFrame({
        "po_no": col_series("po_no", _id_text, ""),
        "so": col_series("so", lambda v: _id_text(v) or "-", "-"),
        "line": col_series("line", _id_text),
        "model": col_series("model", _txt),
        "article": col_series("article", _id_text),
        "season": col_series("season", _txt),
        "category": col_series("category", _txt),
        "customer": col_series("customer", _txt),
        "ship_to": col_series("ship_to", _txt),
        "gps_cust_no": col_series("gps_cust_no", lambda v: _id_text(v) or None),
        "si": col_series("si", lambda v: _id_text(v) or None),
        "qty": col_series("qty", lambda v: max(0, int(round(_num(v) or 0))), 0),
        "crd": col_series("crd", _parse_date),
        "lpd": lpd_s,
        "podd": podd_s,
        "psdd": psdd_s,
        "plan_date": plan_s,
        "cutting": _short_date_with_anchor("cutting"),
        "assembly": _short_date_with_anchor("assembly"),
        "segment": col_series("segment", _txt),
        "cs": col_series("cs", _txt),
        "vas_shas_order": col_series("vas_shas_order", _txt),
        "rfid_flag": col_series("rfid_flag", _txt),
        "remark_1": col_series("remark_1", _txt),
        "remark_2": col_series("remark_2", _txt),
        "label_status_raw": col_series(
            "label_status",
            lambda v: _iso_str(_parse_date(v)) if _parse_date(v) is not None else _txt(v),
        ),
    })

    # Section 6: Priority date supports podd (default), lpd, cutting, assembly; invalid/empty falls back to PODD
    base_podd = orders["podd"].fillna(orders["lpd"]).fillna(orders["psdd"]).fillna(orders["plan_date"])
    if priority_date_field in ("lpd", "cutting", "assembly"):
        orders["priority_date"] = orders[priority_date_field].fillna(base_podd)
    else:
        orders["priority_date"] = base_podd
    orders["order_key"] = orders["so"]

    # Per-label table preserving order index
    rows = []
    for row_idx in range(len(body)):
        so = orders.loc[row_idx, "so"]
        cs_val = str(orders.loc[row_idx, "cs"] or "").strip().upper()
        is_cs_n = cs_val in ("N", "NO", "PENDING", "HOLD")

        for comp, (ic, sc) in label_pairs.items():
            if ic == -1 or sc == -1:
                continue
            item_val = body.iloc[row_idx, ic]
            cell_val = body.iloc[row_idx, sc]
            p_code, dt, rawt = classify_label_parity(item_val, cell_val)
            if p_code == "N":
                continue

            # Section 5: CS = N & P on Special label -> held ('A'); does not apply to other groups
            if comp in ("special_label", "special_supplier") and is_cs_n and p_code == "P":
                p_code = "A"

            leg_status = _parity_code_to_legacy_status(p_code, rawt)
            grp = COMPONENT_TO_PRINTER_GROUP[comp]
            rows.append((row_idx, so, comp, _txt(item_val), leg_status, p_code, grp, dt, rawt))

        sm_ic, sm_sc = cols["shipping_mark"]
        if sm_ic != -1 and sm_sc != -1:
            sm_cell = body.iloc[row_idx, sm_sc]
            sm_is_blank = not (_is_date(sm_cell) and not pd.isna(sm_cell)) and (
                _blank(sm_cell) or (_txt(sm_cell) or "").upper() == "NO NEED"
            )
            p_code, dt, rawt = classify_label_parity("NO NEED" if sm_is_blank else "SHIPPING MARK", sm_cell)
            if p_code != "N":
                leg_status = _parity_code_to_legacy_status(p_code, rawt)
                rows.append((row_idx, so, "shipping_mark", "SHIPPING MARK", leg_status, p_code, "ADTP", dt, rawt))

    labels = pd.DataFrame(
        rows,
        columns=[
            "order_row_idx", "so", "component", "item",
            "status", "parity_code", "printer_group", "print_date", "raw_text",
        ],
    )
    labels["label_key"] = labels["order_row_idx"].astype(str) + "|" + labels["so"] + "|" + labels["component"]

    cancel = pd.DataFrame(columns=["so"])
    try:
        cancel_sheet = next((n for n in xl.sheet_names if "cancel" in _norm(n)), None)
        if cancel_sheet:
            c = pd.read_excel(xl, sheet_name=cancel_sheet, header=None, dtype=object)
            if len(c) >= 3:
                hdr_idx = -1
                so_col = -1
                for r in range(min(5, len(c))):
                    hdr = c.iloc[r].map(lambda v: _norm(v) if not _blank(v) else "")
                    matches = hdr[hdr.isin(["so", "new so fvb"])]
                    if len(matches):
                        hdr_idx = r
                        so_col = matches.index[0]
                        break
                if so_col != -1:
                    cancel_sos = c.iloc[hdr_idx + 1:, so_col].dropna().map(_id_text)
                    cancel_sos = cancel_sos[cancel_sos.ne("")]
                    cancel = pd.DataFrame({"so": cancel_sos.values})
    except Exception:
        pass
    return orders, labels, cancel


# ======================================================= 2. DAILY OUTPUT
def _minutes(txt):
    if _blank(txt):
        return None
    t = str(txt).lower()
    h = re.search(r"(\d+(?:\.\d+)?)\s*h", t)
    m = re.search(r"(\d+)\s*min", t)
    if not (h or m):
        return None
    return int(round((float(h.group(1)) * 60 if h else 0) + (int(m.group(1)) if m else 0)))


def _infer_printer_group(printer_name: str, is_rfid: bool = False, item_text: str = "") -> str:
    txt = f"{printer_name} {item_text}".lower()
    if "rfid" in txt or "hsd2erf" in txt or is_rfid:
        return "RFID"
    if "snap 700" in txt or "snap700" in txt or "satin" in txt:
        return "Snap 700"
    if "snap 500" in txt or "snap500" in txt or "taffeta" in txt or "care" in txt:
        return "Snap 500"
    return "ADTP"


def _infer_matrix_label_item_group(label_item: str, section_hint: str = "") -> str:
    txt = str(label_item or "").lower()
    if any(tok in txt for tok in ("rfid", "hsd2erf", "samhtprf", "samhtsrf")):
        return "RFID"
    if section_hint == "PAXAR" or any(tok in txt for tok in ("atll", "atls", "paxar", "taffeta")):
        return "Snap 500"
    if (
        any(tok in txt for tok in ("chandean", "chlcfw", "chlhsd2", "chtisrael", "chtkinft", "cvpricet", "hsd2e,", "hsd2kr", "satin"))
        or re.search(r"\bhsd2\b", txt)
    ):
        return "Snap 700"
    return "ADTP"


def _parse_daily_matrix_df(raw: pd.DataFrame, reference_year: int = None):
    yr = reference_year or datetime.datetime.now().year
    hdr_idx = -1
    name_col = item_col = qty_col = -1
    date_cols = []
    for r in range(min(len(raw), 15)):
        vals = [_norm(v) if not _blank(v) else "" for v in raw.iloc[r].tolist()]
        nc = next((i for i, v in enumerate(vals) if v in ("name", "pic", "operator")), -1)
        ic = next((i for i, v in enumerate(vals) if v in ("label item", "label")), -1)
        qc = next((i for i, v in enumerate(vals) if v in ("qty", "metric", "remark")), -1)
        if nc == -1 or ic == -1 or qc == -1:
            continue
        dcs = []
        for c_idx, cell in enumerate(raw.iloc[r].tolist()):
            if c_idx in (nc, ic, qc):
                continue
            dt = _parse_date(cell, fallback_year=yr)
            if dt is not None:
                dcs.append((c_idx, dt))
        if dcs:
            hdr_idx, name_col, item_col, qty_col, date_cols = r, nc, ic, qc, dcs
            break

    if hdr_idx == -1:
        return None

    records_by_key = {}
    curr_name = ""
    curr_item = ""
    curr_section = ""
    last_group_by_pic = {}

    for r in range(hdr_idx + 1, len(raw)):
        row = raw.iloc[r].tolist()
        raw_name = _txt(row[name_col]) or ""
        raw_item = _txt(row[item_col]) or ""
        metric = (_txt(row[qty_col]) or "").lower()

        if "monthly total qty" in raw_item.lower() or "monthly total qty" in raw_name.lower():
            break
        if "shipping mark" in raw_name.lower() and "packing plan" in raw_name.lower():
            curr_name = ""
            curr_item = ""
            continue
        if raw_name:
            curr_name = raw_name
            curr_item = ""
        if raw_item:
            curr_item = raw_item
            up = raw_item.upper()
            if up == "PAXAR":
                curr_section = "PAXAR"
            elif up == "AVERYIPPS":
                curr_section = "AVERYIPPS"
            elif "SHIPPING MARK" in up:
                curr_section = "SHIPPING"

        if not curr_name or not metric:
            continue
        if any(
            tok in metric
            for tok in ("ila send", "total printing", "released to production", "stock qty", "po qty (po)")
        ) or curr_item.lower() == "packing plan":
            continue

        is_printed = metric.startswith("printed qty")
        is_reason = metric == "reason" or metric.startswith("reason")
        if not (is_printed or is_reason):
            continue

        grp = (
            _infer_matrix_label_item_group(curr_item, curr_section)
            if is_printed
            else last_group_by_pic.get(curr_name.lower(), _infer_matrix_label_item_group(curr_item, curr_section))
        )
        if is_printed:
            last_group_by_pic[curr_name.lower()] = grp

        for c_idx, dt in date_cols:
            cell = row[c_idx]
            dt_iso = dt.strftime("%Y-%m-%d")
            upsert_key = f"{dt_iso}|{grp}|{curr_name.lower()}"
            if is_printed:
                val = _num(cell)
                if val is None or val <= 0:
                    continue
                rec = records_by_key.setdefault(
                    upsert_key,
                    {
                        "date": dt,
                        "printer": f"{curr_section or 'AVERYIPPS'} ({curr_name})",
                        "printer_group": grp,
                        "pic": curr_name,
                        "work_hours": None,
                        "overtime_hours": None,
                        "output": 0,
                        "target": None,
                        "reason_loss": None,
                        "downtime_min": None,
                        "output_key": upsert_key,
                    },
                )
                rec["output"] = (rec["output"] or 0) + int(round(val))
            elif is_reason:
                txt = _txt(cell)
                if not txt:
                    continue
                rec = records_by_key.setdefault(
                    upsert_key,
                    {
                        "date": dt,
                        "printer": f"{curr_section or 'AVERYIPPS'} ({curr_name})",
                        "printer_group": grp,
                        "pic": curr_name,
                        "work_hours": None,
                        "overtime_hours": None,
                        "output": None,
                        "target": None,
                        "reason_loss": None,
                        "downtime_min": None,
                        "output_key": upsert_key,
                    },
                )
                rec["reason_loss"] = f"{rec['reason_loss']}; {txt}" if rec["reason_loss"] else txt

    for rec in records_by_key.values():
        if rec["printer_group"] == "Snap 500" and rec["output"] is not None:
            rec["output"] = int(round(rec["output"] / 2))

    rows_list = [r for r in records_by_key.values() if (r["output"] or 0) > 0]
    out = pd.DataFrame(rows_list)
    if len(out):
        out["output"] = out["output"].fillna(0).astype(int)
        out["target"] = out["target"].fillna(0).astype(int)
        out["gain_loss"] = out["output"] - out["target"]
        out = out.sort_values(["date", "printer", "pic"]).reset_index(drop=True)
    return out


def parse_daily_output(path):
    xl = pd.ExcelFile(path)
    sheet_name = _find_sheet_name(xl, "summary output status")
    if not sheet_name:
        sheet_name = next((n for n in xl.sheet_names if "summary output status" in _norm(n)), None)
    if not sheet_name:
        for cand in xl.sheet_names:
            raw_df = pd.read_excel(xl, sheet_name=cand, header=None, dtype=object)
            matrix_out = _parse_daily_matrix_df(raw_df)
            if matrix_out is not None:
                return matrix_out, []
        raise ValueError('Sheet "Summary Output Status" atau tabel Daily Output tidak ditemukan.')

    s = pd.read_excel(xl, sheet_name=sheet_name, dtype=object)
    col_lookup = {_norm(c): c for c in s.columns}
    if "date" not in col_lookup:
        raise ValueError('Kolom wajib "Date" tidak ditemukan pada sheet "Summary Output Status".')
    if "remark" not in col_lookup:
        raise ValueError('Kolom wajib "Remark" tidak ditemukan pada sheet "Summary Output Status".')

    date_col = col_lookup["date"]
    remark_col = col_lookup["remark"]

    s["_parsed_date"] = s[date_col].map(_parse_date)
    s = s[s["_parsed_date"].notna()].copy()

    printer_cols = [c for c in s.columns if c not in (date_col, remark_col, "_parsed_date") and not str(c).startswith("Unnamed:")]
    col_pattern = re.compile(r"^(?P<printer>.+?)\s*\((?P<pic>[^)]+)\)\s*$")

    # Section 8: Unique upsert per (date, pic) + ignore empty output cells
    # Section 7: Snap 500 output & target reported in pcs -> divide by 2
    records_by_key = {}

    for _, row in s.iterrows():
        dt = row["_parsed_date"]
        dt_iso = dt.strftime("%Y-%m-%d")
        remark = (_txt(row[remark_col]) or "").lower()
        if not remark:
            continue

        for pcol in printer_cols:
            cell_val = row[pcol]
            m = col_pattern.match(str(pcol).strip())
            printer_name = m.group("printer").strip() if m else str(pcol).strip()
            pic_name = m.group("pic").strip() if m else printer_name
            grp = _infer_printer_group(printer_name)
            upsert_key = f"{dt_iso}|{pic_name.lower()}"

            rec = records_by_key.setdefault(
                upsert_key,
                {
                    "date": dt,
                    "printer": printer_name,
                    "printer_group": grp,
                    "pic": pic_name,
                    "work_hours": None,
                    "overtime_hours": None,
                    "output": None,
                    "target": None,
                    "reason_loss": None,
                    "downtime_min": None,
                    "output_key": upsert_key,
                },
            )

            if remark == "output":
                val = _num(cell_val)
                if val is None:
                    continue  # Section 8: ignore empty output cells
                rec["output"] = int(round(val / 2)) if grp == "Snap 500" else int(round(val))
            elif remark == "target":
                val = _num(cell_val)
                if val is None:
                    continue
                rec["target"] = int(round(val / 2)) if grp == "Snap 500" else int(round(val))
            elif remark == "wh":
                val = _num(cell_val)
                if val is not None:
                    rec["work_hours"] = val
            elif remark == "ot":
                val = _num(cell_val)
                if val is not None:
                    rec["overtime_hours"] = val
            elif remark == "reason loss":
                txt = _txt(cell_val)
                if txt:
                    rec["reason_loss"] = txt
            elif remark == "reason-hour":
                mins = _minutes(cell_val)
                if mins is not None:
                    rec["downtime_min"] = mins

    rows_list = [
        rec for rec in records_by_key.values()
        if rec["output"] is not None or rec["target"] is not None or rec["reason_loss"] is not None or rec["downtime_min"] is not None
    ]
    out = pd.DataFrame(rows_list)
    if len(out):
        out["output"] = out["output"].fillna(0).astype(int)
        out["target"] = out["target"].fillna(0).astype(int)
        out["gain_loss"] = out["output"] - out["target"]
        out = out.sort_values(["date", "printer", "pic"]).reset_index(drop=True)
    else:
        out = pd.DataFrame(columns=[
            "date", "printer", "printer_group", "pic", "work_hours", "overtime_hours",
            "output", "target", "reason_loss", "downtime_min", "gain_loss", "output_key",
        ])

    reasons = []
    try:
        reasons_sheet = _find_sheet_name(xl, "reason list")
        if reasons_sheet:
            reasons = pd.read_excel(xl, sheet_name=reasons_sheet, header=None)[0].map(_txt).dropna().tolist()
    except Exception:
        pass
    return out, reasons


# ===================================================== 3. PRINTER / MATERIAL
GROUP_MAP = {
    "snap 500": "Snap 500",
    "snap 700": "Snap 700",
    "snap 700 rfid": "RFID",
    "rfid": "RFID",
    "adtp 1": "ADTP",
    "adtp1": "ADTP",
    "adtp": "ADTP",
}


def _map_for_printer(val) -> str:
    n = _norm(val) if not _blank(val) else ""
    if "snap 700 rfid" in n or "rfid" in n:
        return "RFID"
    if "snap 700" in n:
        return "Snap 700"
    if "snap 500" in n:
        return "Snap 500"
    if "adtp" in n:
        return "ADTP"
    return "UNMAPPED"


def parse_printer_file(path):
    xl = pd.ExcelFile(path)
    pr_sheet = _find_sheet_name(xl, "printer inhouse")
    ms_sheet = _find_sheet_name(xl, "material stock")
    sp_sheet = _find_sheet_name(xl, "spare part")

    if not pr_sheet and not ms_sheet:
        raise ValueError('Sheet "Material Stock" atau "Printer Inhouse" tidak ditemukan.')

    if pr_sheet:
        pr_raw = pd.read_excel(xl, sheet_name=pr_sheet, dtype=object)
        pr_hdr = [_norm(c) for c in pr_raw.columns]

        def _pick_pr_col(candidates, fallback_idx):
            for cand in candidates:
                for idx, h in enumerate(pr_hdr):
                    if h == cand or cand in h:
                        return idx
            return fallback_idx if fallback_idx < len(pr_raw.columns) else -1

        c_pr = _pick_pr_col(["printer", "nama printer", "machine"], 0)
        c_pic = _pick_pr_col(["pic", "operator"], 1)
        c_stat = _pick_pr_col(["status", "rent"], 2)
        c_cap = _pick_pr_col(["capacity", "kapasitas", "target"], 3)
        c_unit = _pick_pr_col(["unit", "satuan"], 4)

        pr = pd.DataFrame({
            "printer": pr_raw.iloc[:, c_pr] if c_pr != -1 else None,
            "pic": pr_raw.iloc[:, c_pic] if c_pic != -1 else None,
            "status_rent_buy": pr_raw.iloc[:, c_stat] if c_stat != -1 else None,
            "capacity_day": pr_raw.iloc[:, c_cap] if c_cap != -1 else None,
            "unit": pr_raw.iloc[:, c_unit] if c_unit != -1 else None,
        })
        pr = pr.dropna(subset=["printer"]).reset_index(drop=True)
        # Convert Snap 500 capacity from pcs -> prs (/2)
        for i in range(len(pr)):
            p_name = _txt(pr.loc[i, "printer"]) or ""
            grp = _infer_printer_group(p_name)
            cap = _num(pr.loc[i, "capacity_day"])
            unit = (_txt(pr.loc[i, "unit"]) or "").lower()
            if cap is not None and grp == "Snap 500" and ("pcs" in unit or cap >= 45000):
                pr.loc[i, "capacity_day"] = round(cap / 2)
                pr.loc[i, "unit"] = "prs"
    else:
        pr = pd.DataFrame(columns=["printer", "pic", "status_rent_buy", "capacity_day", "unit"])

    if ms_sheet:
        ms = pd.read_excel(xl, sheet_name=ms_sheet, dtype=object)
        ms_cols_norm = {_norm(c): c for c in ms.columns}
        missing_ms = [
            req for req in ("Material Stock", "Actual Stock", "For Printer")
            if _norm(req) not in ms_cols_norm
        ]
        if missing_ms:
            raise ValueError(f'Kolom wajib tidak ditemukan pada sheet "Material Stock": {", ".join(missing_ms)}.')

        rename_map = {}
        for orig in ms.columns:
            nc = _norm(orig)
            if nc == "material stock":
                rename_map[orig] = "material_code"
            elif nc == "material name":
                rename_map[orig] = "material_name"
            elif nc == "for printer":
                rename_map[orig] = "for_printer"
            elif nc == "kit":
                rename_map[orig] = "kit"
            elif nc == "qty (prs)/kit":
                rename_map[orig] = "qty_per_kit"
            elif nc == "actual stock":
                rename_map[orig] = "stock"
            elif nc == "qty not printed (actual orders prs)":
                rename_map[orig] = "not_printed"
            elif nc == "gap":
                rename_map[orig] = "gap"
            elif nc == "remark":
                rename_map[orig] = "remark"

        ms = ms.rename(columns=rename_map)
        ms = ms.dropna(subset=["material_code"]).drop(columns=["No."], errors="ignore").reset_index(drop=True)
        ms["material_code"] = ms["material_code"].map(_id_text)
        ms["printer_group"] = ms["for_printer"].map(_map_for_printer)
        for c in ("kit", "qty_per_kit", "stock", "not_printed", "gap"):
            if c in ms:
                ms[c] = pd.to_numeric(ms[c], errors="coerce")
            else:
                ms[c] = 0.0
        ms["remark"] = ms["remark"].map(_txt) if "remark" in ms else None
    else:
        ms = pd.DataFrame(columns=[
            "material_code", "material_name", "for_printer", "kit",
            "qty_per_kit", "stock", "not_printed", "gap", "remark", "printer_group",
        ])

    if sp_sheet:
        sp = pd.read_excel(xl, sheet_name=sp_sheet, dtype=object)
        sp = sp.rename(columns={
            "Spare Part": "spare_part", "Qty": "qty", "Item Code": "item_code", "Order Date": "order_date",
            "ETA": "eta", "Printer": "printer_group", "Start Date": "start_date", "End Date": "end_date", "T2": "supplier",
        })
        if "spare_part" in sp:
            sp = sp.dropna(subset=["spare_part"])
    else:
        sp = pd.DataFrame(columns=["spare_part"])

    return pr, ms, sp


# ======================================================== VALIDATION
def validate(orders, labels, cancel, out, pr, ms):
    issues = []

    def add(level, msg):
        issues.append({"level": level, "message": msg})

    if orders["order_key"].duplicated().any():
        add("error", f"{int(orders['order_key'].duplicated().sum())} SO duplikat di Tracking Report")
    for c in ("crd", "podd"):
        n = int(orders[c].isna().sum())
        if n:
            add("warning", f"{n} baris tanpa tanggal {c.upper()}")
    if len(labels) and (labels["parity_code"] == "B").any():
        add("info", f"{int((labels['parity_code'] == 'B').sum())} sel menunggu supplier / konfirmasi (kode B)")
    if len(labels) and (labels["parity_code"] == "A").any():
        add("warning", f"{int((labels['parity_code'] == 'A').sum())} sel special label tertahan CS = N (kode A)")
    add("info", f"{len(cancel)} SO di sheet CANCEL&RE-ROUTE ({len(set(cancel['so']) & set(orders['so']))} masih ada di LPD ALL)")
    if len(ms) and (ms["printer_group"] == "UNMAPPED").any():
        add("warning", "Ada 'For Printer' di Material Stock yang belum dipetakan ke grup printer")
    if len(ms):
        chk = (ms["kit"] * ms["qty_per_kit"] - ms["stock"]).abs() > 1
        if chk.any():
            add("warning", f"{int(chk.sum())} baris Material Stock: Kit x Qty/Kit != Actual Stock")
        chk_gap = (ms["stock"] - ms["not_printed"] - ms["gap"]).abs() > 1
        if chk_gap.any():
            add("warning", f"{int(chk_gap.sum())} baris Material Stock: Gap != Stock - Not printed")
    if len(labels) and len(out):
        as_of_tracking = labels.loc[labels["parity_code"] == "D", "print_date"].max()
        as_of_daily = out["date"].max()
        if pd.notna(as_of_tracking) and as_of_daily < as_of_tracking - pd.Timedelta(days=3):
            add("warning", f"Output harian berakhir {as_of_daily.date()} sedangkan Tracking Report s/d {as_of_tracking.date()} "
                           f"- 'Output Kemarin' & estimasi clearance akan memakai data usang")
    pics_master = set(pr["pic"].dropna().astype(str).str.lower())
    pics_daily = set(out["pic"].dropna().astype(str).str.lower())
    if pics_daily - pics_master:
        add("info", f"PIC di output harian yang tidak ada di master printer: {sorted(pics_daily - pics_master)}")
    return issues


# ================================================= SCHEDULING & PARITY METRICS
def _is_working_day(dt: pd.Timestamp, holidays: set) -> bool:
    return dt.weekday() < 5 and dt.strftime("%Y-%m-%d") not in holidays


def add_working_days(dt: pd.Timestamp, working_days: int, holidays: set = None) -> pd.Timestamp:
    holidays = holidays or set()
    curr = pd.Timestamp(dt).normalize()
    remaining = working_days
    step = 1 if working_days >= 0 else -1
    while remaining != 0:
        curr = curr + pd.Timedelta(days=step)
        if _is_working_day(curr, holidays):
            remaining -= step
    return curr


def schedule_pending_queue(
    orders_out: list,
    tracking_date_iso: str,
    daily_outputs: list,
    group_capacities: dict = None,
    holidays: set = None,
    buffer_working_days: int = 2,
    today_iso: str = None,
) -> list:
    """Section 7: FIFO scheduling matching TypeScript schedulePendingQueue."""
    holidays = holidays or set()
    today_iso = today_iso or tracking_date_iso
    group_capacities = group_capacities or {}

    batches = {}
    for ord_item in orders_out:
        if ord_item.get("status") == "Selesai":
            continue
        pdate = ord_item.get("priorityDate") or ord_item.get("poddDate")
        for comp in ord_item.get("labelBreakdown") or []:
            code = comp.get("parityCode") or ("P" if comp.get("status") == "Not ready" else "D")
            if code != "P":
                continue
            key = (comp["printerGroup"], comp["category"], comp["itemCode"], pdate)
            if key in batches:
                batches[key]["qtyPrs"] += int(comp["qtyPrs"])
            else:
                batches[key] = {
                    "printerGroup": comp["printerGroup"],
                    "category": comp["category"],
                    "itemCode": comp["itemCode"],
                    "priorityDate": pdate,
                    "qtyPrs": int(comp["qtyPrs"]),
                }

    post_out = {"ADTP": 0, "Snap 700": 0, "Snap 500": 0, "RFID": 0}
    for day in daily_outputs:
        if day.get("isoDate", "") > tracking_date_iso:
            for g in post_out:
                post_out[g] += int((day.get("byGroup") or {}).get(g, 0))

    sorted_batches = sorted(batches.values(), key=lambda b: (b["priorityDate"], -b["qtyPrs"]))
    track_ts = pd.Timestamp(tracking_date_iso)
    first_work_ts = add_working_days(track_ts, 1, holidays)

    group_credit = dict(post_out)
    cursor_date = {g: first_work_ts for g in ("ADTP", "Snap 700", "Snap 500", "RFID")}
    cursor_rem = {g: int(group_capacities.get(g) or GROUP_DEFAULT_DAILY_CAPACITY[g]) for g in cursor_date}

    today_dt = datetime.date.fromisoformat(today_iso)
    result = []
    for b in sorted_batches:
        grp = b["printerGroup"]
        used = min(group_credit[grp], b["qtyPrs"])
        group_credit[grp] -= used
        rem_qty = b["qtyPrs"] - used

        must_finish = add_working_days(pd.Timestamp(b["priorityDate"]), -buffer_working_days, holidays).strftime("%Y-%m-%d")
        finish_date = None
        if rem_qty > 0:
            cap = max(1, int(group_capacities.get(grp) or GROUP_DEFAULT_DAILY_CAPACITY[grp]))
            rem = rem_qty
            while rem > 0:
                if cursor_rem[grp] <= 0:
                    cursor_date[grp] = add_working_days(cursor_date[grp], 1, holidays)
                    cursor_rem[grp] = cap
                take = min(rem, cursor_rem[grp])
                rem -= take
                cursor_rem[grp] -= take
                finish_date = cursor_date[grp].strftime("%Y-%m-%d")

        prio_dt = datetime.date.fromisoformat(b["priorityDate"])
        days_to_prio = (prio_dt - today_dt).days
        if b["priorityDate"] < today_iso:
            sched_status = "Lewat"
        elif finish_date and finish_date > must_finish:
            sched_status = "Terlambat"
        elif days_to_prio <= 7:
            sched_status = "Mepet"
        else:
            sched_status = "Aman"

        result.append({
            **b,
            "remainingQtyPrs": rem_qty,
            "mustFinishDate": must_finish,
            "finishDate": finish_date,
            "scheduleStatus": sched_status,
        })
    return result


def compute_golden_metrics(orders_df, labels_df, cancel_df, out_df, ms_df):
    """Compute parity summary matching Parser_Parity_Spec Section 10."""
    cancel_sos = set(cancel_df["so"].astype(str))
    active_orders = orders_df[~orders_df["so"].astype(str).isin(cancel_sos)].copy()
    active_indices = set(active_orders.index.tolist())
    active_labels = labels_df[labels_df["order_row_idx"].isin(active_indices)].copy()

    qty_by_row = active_orders["qty"].to_dict()
    pending = {
        code: {"ADTP": 0, "Snap 700": 0, "Snap 500": 0, "RFID": 0}
        for code in ("P", "B", "A")
    }
    for _, lrow in active_labels.iterrows():
        code = str(lrow["parity_code"])
        if code in pending:
            grp = str(lrow["printer_group"])
            pending[code][grp] = pending[code].get(grp, 0) + int(qty_by_row.get(lrow["order_row_idx"], 0))

    daily_by_group = {"ADTP": 0, "Snap 700": 0, "Snap 500": 0, "RFID": 0}
    first_day_pic = {}
    if len(out_df):
        for _, drow in out_df.iterrows():
            grp = str(drow.get("printer_group") or _infer_printer_group(str(drow.get("printer", ""))))
            daily_by_group[grp] = daily_by_group.get(grp, 0) + int(drow.get("output") or 0)
        first_date = out_df["date"].min()
        for _, drow in out_df[out_df["date"] == first_date].iterrows():
            pic = str(drow.get("pic") or drow.get("printer"))
            first_day_pic[pic] = first_day_pic.get(pic, 0) + int(drow.get("output") or 0)

    short_materials = int((ms_df["gap"].fillna(0) < 0).sum()) if len(ms_df) and "gap" in ms_df else 0

    return {
        "lines": int(len(active_orders)),
        "qty_total": int(active_orders["qty"].sum()),
        "distinct_po": int(active_orders["po_no"].nunique()),
        "pending_prs_by_group": pending,
        "daily_output_by_group": daily_by_group,
        "first_day_output_by_pic": first_day_pic,
        "material_count": int(len(ms_df)),
        "material_shortage_count": short_materials,
    }


# ================================================= DASHBOARD BUNDLE BUILDER
def build_dashboard_bundle(
    orders_df,
    labels_df,
    cancel_df,
    out_df,
    pr_df,
    ms_df,
    issues,
    reference_date: pd.Timestamp = None,
    tracking_date: pd.Timestamp = None,
):
    cancel_sos = set(cancel_df["so"].astype(str))
    active_orders_df = orders_df[~orders_df["so"].astype(str).isin(cancel_sos)].copy()

    today = pd.Timestamp(reference_date).normalize() if reference_date is not None else pd.Timestamp.today().normalize()
    labels_by_row = {}
    for _, lrow in labels_df.iterrows():
        labels_by_row.setdefault(int(lrow["order_row_idx"]), []).append(lrow)

    pic_list = []
    pic_id_by_name = {}
    for idx, prow in pr_df.reset_index(drop=True).iterrows():
        pic_name = _txt(prow.get("pic")) or f"Operator {idx + 1}"
        printer_name = _txt(prow.get("printer")) or "ADTP"
        grp = _infer_printer_group(printer_name)
        pid = f"pic-{idx + 1}"
        pic_id_by_name[pic_name.lower()] = pid
        default_cap = GROUP_DEFAULT_DAILY_CAPACITY.get(grp, 40000)
        cap = int(_num(prow.get("capacity_day")) or default_cap)
        pic_list.append({
            "id": pid,
            "name": pic_name,
            "shift": "Shift 1 (07:00–15:00)",
            "primaryGroup": grp,
            "machineCode": printer_name,
            "dailyTargetPrs": cap,
            "todayOutputPrs": 0,
            "efficiencyPct": 100,
        })

    # Daily output aggregation (14 latest days)
    daily_outputs = []
    if len(out_df):
        out_sorted = out_df.sort_values("date")
        recent_dates = sorted(out_sorted["date"].unique())[-14:]
        for dt_val in recent_dates:
            dt_ts = pd.Timestamp(dt_val)
            day_rows = out_sorted[out_sorted["date"] == dt_val]
            by_group = {"ADTP": 0, "Snap 700": 0, "Snap 500": 0, "RFID": 0}
            by_pic = {}
            loss_by_group = {}
            loss_by_pic = {}
            total_out = 0
            total_target = 0
            downtime_sum = 0
            notes = []
            for _, drow in day_rows.iterrows():
                grp = str(drow.get("printer_group") or _infer_printer_group(str(drow.get("printer", ""))))
                val_out = int(round(drow.get("output") or 0))
                val_tgt = int(round(drow.get("target") or 0))
                total_out += val_out
                total_target += val_tgt
                by_group[grp] = by_group.get(grp, 0) + val_out
                pic_nm = _txt(drow.get("pic"))
                if pic_nm:
                    pid = pic_id_by_name.get(pic_nm.lower(), pic_nm)
                    by_pic[pid] = by_pic.get(pid, 0) + val_out
                reason = _txt(drow.get("reason_loss"))
                if reason:
                    notes.append(reason)
                    loss_by_group.setdefault(grp, reason)
                    if pic_nm:
                        loss_by_pic[pic_id_by_name.get(pic_nm.lower(), pic_nm)] = reason
                downtime_sum += int(drow.get("downtime_min") or 0)

            daily_outputs.append({
                "dateLabel": _short_date_id(dt_ts),
                "isoDate": dt_ts.strftime("%Y-%m-%d"),
                "outputPrs": total_out,
                "targetPrs": total_target or 275000,
                "downtimeMinutes": downtime_sum,
                "note": "; ".join(dict.fromkeys(notes)) or "Operasi normal",
                "byGroup": by_group,
                "byPic": by_pic,
                "lossReasonsByGroup": loss_by_group,
                "lossReasonsByPic": loss_by_pic,
            })

    if daily_outputs:
        latest_pic_map = daily_outputs[-1].get("byPic", {})
        for p in pic_list:
            p_out = int(latest_pic_map.get(p["id"], 0))
            p["todayOutputPrs"] = p_out
            p["efficiencyPct"] = min(130, round((p_out / max(1, p["dailyTargetPrs"])) * 100))

    pics_by_group = {}
    for p in pic_list:
        pics_by_group.setdefault(p["primaryGroup"], []).append(p["id"])

    group_queues = {"ADTP": 0, "Snap 700": 0, "Snap 500": 0, "RFID": 0}
    orders_out = []
    urgent_count = 0
    urgent_prs = 0
    cs_blocked_count = 0
    cs_blocked_prs = 0
    on_time_count = 0

    for row_idx, orow in active_orders_df.iterrows():
        so = str(orow["so"])
        po_no = str(orow["po_no"])
        qty = int(orow["qty"] or 0)
        priority_ts = orow["priority_date"] if pd.notna(orow["priority_date"]) else (today + pd.Timedelta(days=14))
        lpd_ts = orow["lpd"] if pd.notna(orow["lpd"]) else (priority_ts - pd.Timedelta(days=10))
        days_delta = int((priority_ts - today).days)
        urgency = "lewat-podd" if days_delta < 0 else "kritis" if days_delta <= 2 else "mepet" if days_delta <= 7 else "aman"

        comp_rows = labels_by_row.get(int(row_idx), [])
        breakdown = []
        not_ready_items = []
        waiting_items = []
        printed_count = 0
        active_comp_count = 0
        cs_held_special = False

        for crow in comp_rows:
            comp_key = str(crow["component"])
            cat = COMPONENT_TO_DASHBOARD_CAT.get(comp_key, "Special label")
            item_code = _txt(crow["item"]) or cat
            p_code = str(crow["parity_code"])
            grp = str(crow["printer_group"])
            raw_t = _txt(crow["raw_text"])
            p_date = _iso_str(crow["print_date"])

            if p_code == "D":
                ui_status = "Printed"
                printed_count += 1
                active_comp_count += 1
            elif p_code == "B":
                ui_status = "Supplier"
                active_comp_count += 1
                waiting_items.append((cat, item_code, grp))
            elif p_code == "A":
                ui_status = "Not ready"
                active_comp_count += 1
                cs_held_special = True
                not_ready_items.append((cat, item_code, grp))
            else:
                ui_status = "Not ready"
                active_comp_count += 1
                not_ready_items.append((cat, item_code, grp))
                group_queues[grp] = group_queues.get(grp, 0) + qty

            comp_pics = pics_by_group.get(grp, [])
            comp_pic_id = comp_pics[0] if len(comp_pics) == 1 else None

            breakdown.append({
                "category": cat,
                "itemCode": item_code,
                "status": ui_status,
                "parityCode": p_code,
                "printDate": p_date or raw_t,
                "printerGroup": grp,
                "assignedPicId": comp_pic_id,
                "qtyPrs": qty,
                "rawStatus": str(crow["status"]),
            })

        is_rfid = ("rfid" in str(orow.get("rfid_flag") or "").lower()) or any(
            str(c["component"]) == "hangtag_rfid" for c in comp_rows
        )
        main_group = (
            not_ready_items[0][2]
            if not_ready_items
            else waiting_items[0][2]
            if waiting_items
            else ("RFID" if is_rfid else (breakdown[0]["printerGroup"] if breakdown else "ADTP"))
        )
        main_pics = pics_by_group.get(main_group, [])
        default_order_pic = main_pics[0] if len(main_pics) == 1 else None

        cs_ready = "N" if cs_held_special else "Y"
        is_completed = (
            len(not_ready_items) == 0
            and len(waiting_items) == 0
            and str(orow.get("label_status_raw") or "").lower() != "not ready"
        )

        if days_delta >= 0 or is_completed:
            on_time_count += 1

        printed_prs = qty if is_completed else round((printed_count / max(1, active_comp_count)) * qty)
        status = (
            "Selesai" if is_completed
            else "Hambatan CS" if cs_held_special
            else "Proses Cetak" if printed_count > 0
            else "Antre"
        )

        if not is_completed:
            if urgency in ("lewat-podd", "kritis"):
                urgent_count += 1
                urgent_prs += max(0, qty - printed_prs)
            if cs_held_special:
                cs_blocked_count += 1
                cs_blocked_prs += max(0, qty - printed_prs)

        # Section 1.4: Keep raw buyer in parser; display formatting handled in UI layer
        ship_to = _txt(orow.get("ship_to"))
        cust = _txt(orow.get("customer"))
        buyer = f"{ship_to} ({cust})" if ship_to and cust else (cust or ship_to or "Buyer Umum")
        model = _txt(orow.get("model"))
        article = _txt(orow.get("article"))
        not_ready_summary = " · ".join(f"{c} {code}" for c, code, _ in not_ready_items[:3])

        raw_podd_ts = orow["podd"] if pd.notna(orow["podd"]) else priority_ts
        orders_out.append({
            "id": f"py-{row_idx}-{po_no}",
            "poNumber": po_no,
            "soNumber": so,
            "line": _txt(orow.get("line")),
            "modelName": model,
            "articleNo": article,
            "buyer": buyer,
            "gpsCustNo": _txt(orow.get("gps_cust_no")),
            "siCode": _txt(orow.get("si")),
            "styleCode": article or "-",
            "labelType": f"Belum Print: {not_ready_summary}" if not_ready_summary else "Label Lengkap",
            "printerGroup": main_group,
            "qtyPrs": qty,
            "printedPrs": printed_prs,
            "poddDate": _iso_str(priority_ts),
            "rawPoddDate": _iso_str(raw_podd_ts),
            "lpdDate": _iso_str(lpd_ts),
            "priorityDate": _iso_str(priority_ts),
            "psddDate": _iso_str(orow.get("psdd")),
            "cuttingDate": _iso_str(orow.get("cutting")),
            "assemblyDate": _iso_str(orow.get("assembly")),
            "rfidType": "RFID" if is_rfid else "Non-RFID",
            "deadlineLabelDate": _iso_str(lpd_ts),
            "daysDelta": days_delta,
            "urgency": urgency,
            "csReady": cs_ready,
            "isSpecialLabel": any(str(c["component"]) in ("special_label", "special_supplier", "hangtag_rfid") for c in comp_rows),
            "materialCode": "MAT-RFD-U9" if main_group == "RFID" else "MAT-SAT-32W" if main_group == "Snap 700" else "MAT-TAF-25W" if main_group == "Snap 500" else "MAT-RBN-110",
            "assignedPicId": default_order_pic,
            "status": status,
            "notes": _txt(orow.get("label_status_raw")),
            "labelBreakdown": breakdown,
        })

    # Post-tracking daily output reduces group queue FIFO
    if tracking_date is not None and len(out_df):
        post_out = out_df[out_df["date"] > pd.Timestamp(tracking_date).normalize()]
        for _, drow in post_out.iterrows():
            grp = str(drow.get("printer_group") or _infer_printer_group(str(drow.get("printer", ""))))
            if grp in group_queues:
                group_queues[grp] = max(0, group_queues[grp] - int(drow.get("output") or 0))

    # Printer group summaries
    group_specs = [
        ("ADTP", "ADTP", "bg-group-adtp", "#1D4ED8", GROUP_DEFAULT_DAILY_CAPACITY["ADTP"]),
        ("Snap 700", "Snap 700", "bg-group-snap700", "#D97706", GROUP_DEFAULT_DAILY_CAPACITY["Snap 700"]),
        ("Snap 500", "Snap 500", "bg-group-snap500", "#0B5D57", GROUP_DEFAULT_DAILY_CAPACITY["Snap 500"]),
        ("RFID", "RFID", "bg-group-rfid", "#BE185D", GROUP_DEFAULT_DAILY_CAPACITY["RFID"]),
    ]
    printer_groups = []
    for gid, name, color_cls, hex_c, default_cap in group_specs:
        matching_pr = [p for p in pic_list if p["primaryGroup"] == gid]
        cap = sum(p["dailyTargetPrs"] for p in matching_pr) or default_cap
        q_prs = int(group_queues.get(gid, 0))
        printer_groups.append({
            "id": gid,
            "name": name,
            "machinesActive": len(matching_pr) or 1,
            "machinesTotal": len(matching_pr) or 1,
            "dailyCapacityPrs": cap,
            "queuePrs": q_prs,
            "queueDays": 0 if q_prs == 0 else max(1, round(q_prs / cap)),
            "colorClass": color_cls,
            "hexColor": hex_c,
        })

    # Section 9: Adjust current material stock with post-report output proportionally by Qty Not printed
    post_mat_out = {"ADTP": 0, "Snap 700": 0, "Snap 500": 0, "RFID": 0}
    if tracking_date is not None and len(out_df):
        for _, drow in out_df[out_df["date"] > pd.Timestamp(tracking_date).normalize()].iterrows():
            grp = str(drow.get("printer_group") or _infer_printer_group(str(drow.get("printer", ""))))
            if grp in post_mat_out:
                post_mat_out[grp] += int(drow.get("output") or 0)

    grp_not_printed_total = {}
    for _, mrow in ms_df.iterrows():
        grp = str(mrow.get("printer_group") or "ADTP")
        if grp != "UNMAPPED":
            grp_not_printed_total[grp] = grp_not_printed_total.get(grp, 0) + max(0, int(mrow.get("not_printed") or 0))

    materials = []
    for _, mrow in ms_df.iterrows():
        stock_qty = int(mrow.get("stock") or 0)
        not_printed = max(0, int(mrow.get("not_printed") or 0))
        grp = str(mrow.get("printer_group") or "ADTP")
        if grp == "UNMAPPED":
            grp = "Semua"
        elif post_mat_out.get(grp, 0) > 0 and grp_not_printed_total.get(grp, 0) > 0 and not_printed > 0:
            stock_qty = max(0, round(stock_qty - post_mat_out[grp] * (not_printed / grp_not_printed_total[grp])))

        daily_burn = max(1, round(not_printed / 14)) if not_printed > 0 else 1000
        days_rem = round(stock_qty / max(1, daily_burn), 1)
        materials.append({
            "code": str(mrow["material_code"]),
            "name": _txt(mrow.get("material_name")) or str(mrow["material_code"]),
            "category": "RFID Inlay" if grp == "RFID" else "Woven & Satin" if grp in ("Snap 700", "Snap 500") else "Ribbon",
            "printerGroup": grp,
            "stockQty": stock_qty,
            "unit": "prs",
            "dailyBurn": daily_burn,
            "daysRemaining": days_rem,
            "restockRequested": False,
        })

    on_time_pct = round((on_time_count / max(1, len(orders_out))) * 100)
    golden = compute_golden_metrics(orders_df, labels_df, cancel_df, out_df, ms_df)
    return {
        "generatedAt": datetime.datetime.now().isoformat(),
        "orders": orders_out,
        "printerGroups": printer_groups,
        "dailyOutputs": daily_outputs,
        "materials": materials,
        "pics": pic_list,
        "adjustments": {
            "resolvedUrgentCount": 0,
            "resolvedUrgentPrs": 0,
            "resolvedCsCount": 0,
            "resolvedCsPrs": 0,
            "addedTodayOutputPrs": daily_outputs[-1]["outputPrs"] if daily_outputs else 0,
            "trackingDateLabel": _short_date_id(today),
            "trackingDaysOld": 0,
            "isDataStale": False,
            "onTimePoddPct": on_time_pct,
            "activeTrackingRows": len(orders_out),
            "hasUploadedLiveTracking": True,
        },
        "validationIssues": issues,
        "summary": {
            "orders": len(orders_out),
            "cancelledExcluded": len(cancel_sos),
            "urgentCount": urgent_count,
            "urgentPrs": urgent_prs,
            "csBlockedCount": cs_blocked_count,
            "csBlockedPrs": cs_blocked_prs,
            "golden": golden,
        },
    }


# ============================================================== SUPABASE SYNC
def upsert_bundle_to_supabase(bundle: dict):
    import requests
    try:
        from dotenv import load_dotenv
        load_dotenv()
    except Exception:
        pass

    url = (os.getenv("VITE_SUPABASE_URL") or os.getenv("SUPABASE_URL") or "").strip().rstrip("/")
    key = (
        os.getenv("SUPABASE_SERVICE_ROLE_KEY")
        or os.getenv("VITE_SUPABASE_PUBLISHABLE_KEY")
        or os.getenv("VITE_SUPABASE_ANON_KEY")
        or ""
    ).strip()
    if not url or not key:
        raise RuntimeError("Set VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or VITE_SUPABASE_PUBLISHABLE_KEY) in environment/.env.")

    headers = {
        "apikey": key,
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
        "Prefer": "resolution=merge-duplicates",
    }

    requests.delete(f"{url}/rest/v1/tracking_orders?id=neq.__never__", headers=headers, timeout=30).raise_for_status()
    orders_db = [
        {
            "id": o["id"], "po_number": o["poNumber"], "so_number": o["soNumber"], "line": o["line"],
            "model_name": o["modelName"], "article_no": o["articleNo"], "buyer": o["buyer"],
            "style_code": o["styleCode"], "label_type": o["labelType"], "printer_group": o["printerGroup"],
            "qty_prs": o["qtyPrs"], "printed_prs": o["printedPrs"], "podd_date": o["poddDate"],
            "lpd_date": o["lpdDate"], "psdd_date": o["psddDate"], "rfid_type": o["rfidType"],
            "deadline_label_date": o["deadlineLabelDate"], "days_delta": o["daysDelta"],
            "urgency": o["urgency"], "cs_ready": o["csReady"], "is_special_label": o["isSpecialLabel"],
            "material_code": o["materialCode"], "assigned_pic_id": o["assignedPicId"],
            "status": o["status"], "notes": o["notes"], "label_breakdown": o["labelBreakdown"],
        }
        for o in bundle["orders"]
    ]
    for i in range(0, len(orders_db), 500):
        requests.post(f"{url}/rest/v1/tracking_orders", headers=headers, json=orders_db[i:i + 500], timeout=60).raise_for_status()

    if bundle["printerGroups"]:
        pg_db = [
            {
                "id": g["id"], "name": g["name"], "machines_active": g["machinesActive"],
                "machines_total": g["machinesTotal"], "daily_capacity_prs": g["dailyCapacityPrs"],
                "queue_prs": g["queuePrs"], "queue_days": g["queueDays"],
                "color_class": g["colorClass"], "hex_color": g["hexColor"],
            }
            for g in bundle["printerGroups"]
        ]
        requests.post(f"{url}/rest/v1/printer_groups", headers=headers, json=pg_db, timeout=30).raise_for_status()

    if bundle["dailyOutputs"]:
        do_db = [
            {
                "iso_date": d["isoDate"], "date_label": d["dateLabel"], "output_prs": d["outputPrs"],
                "target_prs": d["targetPrs"], "is_partial": bool(d.get("isPartial", False)),
                "downtime_minutes": d["downtimeMinutes"], "note": d["note"],
                "by_group": d["byGroup"], "by_pic": d["byPic"],
                "loss_reasons_by_group": d["lossReasonsByGroup"], "loss_reasons_by_pic": d["lossReasonsByPic"],
            }
            for d in bundle["dailyOutputs"]
        ]
        requests.post(f"{url}/rest/v1/daily_outputs", headers=headers, json=do_db, timeout=30).raise_for_status()

    if bundle["materials"]:
        ms_db = [
            {
                "code": m["code"], "name": m["name"], "category": m["category"],
                "printer_group": m["printerGroup"], "stock_qty": m["stockQty"], "unit": m["unit"],
                "daily_burn": m["dailyBurn"], "days_remaining": m["daysRemaining"],
                "restock_requested": m["restockRequested"],
            }
            for m in bundle["materials"]
        ]
        requests.post(f"{url}/rest/v1/material_stocks", headers=headers, json=ms_db, timeout=30).raise_for_status()

    if bundle["pics"]:
        pic_db = [
            {
                "id": p["id"], "name": p["name"], "shift": p["shift"], "primary_group": p["primaryGroup"],
                "machine_code": p["machineCode"], "daily_target_prs": p["dailyTargetPrs"],
                "today_output_prs": p["todayOutputPrs"], "efficiency_pct": p["efficiencyPct"],
            }
            for p in bundle["pics"]
        ]
        requests.post(f"{url}/rest/v1/pic_operators", headers=headers, json=pic_db, timeout=30).raise_for_status()

    requests.post(
        f"{url}/rest/v1/dashboard_settings",
        headers=headers,
        json={"id": "default", "adjustments": bundle["adjustments"]},
        timeout=30,
    ).raise_for_status()


# ============================================================== RUN
def run(tracking, daily, printer, outdir, push_supabase=False, priority_date_field="podd"):
    outdir = Path(outdir)
    outdir.mkdir(parents=True, exist_ok=True)
    orders, labels, cancel = parse_tracking(tracking, priority_date_field=priority_date_field)
    out, _reasons = parse_daily_output(daily)
    pr, ms, sp = parse_printer_file(printer)
    issues = validate(orders, labels, cancel, out, pr, ms)

    for name, df in dict(
        orders=orders, labels=labels, cancel=cancel, daily_output=out,
        printers=pr, material_stock=ms, spare_parts=sp
    ).items():
        df.to_csv(outdir / f"{name}.csv", index=False)

    bundle = build_dashboard_bundle(orders, labels, cancel, out, pr, ms, issues)
    (outdir / "dashboard_bundle.json").write_text(json.dumps(bundle, indent=2, default=str), encoding="utf-8")

    summary = {
        "rows": {
            "orders": len(orders), "labels": len(labels), "daily_output": len(out),
            "printers": len(pr), "material_stock": len(ms), "spare_parts": len(sp), "cancel": len(cancel),
        },
        "golden": bundle["summary"]["golden"],
        "date_range_output": [str(out["date"].min().date()), str(out["date"].max().date())] if len(out) else [],
        "issues": issues,
    }
    (outdir / "validation_report.json").write_text(json.dumps(summary, indent=2, default=str), encoding="utf-8")

    if push_supabase:
        upsert_bundle_to_supabase(bundle)
        summary["supabase_synced"] = True

    return orders, labels, cancel, out, pr, ms, sp, summary


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description="Label Print Control Python ETL")
    ap.add_argument("--tracking", required=True, help="Path to Label_Tracking_Report_*.xlsx")
    ap.add_argument("--daily", required=True, help="Path to PGD_Daily_Label_Printing_Report_*.xlsx")
    ap.add_argument("--printer", required=True, help="Path to Printer_Material_Spare_Part_Label_Report_*.xlsx")
    ap.add_argument("--out", default="out", help="Output directory")
    ap.add_argument("--priority", default="podd", choices=["podd", "lpd", "cutting", "assembly"], help="Priority date column")
    ap.add_argument("--supabase", action="store_true", help="Push transformed tables directly to Supabase")
    a = ap.parse_args()
    print(json.dumps(run(a.tracking, a.daily, a.printer, a.out, push_supabase=a.supabase, priority_date_field=a.priority)[-1], indent=2, default=str))
