# PGD Label Dashboard — email dan pemulihan data

## Login via Email dan Reset Password

1. Gunakan akun [Brevo Free](https://www.brevo.com/pricing/) yang diizinkan perusahaan. Pastikan layanan transactional email aktif. Gunakan alamat pengirim yang dikelola tim.
2. Di Settings → Senders, Domains & Dedicated IPs, tambahkan domain dan verifikasi sender. Minta IT memasang record DNS yang diminta Brevo (Brevo code, DKIM dan DMARC). Jangan menggandakan record DMARC atau mengganti kebijakan perusahaan tanpa persetujuan IT.
3. Di Settings → SMTP & API → SMTP, salin Login dan buat SMTP key khusus PGD. Simpan di password manager yang disetujui. Jangan masukkan key ke source, chat, Vite, atau GitHub.
4. Di Supabase → Authentication → SMTP Settings aktifkan custom SMTP. Isi sender email terverifikasi, sender name PGD Label Dashboard, host smtp-relay.brevo.com, port 587, username dari Login, password dari SMTP key. Simpan. Matikan link tracking untuk email autentikasi jika aktif.
5. Di Authentication → URL Configuration periksa Site URL dan allowlist redirect untuk https://pgd-label-dashboard.vercel.app/ . Pertahankan URL sah lainnya. Periksa juga rate limit Supabase Auth.
6. Undang satu PIC melalui User Management. Uji Login via Email di perangkat yang akan membuka tautan, Set Password, logout, login ulang dan Reset Password. Periksa role dan grup. Lihat Brevo Transactional Logs dan Supabase Auth Logs jika gagal. Jangan memberikan akses admin Supabase ke staf untuk menerima email.

Dokumentasi [SMTP Brevo](https://help.brevo.com/hc/en-us/articles/7924908994450-Send-transactional-emails-using-Brevo-SMTP) dan [Supabase](https://supabase.com/docs/guides/auth/auth-smtp).

## Pemeriksaan backup oleh admin database

Cron pgd-daily-recovery-wib berjalan pukul 16.00 GMT atau 23.00 WIB. Hanya 14 tanggal backup terbaru di pgd_recovery.daily disimpan. Backup pada tanggal WIB yang sama diperbarui. Riwayat versi import terpisah. Pantau kapasitas database terutama jika audit bertambah.

```sql
select day_wib, saved_at, revision, jsonb_array_length(payload->'orders') orders
from pgd_recovery.daily order by day_wib desc;
select d.start_time,d.end_time,d.status,d.return_message from cron.job_run_details d
join cron.job j using(jobid) where j.jobname='pgd-daily-recovery-wib'
order by d.start_time desc limit 10;
```

Jika jadwal gagal, periksa ruang penyimpanan, status proyek dan log. Untuk menyalin snapshot terakhir ke tabel sementara dalam satu sesi tanpa menimpa produksi:

```sql
begin;
create temp table recovery_check on commit drop as
select * from pgd_recovery.daily order by day_wib desc limit 1;
select day_wib,revision,jsonb_array_length(payload->'orders') orders,
jsonb_array_length(payload->'dailyOutputs') days,jsonb_array_length(audit) events
from recovery_check;
rollback;
```

Untuk pemulihan operasional, pilih tanggal yang benar, validasi di lingkungan terisolasi, dan cadangkan kondisi terbaru sebelum menerapkan perubahan yang disetujui. Jangan memulihkan role atau undangan lama secara otomatis. Backup ini mencakup snapshot operasional, anggota, undangan dan audit. Tidak mencakup kredensial Auth, Storage, skema atau seluruh proyek. Simpan juga [backup eksternal](https://supabase.com/docs/guides/platform/backups) terenkripsi di lokasi yang disetujui IT. Jangan commit data produksi.
