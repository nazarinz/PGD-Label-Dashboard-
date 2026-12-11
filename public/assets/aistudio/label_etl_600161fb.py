"""
Label Print Control - daily upload processing (reference implementation)

Input  : 3 Excel files uploaded every day
  1. Label_Tracking_Report_*.xlsx          -> orders + per-label status
  2. PGD_Daily_Label_Printing_Report_*.xlsx -> daily output per printer (+ per-month detail)
  3. Printer_Material_Spare_Part_Label_Report_*.xlsx -> printer master, material stock, spare parts
Output : clean tables (CSV/JSON) + validation report. Every table has a natural key,
         so re-uploading the same / a newer file is an idempotent upsert.
"""
import re, json, argparse, warnings
from pathlib import Path
import pandas as pd

warnings.filterwarnings("ignore")

# ----------------------------------------------------------------- helpers
def _blank(v):
    return v is None or (isinstance(v, float) and pd.isna(v)) or (isinstance(v, str) and not v.strip())

def _txt(v):
    return None if _blank(v) else re.sub(r"\s+", " ", str(v)).strip()

def _num(v):
    if _blank(v):
        return None
    if isinstance(v, (int, float)):
        return float(v)
    m = re.search(r"-?\d[\d,]*\.?\d*", str(v))
    return float(m.group().replace(",", "")) if m else None

def _is_date(v):
    return isinstance(v, (pd.Timestamp, __import__("datetime").datetime, __import__("datetime").date))

def _norm(s):  # header normaliser: lower, single spaces, no newlines
    return re.sub(r"\s+", " ", str(s)).strip().lower()

# ============================================================ 1. TRACKING
# Label component -> (group header, item sub-header, status/print-date sub-header)
LABEL_COMPONENTS = {
    "size_label":      ("size label", "label item", "print date"),
    "shoebox_label":   ("shoebox label", "label item", "print date / receive date"),
    "hangtag_std":     ("hangtag standard", "hangtag standard", "print date"),
    "hangtag_rfid":    ("hangtag rfid special label inhouse print", "label item", "print date"),
    "special_label":   ("special label inhouse print", "label item", "print date"),
    "special_supplier":("special label order to supplier", "special label order to supplier", "received date"),
}
ORDER_COLS = {  # canonical name -> header in file (row 1)
    "po_no": "po no", "so": "so", "line": "line", "crd": "crd", "model": "model name",
    "article": "article no", "season": "season", "category": "category",
    "customer": "customer name", "ship_to": "ship-to name", "qty": "order quantity",
    "lpd": "lpd", "podd": "po delivery date", "psdd": "psdd", "plan_date": "plan date",
    "segment": "segment", "label_status": "label status", "cs": "cs",
    "vas_shas_order": "vas shas order", "rfid_flag": "remark rfid",
}

def _build_headers(raw):
    """Row 0 = group header, row 1 = sub header (factory 2-row header). Returns {normalised key: col idx}."""
    g, s = raw.iloc[0].tolist(), raw.iloc[1].tolist()
    cols, group = {}, None
    for i, (gv, sv) in enumerate(zip(g, s)):
        if not _blank(gv):
            group = _norm(gv)
            cols.setdefault(group, i)          # single-row columns (e.g. 'po no') & group start
        if not _blank(sv):
            cols[f"{group}|{_norm(sv)}" if group else _norm(sv)] = i
    return cols

