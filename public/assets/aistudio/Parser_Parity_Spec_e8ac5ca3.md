# Spesifikasi Parser: menjaga Python ETL dan parser browser tetap sama

Untuk `etl/label_etl.py` dan `src/utils/trackingParser.ts`. Aturan di sini sudah teruji pada implementasi referensi (Python, project Label Print Control) dengan dataset dummy dan file asli.
Angka acuannya ada di `golden_vectors.json`.

## 1. Cara menjaga dua parser tetap sinkron
1. **Satu sumber aturan.** Aturan di dokumen ini adalah acuan. Ubah aturan di sini dulu, lalu perbarui Python dan TypeScript.
2. **Uji paritas.** Jalankan kedua parser pada file dummy yang sama, bandingkan dengan `golden_vectors.json` (bagian `golden`). Selisih satu prs pun berarti ada aturan yang berbeda.
3. **Vektor klasifikasi** (`classification_vectors`, 18 kasus) dijalankan sebagai unit test di dua bahasa.
4. Jangan menaruh aturan bisnis di lapisan tampilan. Format buyer (mis. penggantian nama customer) cukup di lapisan tampilan, bukan di parser.

## 2. Membaca header Label Tracking Report (`LPD ALL`)
| Aturan | Rincian |
|---|---|
| Header 2 baris, sebagian merged | Sel merged hanya menyimpan nilai di sel kiri atas. Jangan mengandalkan huruf kolom |
| Cari kolom lewat **teks header baris 1** | `PO No`, `SO`, `Line`, `Model Name`, `Customer Name`, `Order Quantity`, `LPD`, `PO Delivery Date`, `Cutting`, `Assembly Date` |
| Kelompok label | Item di kolom header (`Size label`, `Shoebox label`, `Hangtag Standard`, `Special label inhouse print`), **tanggal print di kolom tepat di kanannya** |
| Hangtag RFID | Teks header **diawali** `Hangtag RFID` (ada baris baru di dalam sel), cocokkan dengan `startsWith`, bukan sama persis |
| CS | Cari teks `CS` di **header baris 2** |
| Data mulai | Baris ke-3 |
| Kolom SO | Di extract PODD namanya `New SO FVB`. Di tracking namanya `SO` |
| Hapus baris tanpa `PO No` | |

Indeks kolom (basis 0) pada dataset dummy ada di `golden_vectors.json` bagian `header_anchors_zero_based_index`. Gunakan hanya untuk menguji, jangan di-hardcode.

## 3. Klasifikasi sel print date (`classify_label` / `classifyLabelCell`)
**Urutan pengecekan menentukan hasil.** Terapkan persis seperti ini:

| # | Kondisi | Kode |
|---|---|---|
| 1 | Item kosong atau `NO NEED` | `N` (tidak perlu) |
| 2 | Sel berisi **tanggal** (tipe tanggal Excel) | `D` (sudah diprint) |
| 3 | Teks mengandung `pakai so lama` (tanpa membedakan huruf besar kecil) | `N` |
| 4 | Teks mengandung `not ready` | `P` (antre print) |
| 5 | Teks mengandung `not yet order`, `wait`, `eta`, atau `unconfirmed` | `B` (menunggu) |
| 6 | Teks mengandung pola tanggal `m/d` (mis. `12/03`) | `D` |
| 7 | Selain itu (termasuk kosong atau `null` dengan item terisi) | `P` |

Alasan urutan: `12/03/2026, Not ready` dan `CBSSFW-UK Not ready, COSS-UK 12/03` harus menjadi `P` (langkah 4 sebelum langkah 6),
sedangkan `CHANDEAN & CHLCFWI 12/03` menjadi `D`. Teks `wait customer release data` menjadi `B`.

## 4. Pemetaan ke grup printer
**Tentukan grup dari kelompok label (kolom asal), bukan dari nama item.**

| Kelompok | Grup |
|---|---|
| Size label | Snap 500 |
| Shoebox label | ADTP |
| Hangtag Standard | Snap 700 |
| Hangtag RFID | RFID |
| Special label inhouse | ADTP |

Risiko menebak dari nama item: `HSD2` (Hangtag Standard, Snap 700) dan `HSD2ERF` (RFID) sama-sama diawali `HSD2`.
Jika `_infer_printer_group` / `inferPrinterGroup` tetap dipakai, jadikan hanya sebagai cadangan.

