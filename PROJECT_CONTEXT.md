# Konteks proyek DocuFill

## 1. Ringkasan

DocuFill adalah aplikasi internal untuk mengisi dokumen perusahaan dari formulir. Pengelola mengunggah template dan meninjau pemetaan field, lalu pengguna mengisi data untuk menghasilkan salinan dokumen. Alur utama berbasis Excel, sedangkan backend masih menyediakan jalur DOCX dengan konteks tetap. React, Vite, dan Tailwind membentuk antarmuka, sementara FastAPI menyimpan metadata di SQLite dan file di disk.

## 2. Arsitektur

- Browser memuat hasil build React dari Nginx. Axios memanggil /api secara bawaan. Nginx meneruskan /api dan /health ke FastAPI di backend:8000.
- FastAPI membuka sesi SQLAlchemy per permintaan. openpyxl membaca Excel dan penulis paket XLSX membuat hasil. Jalur Word memakai docxtpl dan python-docx.
- DATA_DIR memuat docufill.db, templates/ untuk sumber, generated/ untuk hasil, dan generated/document-<id>/ untuk foto. Konfigurasi juga membuat attachments/, tetapi alur foto saat ini memakai generated/. ZIP dibuat saat diminta.
- Volume Compose docufill-data menyimpan database dan file. Tema dan wallpaper tersimpan di localStorage browser.

## 3. Peta kode

| File atau folder | Tanggung jawab |
| --- | --- |
| backend/app/main.py | Route, startup, upload, pengaturan, hasil dokumen, folder, email, dan unduhan. Sekitar 1.480 baris. |
| backend/app/spreadsheets.py | Deteksi sheet dan bagian form, field, tabel, dropdown, checkbox, merged cells, generate, dan pembacaan hasil. Lebih dari 2.100 baris. |
| backend/app/spreadsheet_package.py | Menulis salinan paket XLSX dengan perubahan XML terarah, menggeser referensi, dan memeriksa struktur hasil. Sekitar 950 baris. |
| backend/app/config.py, database.py | Environment, direktori data, engine SQLite, dan sesi. |
| backend/app/models.py, schemas.py, seed.py | ORM, definisi Pydantic, dan kategori awal. Banyak route memakai dict dan validasi langsung. |
| frontend/src/main.jsx, index.css, frontend/vite.config.js | Titik masuk React, gaya, dan konfigurasi Vite. Vite memakai plugin React tanpa proxy dev. |
| frontend/src/App.jsx | File sumber frontend terbesar, 3.915 baris atau sekitar 172 KiB. Memuat halaman, dialog, panggilan Axios, dan state katalog, formulir, review, foto, email, tema, serta wallpaper. Navigasi memakai activeSection. |
| frontend/src/components/ | TemplateTabs untuk tab, DocumentTable untuk tabel, Modal untuk dialog dan kontrol form, serta BrandLogo untuk logo. |
| frontend/src/utils/documentHelpers.js | Tanggal, penamaan dokumen, dan pengenalan field pengajuan. |
| backend/tests/, samples/ | Tes backend dan fixture dummy DOCX/XLSX, termasuk workbook kompleks dan merged cells. |
| docker-compose.yml, kedua Dockerfile, frontend/nginx.conf | Build image, jaringan, healthcheck, volume, dan reverse proxy. |

Riwayat 30 commit menunjukkan penambahan alur folder, foto, email, dan salin dokumen (303a3a3), perbaikan preservasi struktur Excel (52f5480), alur upload (3280c52), sintaks frontend (e0400fd), lalu merged cells (24cb0a9).

## 4. Endpoint API