def classify_label(item, cell):
    """Turn a messy 'print date' cell into (status, date, raw_text).
    status: no_need | printed | not_ready | not_ordered | wait_cs_data | wait_supplier | check_mm | mixed | unknown
    """
    item_t = _txt(item)
    if item_t and (item_t.upper() in ("NO NEED", "BLANK HT") or item_t.lower().startswith("no special")):
        return "no_need", None, None
    if _blank(cell):
        return ("no_need", None, None) if not item_t else ("unknown", None, None)
    if _is_date(cell):
        return "printed", pd.Timestamp(cell).normalize(), None
    t = _txt(cell)
    tl = t.lower()
    if tl == "no need":
        return "no_need", None, None
    has_date = re.search(r"\d{1,2}/\d{1,2}", t)
    if "not ready" in tl:                      return "not_ready", None, t
    if "not yet order" in tl:                  return "not_ordered", None, t
    if "wait customer" in tl:                  return "wait_cs_data", None, t
    if "eta" in tl or "avery" in tl:           return "wait_supplier", None, t
    if "pp cek" in tl:                         return "check_mm", None, t
    if has_date:                               return "mixed", None, t       # e.g. 'CHANDEAN & CHLCFWI 11/18'
    return "unknown", None, t

def parse_tracking(path):
    raw = pd.read_excel(path, sheet_name="LPD ALL", header=None)
    cols = _build_headers(raw)
    body = raw.iloc[2:].reset_index(drop=True)
    body = body[body[cols["po no"]].notna()].reset_index(drop=True)

    orders = pd.DataFrame({k: body[cols[v]] for k, v in ORDER_COLS.items() if v in cols})
    # CS has a group row 'Remark' style header -> look it up by sub header
    if "cs" not in orders and any(k.endswith("|cs") for k in cols):
        orders["cs"] = body[next(i for k, i in cols.items() if k.endswith("|cs"))]
    for c in ("crd", "lpd", "podd", "psdd", "plan_date"):
        orders[c] = pd.to_datetime(orders[c], errors="coerce").dt.normalize()
    orders["qty"] = pd.to_numeric(orders["qty"], errors="coerce").fillna(0).astype(int)
    for c in ("po_no", "so"):
        orders[c] = orders[c].astype(str).str.replace(r"\.0$", "", regex=True)
    orders["cs"] = orders["cs"].map(_txt)
    orders["label_status_raw"] = orders["label_status"].map(lambda v: pd.Timestamp(v).strftime("%Y-%m-%d") if _is_date(v) else _txt(v))
    orders = orders.drop(columns="label_status")
    orders["order_key"] = orders["so"]

    # per-label long table
    rows = []
    for comp, (grp, item_h, stat_h) in LABEL_COMPONENTS.items():
        ic, sc = cols.get(f"{grp}|{item_h}"), cols.get(f"{grp}|{stat_h}")
        if ic is None or sc is None:
            raise ValueError(f"Header '{grp}' / '{item_h}' / '{stat_h}' tidak ditemukan - format file berubah?")
        for so, item, cell in zip(orders["so"], body[ic], body[sc]):
            st, dt, rawt = classify_label(item, cell)
            if st == "no_need":
                continue
            rows.append((so, comp, _txt(item), st, dt, rawt))
    sc = cols["shipping mark"]            # single column: NO NEED / Not ready / date
    for so, cell in zip(orders["so"], body[sc]):
        st, dt, rawt = classify_label("SHIPPING MARK", cell)
        if st != "no_need":
            rows.append((so, "shipping_mark", "SHIPPING MARK", st, dt, rawt))
    labels = pd.DataFrame(rows, columns=["so", "component", "item", "status", "print_date", "raw_text"])
    labels["label_key"] = labels["so"] + "|" + labels["component"]

    # cancel / re-route sheet -> SO list to exclude from backlog
    cancel = pd.DataFrame(columns=["so"])
    try:
        c = pd.read_excel(path, sheet_name="CANCEL&RE-ROUTE", header=None)
        hdr = c.iloc[1].map(lambda v: _norm(v) if not _blank(v) else "")
        so_col = hdr[hdr == "so"].index[0]
        cancel = pd.DataFrame({"so": c.iloc[2:, so_col].dropna().astype(str).str.replace(r"\.0$", "", regex=True)})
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