## 5. Aturan CS (special label saja)
- `CS = N` dan status `P` → **tertahan (`A`)**, tidak dijadwalkan, ditandai perlu dikejar.
- `CS = Y` atau **kosong** → boleh print.
- CS tidak berlaku untuk kelompok label lain.

## 6. Tanggal dan prioritas
- `LPD ≤ PODD`. Tanggal prioritas bisa `PODD` (default), `LPD`, `Cutting`, atau `Assembly`. Jika kosong atau bukan tanggal valid (mis. teks `11/24ok`), **pakai PODD**.
- Tanggal Excel di JavaScript: pakai komponen **UTC** dan geser +12 jam sebelum mengambil tanggal, agar tidak mundur sehari karena zona waktu.
- `PO No` dan `SO` simpan sebagai **teks**. Jangan diubah menjadi angka desimal atau notasi ilmiah (ada nilai 10 digit).

## 7. Antrean, jadwal, dan satuan
- Semua dalam **prs**. Output Snap 500 di report dalam **pcs**: bagi 2. Kapasitas Snap 500 = 27.500 prs/hari (55.000 pcs).
- Antrean = jumlah `P`, dikelompokkan per grup, kelompok label, item, tanggal prioritas. Urut tanggal prioritas lalu qty terbesar.
- **Output setelah tanggal tracking mengurangi antrean** (FIFO menurut urutan di atas). Output pada atau sebelum tanggal tracking diabaikan.
- Hari kerja Senin sampai Jumat, kurangi hari libur. Batas "harus beres" = tanggal dikurangi buffer hari kerja (default 2).
- Status: `Lewat` (tanggal < hari ini), `Terlambat` (selesai > batas), `Mepet` (≤ 7 hari), `Aman`.

## 8. Output harian (`Summary Output Status`)
- Kolom printer berformat `Nama printer (PIC)`, ambil PIC dari teks dalam kurung.
- Satu hari = 6 baris `Remark`: `WH`, `Output`, `Target`, `Gain/Loss`, `Reason Loss`, `Reason-Hour`.
- Simpan unik per **(tanggal, PIC)** dengan upsert, agar unggah ulang tidak menggandakan data.
- Abaikan sel output kosong.

## 9. Material (`Material Stock`)
- Baca kolom berdasarkan **nama header**: `Material Stock`, `Material Name`, `For Printer`, `Kit`, `Qty (prs)/Kit`, `Actual Stock`, `Qty Not printed (Actual Orders prs)`, `Gap`, `Remark`.
- `For Printer` → grup: `Snap 500`, `Snap 700`, `Snap 700 RFID` (RFID), `ADTP 1` (ADTP).
- Stok sekarang = stok laporan − output setelah tanggal laporan, dibagi ke material satu grup sesuai porsi `Qty Not printed`.

## 10. Daftar periksa sebelum menganggap parser selesai
- [ ] Semua 18 vektor klasifikasi lolos di Python **dan** TypeScript
- [ ] `lines`, `qty_total`, `distinct_po` sama dengan golden
- [ ] `pending_prs_by_group_priority_podd` sama untuk 4 grup (P, B, A)
- [ ] `pending_P_prs_by_group_priority_lpd` sama saat prioritas diganti ke LPD
- [ ] Total output per grup dan output hari pertama per PIC sama (Snap 500 sudah dibagi 2)
- [ ] 11 material, jumlah yang kurang = 6
- [ ] Unggah dua kali file yang sama tidak mengubah angka (idempoten)
- [ ] Mengganti urutan sheet atau menambah kolom di ujung tidak merusak hasil
- [ ] File dengan kolom hilang menghasilkan pesan galat yang menyebut nama kolomnya

## 11. Prompt untuk AI builder Anda
> Parser Python (`etl/label_etl.py`) dan TypeScript (`src/utils/trackingParser.ts`) harus identik. Ikuti `Parser_Parity_Spec.md` persis, terutama urutan aturan klasifikasi di bagian 3
> dan pemetaan grup dari kolom asal di bagian 4. Buat unit test yang menjalankan 18 `classification_vectors` di `golden_vectors.json` pada kedua bahasa,
> lalu uji paritas yang membaca file dummy dan membandingkan hasil dengan bagian `golden`. Laporkan setiap selisih angka beserta aturan yang menyebabkannya.