| Method | Path | Fungsi |
| --- | --- | --- |
| GET | /health, /api/health | Status proses API. |
| GET | /api/dashboard | Statistik, dokumen terkini, dan penggunaan template. |
| GET | /api/categories | Daftar kategori dan jumlah template per kategori. |
| GET | /api/templates | Daftar template dan metadata pengaturan form. |
| POST | /api/templates | Upload multipart dan analisis awal XLSX. |
| GET | /api/templates/{template_id}/analysis | Baca analisis XLSX dan konfigurasi form. |
| PATCH | /api/templates/{template_id} | Validasi dan simpan review, field tambahan, opsi, dan field tersembunyi. |
| DELETE | /api/templates/{template_id} | Hapus template. File sumber dihapus bila tidak dirujuk template lain. |
| GET | /api/documents | Daftar dokumen. |
| POST | /api/documents/generate | Buat dokumen XLSX atau DOCX. |
| POST | /api/documents/generate-folder | Buat XLSX dalam alur folder dengan foto opsional. |
| GET | /api/documents/{document_id}/form | Baca nilai dan konfigurasi XLSX untuk edit atau salin. |
| PUT | /api/documents/{document_id} | Perbarui Excel hasil dan metadata dokumen. |
| POST | /api/documents/{document_id}/copy | Buat file XLSX dan catatan baru dari formulir salinan. |
| DELETE | /api/documents/{document_id} | Hapus dokumen dan bersihkan file sesuai referensi. |
| POST | /api/documents/{document_id}/photos | Tambahkan foto pada folder dokumen. |
| GET | /api/documents/{document_id}/photos/{filename} | Ambil foto. |
| GET | /api/documents/{document_id}/folder-preview | Preview nilai XLSX dan foto bila ada, termasuk untuk XLSX biasa. |
| GET | /api/documents/{document_id}/download-folder | Unduh ZIP berisi XLSX dan foto. |
| GET | /api/files/{filename} | Unduh dokumen hasil. |
| GET | /api/email/recipients | Daftar alamat penerima. |
| POST | /api/email/recipients | Tambah alamat penerima. |
| DELETE | /api/email/recipients/{recipient_id} | Hapus alamat penerima. |
| GET | /api/email/templates | Daftar template email. |
| POST | /api/email/templates | Buat template email. |
| PUT | /api/email/templates/{template_id} | Ubah template email. |
| DELETE | /api/email/templates/{template_id} | Hapus template email. |

FastAPI juga menyediakan /docs, /redoc, dan /openapi.json pada akses backend langsung. Nginx mem-proxy jalur /api dan /health.

## 5. Model data dan skema

| Tabel | Data dan relasi |
| --- | --- |
| categories | Divisi bernama unik. Satu kategori punya banyak template. |
| templates | Nama, status, versi, nama file, FK kategori wajib, serta JSON analisis, custom field, opsi, dan field tersembunyi. |
| documents | Nama, status, pembuat, waktu, URL file, folder opsional, dan snapshot nama serta versi template, kategori, dan konfigurasi form. FK template opsional. |
| email_recipients | Daftar alamat unik. |
| email_templates | Subjek, isi, penerima dalam JSON, dan FK opsional ke template dokumen. API membatasi pemetaan ke XLSX dan menolak pemetaan ganda. |

Saat startup, Base.metadata.create_all() membuat tabel yang belum ada. Kode memeriksa kolom lalu menjalankan ALTER TABLE ADD COLUMN untuk kolom tertentu di templates, documents, dan email_templates. Sistem migrasi berversi seperti Alembic belum ada. Seed mengisi Finance, General Affairs, Human Resources, dan IT ketika tabel kategori kosong.

## 6. Alur utama

### Upload dan analisis

1. Browser mengirim multipart dengan file, nama, divisi, deskripsi, dan versi. Backend memeriksa kategori, ukuran, nama, dan ekstensi XLSX atau DOCX.
2. Backend menyalin upload ke file sementara. XLSX dianalisis sebelum dipindah ke templates/ dan hasil analisis disimpan sebagai JSON di SQLite. DOCX diterima tanpa analisis otomatis.
3. Analisis mencari sheet atau bagian Form, label dan sel input, kolom item, tipe input, dropdown dari validasi Excel, serta checkbox yang didukung. XLSX tanpa Form terdeteksi tetap dapat tersimpan.

### Review dan konfigurasi

1. UI menampilkan hasil analisis dan kolom item. Backend dapat menganalisis ulang snapshot versi lama.
2. Pengelola dapat menyesuaikan pemetaan, menyembunyikan field, menambahkan field dengan alamat sel, serta mengatur atau menyalin opsi.
3. PATCH menormalkan konfigurasi dan membuat XLSX validasi sementara. Konfigurasi yang lolos disimpan di SQLite. Proses ini menggunakan template asli sebagai sumber.

### Generate dan penggunaan hasil

1. Browser mengirim nilai field, item berulang, dan custom field. Backend menulis salinan Excel, memakai sel kiri atas untuk merged range, dan dapat menambah baris serta menggeser referensi. Penulis paket juga memeriksa struktur hasil.
2. Backend menyimpan file dan catatan dokumen dengan snapshot konfigurasi. Edit memperbarui hasil yang ada, sedangkan salin membuat file dan catatan baru.
3. Mode folder menyediakan preview, ZIP, dan foto opsional. Backend menerima JPG, PNG, dan WebP hingga 10 foto, 8 MiB per foto, dan 30 MiB total. UI dapat membuka draft Gmail. Lampiran dan pengiriman dilakukan manual.
4. Jalur DOCX memakai konteks reimbursement tetap melalui docxtpl dan membuat dokumen sederhana via python-docx ketika template hilang atau render gagal.