def parse_daily_output(path):
    s = pd.read_excel(path, sheet_name="Summary Output Status")
    s = s[pd.to_datetime(s["Date"], errors="coerce").notna()].copy()
    s["Date"] = pd.to_datetime(s["Date"]).dt.normalize()
    printer_cols = [c for c in s.columns if c not in ("Date", "Remark")]
    long = s.melt(id_vars=["Date", "Remark"], value_vars=printer_cols, var_name="printer_raw", value_name="v")
    long["remark"] = long["Remark"].map(_txt)
    piv = long.pivot_table(index=["Date", "printer_raw"], columns="remark", values="v", aggfunc="first").reset_index()
    piv.columns.name = None
    m = re.compile(r"^(?P<printer>.+?)\s*\((?P<pic>.+)\)$")
    piv["printer"] = piv["printer_raw"].map(lambda x: m.match(x).group("printer").strip() if m.match(x) else x)
    piv["pic"] = piv["printer_raw"].map(lambda x: m.match(x).group("pic").strip() if m.match(x) else None)
    out = pd.DataFrame({
        "date": piv["Date"], "printer": piv["printer"], "pic": piv["pic"],
        "work_hours": piv.get("WH").map(_num) if "WH" in piv else None,
        "overtime_hours": piv.get("OT").map(_num) if "OT" in piv else None,
        "output": piv["Output"].map(_num), "target": piv["Target"].map(_num),
        "reason_loss": piv["Reason Loss"].map(_txt) if "Reason Loss" in piv else None,
        "downtime_min": piv["Reason-Hour"].map(_minutes) if "Reason-Hour" in piv else None,
    })
    out = out[out["output"].notna() | out["target"].notna()].reset_index(drop=True)   # RFID2 empty days etc.
    out["gain_loss"] = out["output"].fillna(0) - out["target"].fillna(0)
    out["output_key"] = out["date"].dt.strftime("%Y-%m-%d") + "|" + out["printer"]

    # reason list + per-hour targets (reference data)
    reasons = pd.read_excel(path, sheet_name="Reason List", header=None)[0].map(_txt).dropna().tolist()
    return out.sort_values(["date", "printer"]).reset_index(drop=True), reasons

# ===================================================== 3. PRINTER / MATERIAL
GROUP_MAP = {"snap 500": "Snap 500", "snap 700": "Snap 700", "snap 700 rfid": "RFID", "adtp 1": "ADTP", "adtp1": "ADTP"}

def parse_printer_file(path):
    pr = pd.read_excel(path, sheet_name="Printer Inhouse")
    pr = pr.iloc[:, :5]
    pr.columns = ["printer", "pic", "status_rent_buy", "capacity_day", "unit"]
    pr = pr.dropna(subset=["printer"])

    ms = pd.read_excel(path, sheet_name="Material Stock")
    ms = ms.rename(columns={"Material Stock": "material_code", "Material Name": "material_name", "For Printer": "for_printer",
                            "Kit": "kit", "Qty (prs)/Kit": "qty_per_kit", "Actual Stock": "stock",
                            "Qty Not printed (Actual Orders prs)": "not_printed", "Gap": "gap", "Remark": "remark"})
    ms = ms.dropna(subset=["material_code"]).drop(columns=["No."], errors="ignore")
    ms["printer_group"] = ms["for_printer"].map(lambda v: GROUP_MAP.get(_norm(v), "UNMAPPED"))
    for c in ("kit", "qty_per_kit", "stock", "not_printed", "gap"):
        ms[c] = pd.to_numeric(ms[c], errors="coerce")
    ms["remark"] = ms["remark"].map(_txt)

    sp = pd.read_excel(path, sheet_name="Spare Part")
    sp = sp.rename(columns={"Spare Part": "spare_part", "Qty": "qty", "Item Code": "item_code", "Order Date": "order_date",
                            "ETA": "eta", "Printer": "printer_group", "Start Date": "start_date", "End Date": "end_date", "T2": "supplier"})
    sp = sp.dropna(subset=["spare_part"])
    return pr, ms, sp

# ======================================================== VALIDATION
def validate(orders, labels, cancel, out, pr, ms):
    issues = []
    def add(level, msg): issues.append({"level": level, "message": msg})
    if orders["order_key"].duplicated().any():
        add("error", f"{int(orders['order_key'].duplicated().sum())} SO duplikat di Tracking Report")
    for c in ("crd", "podd"):
        n = int(orders[c].isna().sum())
        if n: add("warning", f"{n} baris tanpa tanggal {c.upper()}")
    if (labels["status"] == "unknown").any():
        add("warning", f"{int((labels['status']=='unknown').sum())} sel label tidak dikenali (cek kolom raw_text)")
    n = int(labels["status"].eq("mixed").sum())
    if n: add("info", f"{n} sel berisi beberapa item + tanggal (status 'mixed') - perlu aturan bisnis")
    miss = set(cancel["so"]) - set(orders["so"])
    add("info", f"{len(cancel)} SO di sheet CANCEL&RE-ROUTE ({len(set(cancel['so']) & set(orders['so']))} masih ada di LPD ALL)")
    if (ms["printer_group"] == "UNMAPPED").any():
        add("warning", "Ada 'For Printer' di Material Stock yang belum dipetakan ke grup printer")
    chk = (ms["kit"] * ms["qty_per_kit"] - ms["stock"]).abs() > 1
    if chk.any(): add("warning", f"{int(chk.sum())} baris Material Stock: Kit x Qty/Kit != Actual Stock")
    chk = (ms["stock"] - ms["not_printed"] - ms["gap"]).abs() > 1
    if chk.any(): add("warning", f"{int(chk.sum())} baris Material Stock: Gap != Stock - Not printed")
    # freshness: the 3 files should describe (roughly) the same day
    as_of_tracking = labels.loc[labels["status"] == "printed", "print_date"].max()
    as_of_daily = out["date"].max()
    if pd.notna(as_of_tracking) and as_of_daily < as_of_tracking - pd.Timedelta(days=3):
        add("warning", f"Output harian berakhir {as_of_daily.date()} sedangkan Tracking Report s/d {as_of_tracking.date()} "
                       f"- 'Output Kemarin' & estimasi clearance akan memakai data usang")
    # printer names in daily output vs printer master (match via PIC, names differ between files)
    pics_master = set(pr["pic"].str.lower())
    pics_daily = set(out["pic"].dropna().str.lower())
    if pics_daily - pics_master:
        add("info", f"PIC di output harian yang tidak ada di master printer: {sorted(pics_daily - pics_master)} (butuh tabel alias printer)")
    return issues

# ============================================================== RUN
def run(tracking, daily, printer, outdir):
    outdir = Path(outdir); outdir.mkdir(parents=True, exist_ok=True)
    orders, labels, cancel = parse_tracking(tracking)
    out, reasons = parse_daily_output(daily)
    pr, ms, sp = parse_printer_file(printer)
    issues = validate(orders, labels, cancel, out, pr, ms)
    for name, df in dict(orders=orders, labels=labels, cancel=cancel, daily_output=out, printers=pr, material_stock=ms, spare_parts=sp).items():
        df.to_csv(outdir / f"{name}.csv", index=False)
    summary = {"rows": {"orders": len(orders), "labels": len(labels), "daily_output": len(out), "printers": len(pr),
                        "material_stock": len(ms), "spare_parts": len(sp), "cancel": len(cancel)},
               "date_range_output": [str(out["date"].min().date()), str(out["date"].max().date())], "issues": issues}
    (outdir / "validation_report.json").write_text(json.dumps(summary, indent=2, default=str), encoding="utf-8")
    return orders, labels, cancel, out, pr, ms, sp, summary

if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--tracking", required=True); ap.add_argument("--daily", required=True)
    ap.add_argument("--printer", required=True); ap.add_argument("--out", default="out")
    a = ap.parse_args()
    print(json.dumps(run(a.tracking, a.daily, a.printer, a.out)[-1], indent=2, default=str))