API antara lain memakai 404 untuk referensi hilang, 413 untuk batas ukuran, 415 untuk tipe yang tidak didukung, dan 422 untuk input atau workbook yang gagal divalidasi. Kegagalan simpan foto pada pembuatan folder dicatat ke stdout dan memicu upaya membersihkan file serta catatan yang telah terbuat. UI menampilkan status dan pesan kesalahan dari aksi terkait.

## 7. Konfigurasi

| Variabel | Fungsi dan cara diteruskan | Bawaan | Wajib diisi |
| --- | --- | --- | --- |
| DATA_DIR | Backend membaca environment proses. Compose meneruskan nilai yang sama untuk environment dan tujuan mount. Path relatif lokal dihitung dari akar repo. | Lokal data/ di akar repo. Docker /data. | Tidak |
| CORS_ORIGINS | Daftar origin dipisah koma dan diteruskan Compose ke backend. | * | Tidak |
| MAX_UPLOAD_MB | Batas satu file template dalam MiB. Compose meneruskannya ke backend. Nilai harus bilangan bulat positif. | 10 | Tidak |
| VITE_API_URL | URL dasar API di browser. Compose meneruskan build arg dan Dockerfile memasangnya sebagai environment Vite. | /api | Tidak |
| APP_BIND_ADDRESS | Alamat bind frontend di host, diinterpolasi Compose. | 127.0.0.1 | Tidak |
| APP_PORT | Port frontend di host, diinterpolasi Compose. | 8080 | Tidak |
| PYTHONUNBUFFERED | Runtime Python mengeluarkan log tanpa buffering. Ditetapkan Dockerfile dan Compose. | 1 di container | Tidak |

.env.example mendokumentasikan enam parameter deployment. Compose dapat memakai nilai interpolasi dari environment shell atau .env di server. Hanya nilai yang dipetakan sebagai environment atau build arg sampai ke container atau tahap build. Backend lokal membaca environment proses dan tidak memuat .env sendiri.

## 8. Menjalankan, membangun, dan menguji

Perintah berikut diverifikasi dari akar repo di PowerShell dengan Python 3.15.2 dan pytest 9.2.0 pada .venv yang sudah tersedia. DATA_DIR sementara memisahkan tes dan pemeriksaan startup dari data lokal.

```powershell
$env:DATA_DIR = Join-Path ([IO.Path]::GetTempPath()) ('docufill-context-' + [guid]::NewGuid())
$env:PYTHONDONTWRITEBYTECODE = '1'
Set-Location backend
..\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Startup terverifikasi. /health dan /api/categories mengembalikan HTTP 200. Untuk tes, jalankan dari backend/ dengan environment sementara di atas.

```powershell
..\.venv\Scripts\python.exe -m pytest -p no:cacheprovider
```

28 tes lulus dalam enam file. Cakupannya meliputi upload, review, struktur dan pengisian XLSX, merged cells, preview, serta pemetaan email. Ada dua peringatan deprekasi on_event. pytest tersedia di lingkungan uji dan tidak tercantum di requirements.txt. Koleksi tes dari akar repo tanpa penyesuaian jalur import gagal karena modul app tidak ditemukan.

Build frontend berhasil di salinan sementara folder frontend/ dengan Node 22.16.0 dan npm 10.9.2. Jalankan dari frontend/ dengan Node 22 dan npm tersedia.

```powershell
npm ci --fetch-retries=0
npm run build
```

Vite menghasilkan dist/. Build mengeluarkan peringatan waktu pemrosesan plugin. Instalasi backend dari awal, server dev Vite, dan runtime Docker belum diverifikasi.

Untuk uji manual dengan stack aktif, unggah samples/sample-reimbursement.xlsx, tinjau form, isi nilai dan item, lalu unduh dan bandingkan dengan template. Ulangi review dengan samples/merged-cells-template.xlsx dan coba mode folder dengan foto dummy.

## 9. Deployment

- Compose membangun backend dari konteks akar repo dengan Python 3.12 slim. FastAPI mendengar di port 8000 internal. Compose menunggu healthcheck backend sebelum menyalakan frontend.
- Frontend dibangun di Node 22 Alpine. Nginx menyajikan hasil build di port 80 container, menangani fallback SPA, dan meneruskan API serta healthcheck. Compose hanya memublikasikan port frontend.
- **DATA_DIR harus sama dengan tujuan mount docufill-data di backend.** SQLite, upload, dokumen hasil, dan foto perlu berada di bawah mount tersebut.
- **MAX_UPLOAD_MB tidak boleh melebihi client_max_body_size.** Sisakan ruang untuk overhead multipart. Nginx membatasi seluruh request ke 11m, sehingga upload banyak foto berpotensi ditolak meski masih di bawah batas backend 30 MiB.
- **VITE_API_URL dibaca saat build.** Perubahan nilainya memerlukan build ulang frontend. Gunakan /api dengan reverse proxy bawaan.
- .dockerignore akar berlaku untuk build backend, dan frontend/.dockerignore berlaku untuk build frontend. Keduanya mengecualikan file environment lokal, node_modules, dan dist serta mengizinkan .env.example. .gitignore akar juga mengecualikan file SQLite dan data/.

## 10. Insiden dan pelajaran

| Insiden | Pelajaran dan kondisi saat ini |
| --- | --- |
| Build frontend gagal karena kurung kurawal di src/App.jsx tidak lengkap. | Perbaikan sintaks terlihat di e0400fd. Build diperlukan setelah perubahan JSX karena kesalahan sintaks memblokir bundling. |
| PATCH /api/templates/{id} pernah gagal dengan HTTP 500 pada merged cells dan pesan AttributeError: 'MergedCell' object attribute 'value' is read-only. | Penulisan harus ke sel kiri atas merged range. Kode kini menormalkan target dan memberi peringatan atas target yang bertabrakan. Tiga tes regresi merged cells lulus, termasuk PATCH. |
| Skema SQLite lama tidak ikut berubah dengan create_all. | Penambahan kolom perlu migrasi eksplisit. Startup sekarang menangani kolom tertentu. Upgrade data produksi belum diverifikasi. |

## 11. Status fitur

| Status | Fitur |
| --- | --- |
| Selesai di kode | Katalog, upload, analisis dan review Excel, custom field, generate, edit dan salin XLSX, dashboard, daftar dokumen, folder, foto, ZIP, preview, template email, dan tema serta wallpaper lokal. |
| Setengah jadi | DOCX dengan konteks tetap dan tanpa form dinamis. Gmail dengan draft dan unduhan serta lampiran dan pengiriman manual. Migrasi startup untuk kolom tertentu. |
| Belum ada di kode | Login, peran admin/pengguna, kontrol akses per dokumen, audit log aktivitas, ekspor PDF, dan tes frontend/browser. |

## 12. Utang teknis dan risiko

1. **Akses aplikasi.** API dan unduhan tidak memeriksa identitas atau hak akses. created_by dapat berasal dari payload atau bawaan. Bind Compose bawaan terbatas ke loopback dan CORS bawaan mengizinkan semua origin. Perlindungan akses di server belum diverifikasi.
2. **Identitas dan konsistensi file.** Upload kedua dengan nama file sama dapat mengganti workbook yang dirujuk catatan lama. File dan SQLite ditulis pada langkah terpisah. Jalur DOCX juga perlu pemeriksaan pengendalian path output.
3. **Upgrade SQLite.** Penyesuaian startup tidak punya versi migrasi. Uji dengan salinan data yang disanitasi untuk memeriksa kompatibilitas skema lama, isi data, dan start berulang.
4. **Batas unggah foto.** Satu request dapat mencapai batas aplikasi 30 MiB, sementara Nginx repo membatasi request ke 11 MiB. Perilaku deployment belum diverifikasi.
5. **Regresi frontend dan workbook.** App.jsx menampung hampir seluruh UI dan state. Modul API dan XLSX juga besar. Tes backend tersedia, sementara pemeriksaan otomatis di browser dan CI belum ada di repo. Kesetiaan output untuk variasi Excel di luar fixture belum diverifikasi.

## 13. Aturan kerja

- Sebelum mengubah kode, baca bagian kode yang terkait dan jelaskan rencanamu secara singkat. Untuk perubahan yang menyentuh banyak file, skema database, atau perilaku API, tunggu persetujuan saya.
- Ubah seminimal mungkin. Jangan merefaktor atau menambah fitur di luar permintaan.
- Jangan mengubah Dockerfile, docker-compose.yml, nginx.conf, dan .env. Kalau perubahan kode memerlukan perubahan di file itu, jangan edit sendiri. Beri tahu saya apa yang harus diubah dan alasannya.
- Setiap environment variable baru: baca lewat config.py, beri nilai bawaan yang aman, perbarui .env.example, dan beri tahu saya supaya .env di server ikut diperbarui.
- Perubahan skema database tidak boleh menghapus data. Data SQLite di server sudah ada dan permanen, jadi siapkan migrasi aman yang berjalan otomatis saat start.
- Template asli tidak boleh diubah. Dokumen dibuat dari salinan.
- Jangan menulis password, token, atau alamat sistem lain di kode. Jangan pernah membaca atau mencetak isi .env.
- Setelah mengubah frontend, jalankan npm run build di folder frontend dan pastikan sukses. Setelah mengubah backend, jalankan tes (pytest) bila ada. Jangan mengklaim sesuatu sudah dites kalau kamu tidak benar-benar menjalankannya. Tulis jujur apa yang belum teruji.
- Gunakan template dummy di folder samples/ untuk pengujian. Jangan memakai dokumen asli perusahaan.
- Pesan commit memakai format "tipe: ringkasan" (feat, fix, build, chore, docs, refactor, test). Satu commit untuk satu perubahan. Jangan commit file .env, rahasia, atau data hasil generate.
- Di akhir setiap tugas, laporkan: file yang diubah, alasan, cara menguji manual, perintah tes, dan hal yang belum teruji. Kalau ada perubahan penting pada arsitektur atau konfigurasi, perbarui PROJECT_CONTEXT.md.

## 14. IT Reporting

- Buka **Templates > Tambah template** dan pilih divisi. Pilih atau tarik satu file XLSX atau DOCX ke kolom file yang sama. Ekstensi menentukan proses analisis dan format hasil. Word dan Excel muncul pada pustaka per divisi yang sama.
- Buka **Documents > Buat dokumen**, pilih divisi dan **Dokumen saja**, lalu pilih salah satu template yang tersedia. Folder dokumen tetap khusus Excel. Master Word lama dengan kategori Troubleshooting, Instalasi, atau Survei muncul di divisi IT.
- Modul UI berada di frontend/src/components/ITReporting.jsx. backend/app/it_reporting.py memiliki route /api/it-reporting dan tabel it_word_masters. Startup membuat tabel baru melalui mekanisme create_all yang sudah tersedia. Master Word dan pemetaan disimpan di SQLite. Hasil render langsung dikirim ke browser.
- backend/app/it_word.py menganalisis placeholder sederhana seperti {{ report_title }} dan blok paragraf {%p for item in findings %} hingga {%p endfor %}. Field dalam blok dapat memakai {{ item.name }} atau {{ loop.index }}. Tag variabel didukung di isi dokumen, header, dan footer. Susun tag perulangan pada paragraf terpisah.
- Setiap slot gambar menerima satu file. Tambahkan slot pada template atau blok berulang seperti attachments untuk beberapa foto. Jenis yang didukung JPG, PNG, dan WebP. Batas 3 MiB per gambar dan 9 MiB total permintaan foto agar ada ruang untuk payload dan multipart di bawah batas Nginx 11 MiB.
- Template dengan macro, tautan eksternal, ekspresi Jinja bebas, dan loop bersarang ditolak. Daftar isi pada contoh Troubleshooting berupa teks statis. Footer memuat field nomor halaman Word.
- Ruang kerja memakai kunci acak yang disimpan di browser. Setiap operasi memfilter master berdasarkan kunci yang di-hash di server. Ini isolasi per profil browser. Penghapusan data situs menghilangkan akses pada profil tersebut. SSO, akses lintas perangkat, peran tim, dan pemulihan akun belum tersedia.
- Tahap awal mencakup pemetaan dan generate Word. PDF dari DOCX, riwayat/draft, dashboard IT, versi master formal, serta preview visual laporan masih terbuka. Template contoh pengguna tidak dimasukkan ke repo.

### Pengujian modul Word

- Jalankan python -m pytest -q -p no:cacheprovider dari backend/ dengan dependensi yang tersedia. Tes Word membuat fixture dummy di memori dan memakai SQLite sementara.
- Jalankan npm run build dan npm run lint dari frontend/.
- Uji manual dengan template dummy. Unggah DOCX, simpan pemetaan, tambahkan dua entri pada blok berulang, pilih foto, lalu unduh hasil Word. Buka profil browser berbeda untuk memeriksa isolasi ruang kerja.
