/**
 * dashboard.js - logika halaman dashboard: cek sesi, routing menu, logout.
 */
(function () {
  "use strict";

  // ---------- Cek sesi ----------
  let currentUser = null;

  async function loadSession() {
    try {
      const res = await fetch("/api/me");
      if (res.status === 401) {
        location.replace("/");
        return false;
      }
      const data = await res.json();
      currentUser = data.user;
      document.getElementById("userName").textContent = currentUser.name;
      document.getElementById("userRole").textContent = currentUser.role || "guru";
      applyRoleRestrictions();
      return true;
    } catch {
      location.replace("/");
      return false;
    }
  }

  // ---------- Tanggal ----------
  document.getElementById("today").textContent = new Date().toLocaleDateString("id-ID", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });

  // ---------- Pembatasan berdasarkan role ----------
  function isAdmin() {
    return !!currentUser && currentUser.role === "administrator";
  }

  // Guru tidak dapat melihat/mengakses menu Pengaturan
  function applyRoleRestrictions() {
    const settingsBtn = document.getElementById("settingsBtn");
    if (settingsBtn) settingsBtn.style.display = isAdmin() ? "" : "none";
  }

  // ---------- Routing menu ----------
  const PAGES = {
    "jurnal": "Jurnal",
    "daftar-hadir": "Daftar Hadir",
    "nilai": "Nilai",
    "foto-kbm": "Foto KBM",
    "guru-wali": "Guru Wali",
    "rekap-siswa": "Rekap Siswa",
    "budaya-positif": "Budaya Positif",
    "unduh-bulanan": "Unduh Bulanan",
    "master-data": "Master Data",
    "pengaturan": "Pengaturan",
  };

  function navigate() {
    const hash = location.hash.replace("#/", "") || "jurnal";
    let page = PAGES[hash] ? hash : "jurnal";

    // Guru tidak boleh mengakses halaman Pengaturan
    if (page === "pengaturan" && !isAdmin()) {
      page = "jurnal";
    }

    document.querySelectorAll(".page").forEach((el) => {
      el.classList.toggle("active", el.id === "page-" + page);
    });
    document.querySelectorAll(".nav a").forEach((a) => {
      a.classList.toggle("active", a.dataset.page === page);
    });

    // Tandai tombol Pengaturan di kanan atas saat halaman itu aktif
    const settingsBtn = document.getElementById("settingsBtn");
    if (settingsBtn) {
      settingsBtn.classList.toggle("active", page === "pengaturan");
    }

    document.getElementById("pageTitle").textContent = PAGES[page];
  }

  window.addEventListener("hashchange", navigate);

  // ---------- Logout ----------
  document.getElementById("logoutBtn").addEventListener("click", async function () {
    try {
      await fetch("/api/logout", { method: "POST" });
    } finally {
      location.replace("/");
    }
  });

  // ---------- Jurnal ----------
  initJurnal();

  // ---------- Master Data: Siswa ----------
  initSiswa();

  function initSiswa() {
    const modal = document.getElementById("siswaModal");
    const openBtn = document.getElementById("btnAddSiswa");
    const closeBtn = document.getElementById("siswaModalClose");
    const cancelBtn = document.getElementById("siswaCancel");
    const form = document.getElementById("siswaForm");
    const formError = document.getElementById("siswaFormError");
    const submitBtn = document.getElementById("siswaSubmit");
    const tbody = document.getElementById("siswaBody");
    const pagination = document.getElementById("siswaPagination");
    const searchField = document.getElementById("siswaSearchField");
    const searchInput = document.getElementById("siswaSearchInput");
    const searchClear = document.getElementById("siswaSearchClear");

    if (!modal || !openBtn || !form) return;

    let editingId = null;
    let siswaRows = [];

    const PAGE_SIZE = 30;
    let currentPage = 1;

    // ---------- Pencarian / filter siswa ----------
    let searchFieldName = "nama";
    let searchTerm = "";

    function fieldValue(r, field) {
      if (field === "tanggal_lahir") {
        return `${r.tanggal_lahir || ""} ${formatTanggal(r.tanggal_lahir)}`.trim();
      }
      return r[field] == null ? "" : String(r[field]);
    }

    function getFilteredRows() {
      const term = searchTerm.trim().toLowerCase();
      if (!term) return siswaRows;
      return siswaRows.filter((r) => fieldValue(r, searchFieldName).toLowerCase().indexOf(term) !== -1);
    }

    if (searchField) {
      searchField.addEventListener("change", function () {
        searchFieldName = searchField.value;
        currentPage = 1;
        renderSiswaPage();
      });
    }
    if (searchInput) {
      searchInput.addEventListener("input", function () {
        searchTerm = searchInput.value;
        currentPage = 1;
        renderSiswaPage();
      });
    }
    if (searchClear) {
      searchClear.addEventListener("click", function () {
        if (searchInput) searchInput.value = "";
        searchTerm = "";
        currentPage = 1;
        renderSiswaPage();
      });
    }

    function openModal(title) {
      modal.querySelector(".modal-header h3").textContent = title;
      modal.classList.add("show");
      modal.setAttribute("aria-hidden", "false");
      setTimeout(() => document.getElementById("s_tahun").focus(), 50);
    }

    openBtn.addEventListener("click", function () {
      editingId = null;
      form.reset();
      clearErrors();
      hideFormError();
      submitBtn.textContent = "Simpan";
      openModal("Tambah Siswa");
    });

    function openEdit(row) {
      editingId = row.id;
      clearErrors();
      hideFormError();
      form.tahun.value = row.tahun;
      form.nis.value = row.nis;
      form.nisn.value = row.nisn;
      form.nama.value = row.nama;
      form.jk.value = row.jk;
      form.kelas.value = row.kelas;
      form.tempat_lahir.value = row.tempat_lahir || "";
      form.tanggal_lahir.value = row.tanggal_lahir || "";
      form.agama.value = row.agama || "";
      form.alamat.value = row.alamat || "";
      form.nama_ayah.value = row.nama_ayah || "";
      form.nama_ibu.value = row.nama_ibu || "";
      submitBtn.textContent = "Simpan Perubahan";
      openModal("Edit Siswa");
    }

    function closeModal() {
      modal.classList.remove("show");
      modal.setAttribute("aria-hidden", "true");
    }
    closeBtn.addEventListener("click", closeModal);
    cancelBtn.addEventListener("click", closeModal);
    modal.addEventListener("click", function (e) {
      if (e.target === modal) closeModal();
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && modal.classList.contains("show")) closeModal();
    });

    function clearErrors() {
      form.querySelectorAll(".field.invalid").forEach((f) => f.classList.remove("invalid"));
      form.querySelectorAll(".error").forEach((el) => (el.textContent = ""));
    }
    function hideFormError() {
      formError.textContent = "";
      formError.classList.remove("show");
    }
    function showFormError(msg) {
      formError.textContent = msg;
      formError.classList.add("show");
    }
    function setFieldError(name, msg) {
      const input = form.querySelector(`[name="${name}"]`);
      if (!input) return;
      const field = input.closest(".field");
      field.classList.add("invalid");
      const err = field.querySelector(".error");
      if (err) err.textContent = msg;
    }

    function validate() {
      clearErrors();
      let ok = true;
      const v = (n) => form.querySelector(`[name="${n}"]`).value.trim();

      if (!/^\d{4}\/\d{4}$/.test(v("tahun"))) { setFieldError("tahun", "Contoh: 2025/2026."); ok = false; }
      if (!v("nis") || v("nis").length > 30) { setFieldError("nis", "Wajib diisi, maks 30 karakter."); ok = false; }
      if (!v("nisn") || v("nisn").length > 20) { setFieldError("nisn", "Wajib diisi, maks 20 karakter."); ok = false; }
      if (!v("nama") || v("nama").length > 100) { setFieldError("nama", "Wajib diisi, maks 100 karakter."); ok = false; }
      if (!["L", "P"].includes(v("jk"))) { setFieldError("jk", "Pilih L/P."); ok = false; }
      if (!v("kelas")) { setFieldError("kelas", "Pilih kelas."); ok = false; }
      if (v("tempat_lahir").length > 100) { setFieldError("tempat_lahir", "Maks 100 karakter."); ok = false; }
      if (v("tanggal_lahir") && !/^\d{4}-\d{2}-\d{2}$/.test(v("tanggal_lahir"))) { setFieldError("tanggal_lahir", "Tanggal tidak valid."); ok = false; }
      if (v("agama").length > 30) { setFieldError("agama", "Maks 30 karakter."); ok = false; }
      if (v("alamat").length > 300) { setFieldError("alamat", "Maks 300 karakter."); ok = false; }
      if (v("nama_ayah").length > 100) { setFieldError("nama_ayah", "Maks 100 karakter."); ok = false; }
      if (v("nama_ibu").length > 100) { setFieldError("nama_ibu", "Maks 100 karakter."); ok = false; }

      return ok;
    }

    form.addEventListener("submit", async function (e) {
      e.preventDefault();
      hideFormError();
      if (!validate()) return;

      submitBtn.disabled = true;
      submitBtn.textContent = "Menyimpan...";

      const payload = {
        tahun: form.tahun.value.trim(),
        nis: form.nis.value.trim(),
        nisn: form.nisn.value.trim(),
        nama: form.nama.value.trim(),
        jk: form.jk.value,
        kelas: form.kelas.value,
        tempat_lahir: form.tempat_lahir.value.trim(),
        tanggal_lahir: form.tanggal_lahir.value,
        agama: form.agama.value,
        alamat: form.alamat.value.trim(),
        nama_ayah: form.nama_ayah.value.trim(),
        nama_ibu: form.nama_ibu.value.trim(),
      };

      try {
        const url = editingId ? `/api/siswa/${editingId}` : "/api/siswa";
        const method = editingId ? "PUT" : "POST";
        const res = await fetch(url, {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));

        if (res.ok && data.ok) {
          closeModal();
          if (!editingId) currentPage = 1;
          loadSiswa();
          return;
        }
        if (data.fieldErrors) {
          Object.entries(data.fieldErrors).forEach(([k, msg]) => setFieldError(k, msg));
        }
        showFormError(data.message || "Gagal menyimpan. Coba lagi.");
      } catch {
        showFormError("Tidak dapat terhubung ke server.");
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = editingId ? "Simpan Perubahan" : "Simpan";
      }
    });

    async function loadSiswa() {
      if (!tbody) return;
      try {
        const res = await fetch("/api/siswa");
        if (res.status === 401) { location.replace("/"); return; }
        const data = await res.json();
        siswaRows = data.data || [];

        const totalPages = Math.max(1, Math.ceil(siswaRows.length / PAGE_SIZE));
        if (currentPage > totalPages) currentPage = totalPages;
        if (currentPage < 1) currentPage = 1;

        renderSiswaPage();
      } catch {
        tbody.innerHTML = '<tr><td colspan="14" class="empty-row">Gagal memuat data.</td></tr>';
        if (pagination) pagination.innerHTML = "";
      }
    }

    function renderSiswaPage() {
      if (!tbody) return;
      const rows = getFilteredRows();
      const total = rows.length;

      if (siswaRows.length === 0) {
        tbody.innerHTML = '<tr><td colspan="13" class="empty-row">Belum ada data siswa. Klik "+ Tambah Siswa" untuk menambah.</td></tr>';
        if (pagination) pagination.innerHTML = "";
        return;
      }
      if (total === 0) {
        tbody.innerHTML = '<tr><td colspan="13" class="empty-row">Tidak ada hasil yang cocok dengan pencarian.</td></tr>';
        if (pagination) pagination.innerHTML = "";
        return;
      }

      let totalPages = Math.ceil(total / PAGE_SIZE);
      if (currentPage > totalPages) currentPage = totalPages;
      const start = (currentPage - 1) * PAGE_SIZE;
      const pageRows = rows.slice(start, start + PAGE_SIZE);

      tbody.innerHTML = pageRows
        .map(
          (r) => `<tr>
              <td>${escapeHtml(r.tahun)}</td>
              <td>${escapeHtml(r.nis)}</td>
              <td>${escapeHtml(r.nisn)}</td>
              <td>${escapeHtml(r.nama)}</td>
              <td>${escapeHtml(r.jk)}</td>
              <td>${escapeHtml(r.kelas)}</td>
              <td>${escapeHtml(r.tempat_lahir || "-")}</td>
              <td>${formatTanggal(r.tanggal_lahir)}</td>
              <td>${escapeHtml(r.agama || "-")}</td>
              <td>${escapeHtml(r.alamat || "-")}</td>
              <td>${escapeHtml(r.nama_ayah || "-")}</td>
              <td>${escapeHtml(r.nama_ibu || "-")}</td>
              <td class="cell-actions">
                <button type="button" class="btn-edit" data-id="${r.id}">✏️ Edit</button>
                <button type="button" class="btn-delete" data-id="${r.id}">🗑️ Hapus</button>
              </td>
            </tr>`
        )
        .join("");

      tbody.querySelectorAll(".btn-edit").forEach((btn) => {
        btn.addEventListener("click", function () {
          const row = siswaRows.find((x) => x.id === Number(btn.dataset.id));
          if (row) openEdit(row);
        });
      });
      tbody.querySelectorAll(".btn-delete").forEach((btn) => {
        btn.addEventListener("click", function () {
          const row = siswaRows.find((x) => x.id === Number(btn.dataset.id));
          if (row) deleteSiswa(row);
        });
      });

      renderPagination(totalPages);
    }

    function renderPagination(totalPages) {
      if (!pagination) return;
      if (totalPages <= 1) { pagination.innerHTML = ""; return; }

      const parts = [];
      const btn = (label, page, opts) =>
        `<button type="button" class="page-btn${opts.active ? " active" : ""}"${opts.disabled ? " disabled" : ""} data-page="${page}">${label}</button>`;

      parts.push(btn("‹ Sebelumnya", currentPage - 1, { active: false, disabled: currentPage === 1 }));

      const pages = pageList(currentPage, totalPages);
      pages.forEach((p) => {
        if (p === "...") parts.push('<span class="page-ellipsis">…</span>');
        else parts.push(btn(String(p), p, { active: p === currentPage, disabled: false }));
      });

      parts.push(btn("Berikutnya ›", currentPage + 1, { active: false, disabled: currentPage === totalPages }));

      pagination.innerHTML = parts.join("");

      pagination.querySelectorAll(".page-btn").forEach((b) => {
        if (b.disabled) return;
        b.addEventListener("click", function () {
          const p = Number(b.dataset.page);
          if (p >= 1 && p <= totalPages && p !== currentPage) {
            currentPage = p;
            renderSiswaPage();
          }
        });
      });
    }

    function pageList(current, total) {
      if (total <= 7) {
        return Array.from({ length: total }, (_, i) => i + 1);
      }
      const set = new Set([1, 2, current - 1, current, current + 1, total - 1, total]);
      const sorted = [...set].filter((n) => n >= 1 && n <= total).sort((a, b) => a - b);
      const out = [];
      let prev = 0;
      for (const n of sorted) {
        if (prev && n - prev > 1) out.push("...");
        out.push(n);
        prev = n;
      }
      return out;
    }

    async function deleteSiswa(row) {
      const label = `${row.nama} (${row.nis})`;
      if (!confirm(`Hapus siswa "${label}"?\nTindakan ini tidak dapat dibatalkan.`)) return;

      try {
        const res = await fetch(`/api/siswa/${row.id}`, { method: "DELETE" });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) {
          loadSiswa();
          return;
        }
        if (res.status === 401) { location.replace("/"); return; }
        alert(data.message || "Gagal menghapus data.");
      } catch {
        alert("Tidak dapat terhubung ke server.");
      }
    }

    function escapeHtml(s) {
      return String(s).replace(/[&<>"']/g, (c) => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
      })[c]);
    }

    function formatTanggal(s) {
      if (!s) return "-";
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s));
      if (!m) return s;
      return `${m[3]}/${m[2]}/${m[1]}`;
    }

    // ---------- Import CSV ----------
    const importBtn = document.getElementById("btnImportSiswa");
    const csvInput = document.getElementById("siswaCsvInput");

    if (importBtn && csvInput) {
      importBtn.addEventListener("click", function () {
        csvInput.value = "";
        csvInput.click();
      });

      csvInput.addEventListener("change", async function () {
        const file = csvInput.files && csvInput.files[0];
        if (!file) return;
        try {
          const text = await file.text();
          const rows = parseCsvStudents(text);
          if (!rows.length) {
            alert("File CSV kosong atau kolomnya tidak dikenali.\nPastikan baris pertama adalah header: Tahun, NIS, NISN, Nama Siswa, L/P, Kelas, Tempat Lahir, Tanggal Lahir, Agama, Alamat, Nama Ayah, Nama Ibu.");
            return;
          }
          if (!confirm(`Akan mengimpor ${rows.length} baris siswa dari "${file.name}". Lanjutkan?`)) return;

          const res = await fetch("/api/siswa/import", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ rows }),
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok && data.ok) {
            loadSiswa();
            reportImport(data);
          } else {
            alert(data.message || "Gagal mengimpor data.");
          }
        } catch (err) {
          alert("Gagal membaca file: " + err.message);
        }
      });
    }

    // Parse CSV siswa: deteksi header lalu petakan ke field data
    function parseCsvStudents(text) {
      const raw = parseCsv(text);
      if (!raw.length) return [];

      const HEADER_MAP = {
        "tahun": "tahun",
        "nis": "nis",
        "nisn": "nisn",
        "nama": "nama",
        "nama siswa": "nama",
        "jk": "jk",
        "l/p": "jk",
        "lp": "jk",
        "jenis kelamin": "jk",
        "kelas": "kelas",
        "tempat lahir": "tempat_lahir",
        "tempat_lahir": "tempat_lahir",
        "tanggal lahir": "tanggal_lahir",
        "tanggal_lahir": "tanggal_lahir",
        "agama": "agama",
        "alamat": "alamat",
        "nama ayah": "nama_ayah",
        "nama_ayah": "nama_ayah",
        "nama ibu": "nama_ibu",
        "nama_ibu": "nama_ibu",
      };

      const header = raw[0].map((h) => normalizeHeader(h));
      const fieldIndex = {};
      header.forEach((h, i) => {
        const field = HEADER_MAP[h];
        if (field && fieldIndex[field] === undefined) fieldIndex[field] = i;
      });

      const rows = [];
      for (let r = 1; r < raw.length; r++) {
        const cells = raw[r];
        if (!cells.some((c) => String(c).trim() !== "")) continue; // lewati baris kosong
        const obj = {};
        for (const [field, idx] of Object.entries(fieldIndex)) {
          obj[field] = (cells[idx] ?? "").toString().trim();
        }
        rows.push(obj);
      }
      return rows;
    }

    function normalizeHeader(h) {
      return String(h || "").trim().toLowerCase().replace(/\s+/g, " ");
    }

    // Parser CSV sederhana: mendukung kutipan "...", koma, dan baris baru
    function parseCsv(text) {
      const rows = [];
      let row = [], field = "", inQuotes = false;
      for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (inQuotes) {
          if (ch === '"') {
            if (text[i + 1] === '"') { field += '"'; i++; }
            else inQuotes = false;
          } else {
            field += ch;
          }
          continue;
        }
        if (ch === '"') {
          if (field === "") inQuotes = true;
          else field += ch;
        } else if (ch === ",") {
          row.push(field);
          field = "";
        } else if (ch === "\r") {
          // abaikan carriage return
        } else if (ch === "\n") {
          row.push(field);
          field = "";
          rows.push(row);
          row = [];
        } else {
          field += ch;
        }
      }
      if (field !== "" || row.length) {
        row.push(field);
        rows.push(row);
      }
      return rows;
    }

    function reportImport(data) {
      const n = data.imported || 0;
      const errs = data.errors || [];
      const list = errs.slice(0, 10).map((e) => `Baris ${e.row}: ${formatFieldErrors(e.fieldErrors)}`);
      const more = errs.length > 10 ? `\n… dan ${errs.length - 10} baris lainnya.` : "";
      if (n && !errs.length) {
        alert(`Berhasil mengimpor ${n} siswa.`);
      } else if (n) {
        alert(`Berhasil ${n} siswa, ${errs.length} baris gagal.\n\n${list.join("\n")}${more}`);
      } else {
        alert(`Tidak ada baris yang berhasil diimpor.\n\n${list.join("\n")}${more}`);
      }
    }

    function formatFieldErrors(fe) {
      return Object.values(fe || {}).join("; ");
    }

    loadSiswa();
  }

  function initJurnal() {
    const modal = document.getElementById("jurnalModal");
    const openBtn = document.getElementById("btnAddJurnal");
    const closeBtn = document.getElementById("jurnalModalClose");
    const cancelBtn = document.getElementById("jurnalCancel");
    const form = document.getElementById("jurnalForm");
    const formError = document.getElementById("jurnalFormError");
    const submitBtn = document.getElementById("jurnalSubmit");
    const tbody = document.getElementById("jurnalBody");
    const pagination = document.getElementById("jurnalPagination");

    if (!modal || !openBtn || !form) return;

    let editingId = null; // null = tambah baru; angka = sedang mengedit
    let jurnalRows = [];  // cache data baris untuk tombol Edit

    const PAGE_SIZE = 30;
    let currentPage = 1;

    // ---------- Filter bulan & tahun ----------
    const monthSel = document.getElementById("jurnalMonth");
    const yearSel = document.getElementById("jurnalYear");
    const filterReset = document.getElementById("jurnalFilterReset");
    const exportBtn = document.getElementById("btnExportJurnal");

    function getFilteredRows() {
      const month = monthSel ? monthSel.value : "";
      const year = yearSel ? yearSel.value : "";
      if (!month && !year) return jurnalRows;
      return jurnalRows.filter((r) => {
        const m = /^(\d{4})-(\d{2})/.exec(String(r.tanggal || ""));
        if (!m) return false;
        const y = m[1], mo = m[2];
        if (year && y !== year) return false;
        if (month && mo !== month) return false;
        return true;
      });
    }

    // Isi dropdown tahun dari tahun yang ada pada data jurnal
    function populateYears() {
      if (!yearSel) return;
      const current = yearSel.value;
      const years = [...new Set(
        jurnalRows.map((r) => (/^(\d{4})/.exec(String(r.tanggal || "")) || [])[1]).filter(Boolean)
      )].sort();
      yearSel.innerHTML = '<option value="">Semua Tahun</option>' +
        years.map((y) => `<option value="${y}">${y}</option>`).join("");
      if (years.includes(current)) yearSel.value = current;
    }

    function applyFilter() {
      currentPage = 1;
      renderJurnalPage();
    }

    if (monthSel) monthSel.addEventListener("change", applyFilter);
    if (yearSel) yearSel.addEventListener("change", applyFilter);
    if (filterReset) {
      filterReset.addEventListener("click", function () {
        if (monthSel) monthSel.value = "";
        if (yearSel) yearSel.value = "";
        applyFilter();
      });
    }

    // ---------- Export ke Excel (.xls, SpreadsheetML 2003) ----------
    const JURNAL_COLUMNS = ["No", "Tanggal", "Jam", "Kelas", "Mapel", "Materi", "Hadir", "Sakit", "Izin", "Alpa", "Tugas", "Evaluasi", "Keterangan"];

    function exportJurnal() {
      const rows = getFilteredRows(); // sesuai filter/search aktif; jika kosong, semua data
      if (!rows.length) {
        alert("Tidak ada data jurnal untuk diexport.");
        return;
      }
      const xml = buildExcelXml(rows);
      const blob = new Blob([xml], { type: "application/vnd.ms-excel;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const d = new Date();
      const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      a.href = url;
      a.download = `jurnal_${stamp}.xls`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }

    function buildExcelXml(rows) {
      const esc = (s) =>
        String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

      const headers = JURNAL_COLUMNS.map(
        (h) => `<Cell ss:StyleID="Header"><Data ss:Type="String">${esc(h)}</Data></Cell>`
      ).join("");

      const body = rows
        .map((r, i) => {
          const cells = [
            String(i + 1),
            formatTanggal(r.tanggal),
            r.jam,
            r.kelas,
            r.mapel,
            r.materi,
            Number(r.hadir),
            Number(r.sakit),
            Number(r.izin),
            Number(r.alpa),
            r.tugas || "",
            r.evaluasi || "",
            r.keterangan || "",
          ];
          const rowCells = cells
            .map((c) => {
              const isNum = typeof c === "number";
              return `<Cell><Data ss:Type="${isNum ? "Number" : "String"}">${esc(c)}</Data></Cell>`;
            })
            .join("");
          return `<Row>${rowCells}</Row>`;
        })
        .join("");

      return `<?xml version="1.0"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:html="http://www.w3.org/TR/REC-html40">
 <DocumentProperties xmlns="urn:schemas-microsoft-com:office:office">
  <Author>Administrasi Guru</Author>
  <Created>${new Date().toISOString()}</Created>
 </DocumentProperties>
 <ExcelWorkbook xmlns="urn:schemas-microsoft-com:office:excel">
  <ProtectStructure>False</ProtectStructure>
  <ProtectWindows>False</ProtectWindows>
 </ExcelWorkbook>
 <Styles>
  <Style ss:ID="Default" ss:Name="Normal">
   <Alignment ss:Vertical="Top"/>
   <Font ss:FontName="Calibri" ss:Size="11"/>
  </Style>
  <Style ss:ID="Header">
   <Font ss:Bold="1"/>
   <Alignment ss:Horizontal="Center" ss:Vertical="Center"/>
   <Interior ss:Color="#DDEBF7" ss:Pattern="Solid"/>
  </Style>
 </Styles>
 <Worksheet ss:Name="Jurnal">
  <Table>
   <Row>${headers}</Row>
   ${body}
  </Table>
 </Worksheet>
</Workbook>`;
    }

    if (exportBtn) {
      exportBtn.addEventListener("click", exportJurnal);
    }

    function openModal(title) {
      modal.querySelector(".modal-header h3").textContent = title;
      modal.classList.add("show");
      modal.setAttribute("aria-hidden", "false");
      setTimeout(() => document.getElementById("j_tanggal").focus(), 50);
    }

    // Buka modal untuk TAMBAH baru
    openBtn.addEventListener("click", function () {
      editingId = null;
      form.reset();
      clearErrors();
      hideFormError();
      submitBtn.textContent = "Simpan";
      openModal("Tambah Jurnal");
    });

    // Buka modal untuk EDIT (diisi data baris terpilih)
    function openEdit(row) {
      editingId = row.id;
      clearErrors();
      hideFormError();
      form.tanggal.value = row.tanggal;
      form.jam.value = row.jam;
      form.kelas.value = row.kelas;
      form.mapel.value = row.mapel;
      form.materi.value = row.materi;
      form.hadir.value = row.hadir;
      form.sakit.value = row.sakit;
      form.izin.value = row.izin;
      form.alpa.value = row.alpa;
      form.tugas.value = row.tugas || "";
      form.evaluasi.value = row.evaluasi || "";
      form.keterangan.value = row.keterangan || "";
      submitBtn.textContent = "Simpan Perubahan";
      openModal("Edit Jurnal");
    }

    // Tutup modal
    function closeModal() {
      modal.classList.remove("show");
      modal.setAttribute("aria-hidden", "true");
    }
    closeBtn.addEventListener("click", closeModal);
    cancelBtn.addEventListener("click", closeModal);
    modal.addEventListener("click", function (e) {
      if (e.target === modal) closeModal();
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && modal.classList.contains("show")) closeModal();
    });

    function clearErrors() {
      form.querySelectorAll(".field.invalid").forEach((f) => f.classList.remove("invalid"));
      form.querySelectorAll(".error").forEach((el) => (el.textContent = ""));
    }

    function hideFormError() {
      formError.textContent = "";
      formError.classList.remove("show");
    }

    function showFormError(msg) {
      formError.textContent = msg;
      formError.classList.add("show");
    }

    function setFieldError(name, msg) {
      const input = form.querySelector(`[name="${name}"]`);
      if (!input) return;
      const field = input.closest(".field");
      field.classList.add("invalid");
      const err = field.querySelector(".error");
      if (err) err.textContent = msg;
    }

    // Validasi sisi klien
    function validate() {
      clearErrors();
      let ok = true;
      const v = (n) => form.querySelector(`[name="${n}"]`).value.trim();

      if (!/^\d{4}-\d{2}-\d{2}$/.test(v("tanggal"))) { setFieldError("tanggal", "Tanggal wajib diisi."); ok = false; }
      if (!/^\d{2}:\d{2}$/.test(v("jam"))) { setFieldError("jam", "Jam wajib diisi."); ok = false; }
      if (!v("kelas")) { setFieldError("kelas", "Pilih kelas."); ok = false; }
      if (!v("mapel") || v("mapel").length > 100) { setFieldError("mapel", "Wajib diisi, maks 100 karakter."); ok = false; }
      if (!v("materi") || v("materi").length > 300) { setFieldError("materi", "Wajib diisi, maks 300 karakter."); ok = false; }
      ["hadir", "sakit", "izin", "alpa"].forEach((n) => {
        const num = Number(v(n));
        if (v(n) === "" || !Number.isInteger(num) || num < 0) {
          setFieldError(n, "Harus bilangan bulat ≥ 0.");
          ok = false;
        }
      });
      if (v("tugas").length > 300) { setFieldError("tugas", "Maks 300 karakter."); ok = false; }
      if (v("evaluasi").length > 300) { setFieldError("evaluasi", "Maks 300 karakter."); ok = false; }
      if (v("keterangan").length > 500) { setFieldError("keterangan", "Maks 500 karakter."); ok = false; }

      return ok;
    }

    // Kirim data
    form.addEventListener("submit", async function (e) {
      e.preventDefault();
      hideFormError();
      if (!validate()) return;

      submitBtn.disabled = true;
      submitBtn.textContent = "Menyimpan...";

      const payload = {
        tanggal: form.tanggal.value.trim(),
        jam: form.jam.value.trim(),
        kelas: form.kelas.value.trim(),
        mapel: form.mapel.value.trim(),
        materi: form.materi.value.trim(),
        hadir: Number(form.hadir.value),
        sakit: Number(form.sakit.value),
        izin: Number(form.izin.value),
        alpa: Number(form.alpa.value),
        tugas: form.tugas.value.trim(),
        evaluasi: form.evaluasi.value.trim(),
        keterangan: form.keterangan.value.trim(),
      };

      try {
        const url = editingId ? `/api/jurnal/${editingId}` : "/api/jurnal";
        const method = editingId ? "PUT" : "POST";
        const res = await fetch(url, {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));

        if (res.ok && data.ok) {
          closeModal();
          if (!editingId) currentPage = 1;
          loadJurnal();
          return;
        }

        if (data.fieldErrors) {
          Object.entries(data.fieldErrors).forEach(([k, msg]) => setFieldError(k, msg));
        }
        showFormError(data.message || "Gagal menyimpan. Coba lagi.");
      } catch {
        showFormError("Tidak dapat terhubung ke server.");
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = editingId ? "Simpan Perubahan" : "Simpan";
      }
    });

    // Muat daftar jurnal dari server
    async function loadJurnal() {
      if (!tbody) return;
      try {
        const res = await fetch("/api/jurnal");
        if (res.status === 401) { location.replace("/"); return; }
        const data = await res.json();
        const rows = data.data || [];

        jurnalRows = rows;
        populateYears();

        const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
        if (currentPage > totalPages) currentPage = totalPages;
        if (currentPage < 1) currentPage = 1;

        renderJurnalPage();
      } catch {
        tbody.innerHTML = '<tr><td colspan="14" class="empty-row">Gagal memuat data.</td></tr>';
        if (pagination) pagination.innerHTML = "";
      }
    }

    // Tampilkan satu halaman data + navigasi
    function renderJurnalPage() {
      if (!tbody) return;
      const rows = getFilteredRows();
      const total = rows.length;

      if (jurnalRows.length === 0) {
        tbody.innerHTML = '<tr><td colspan="14" class="empty-row">Belum ada data jurnal. Klik "+ Tambah Jurnal" untuk menambah.</td></tr>';
        if (pagination) pagination.innerHTML = "";
        return;
      }
      if (total === 0) {
        tbody.innerHTML = '<tr><td colspan="14" class="empty-row">Tidak ada data jurnal pada bulan/tahun terpilih.</td></tr>';
        if (pagination) pagination.innerHTML = "";
        return;
      }

      let totalPages = Math.ceil(total / PAGE_SIZE);
      if (currentPage > totalPages) currentPage = totalPages;
      const start = (currentPage - 1) * PAGE_SIZE;
      const pageRows = rows.slice(start, start + PAGE_SIZE);

      tbody.innerHTML = pageRows
        .map(
          (r, i) => `<tr>
              <td>${start + i + 1}</td>
              <td>${formatTanggal(r.tanggal)}</td>
              <td>${escapeHtml(r.jam)}</td>
              <td>${escapeHtml(r.kelas)}</td>
              <td>${escapeHtml(r.mapel)}</td>
              <td>${escapeHtml(r.materi)}</td>
              <td>${Number(r.hadir)}</td>
              <td>${Number(r.sakit)}</td>
              <td>${Number(r.izin)}</td>
              <td>${Number(r.alpa)}</td>
              <td>${escapeHtml(r.tugas || "-")}</td>
              <td>${escapeHtml(r.evaluasi || "-")}</td>
              <td>${escapeHtml(r.keterangan || "-")}</td>
              <td class="cell-actions">
                <button type="button" class="btn-edit" data-id="${r.id}">✏️ Edit</button>
                <button type="button" class="btn-delete" data-id="${r.id}">🗑️ Hapus</button>
              </td>
            </tr>`
        )
        .join("");

      // pasang handler tombol Edit & Hapus
      tbody.querySelectorAll(".btn-edit").forEach((btn) => {
        btn.addEventListener("click", function () {
          const row = jurnalRows.find((x) => x.id === Number(btn.dataset.id));
          if (row) openEdit(row);
        });
      });
      tbody.querySelectorAll(".btn-delete").forEach((btn) => {
        btn.addEventListener("click", function () {
          const row = jurnalRows.find((x) => x.id === Number(btn.dataset.id));
          if (row) deleteJurnal(row);
        });
      });

      renderPagination(totalPages);
    }

    // Bangun tombol navigasi halaman: Sebelumnya, nomor halaman, Berikutnya
    function renderPagination(totalPages) {
      if (!pagination) return;
      if (totalPages <= 1) { pagination.innerHTML = ""; return; }

      const parts = [];
      const btn = (label, page, opts) =>
        `<button type="button" class="page-btn${opts.active ? " active" : ""}"${opts.disabled ? " disabled" : ""} data-page="${page}">${label}</button>`;

      parts.push(btn("‹ Sebelumnya", currentPage - 1, { active: false, disabled: currentPage === 1 }));

      const pages = pageList(currentPage, totalPages);
      pages.forEach((p) => {
        if (p === "...") parts.push('<span class="page-ellipsis">…</span>');
        else parts.push(btn(String(p), p, { active: p === currentPage, disabled: false }));
      });

      parts.push(btn("Berikutnya ›", currentPage + 1, { active: false, disabled: currentPage === totalPages }));

      pagination.innerHTML = parts.join("");

      pagination.querySelectorAll(".page-btn").forEach((b) => {
        if (b.disabled) return;
        b.addEventListener("click", function () {
          const p = Number(b.dataset.page);
          if (p >= 1 && p <= totalPages && p !== currentPage) {
            currentPage = p;
            renderJurnalPage();
          }
        });
      });
    }

    // Daftar nomor halaman dengan elipsis (mis. 1 2 … 5 6 7 … 10 11)
    function pageList(current, total) {
      if (total <= 7) {
        return Array.from({ length: total }, (_, i) => i + 1);
      }
      const set = new Set([1, 2, current - 1, current, current + 1, total - 1, total]);
      const sorted = [...set].filter((n) => n >= 1 && n <= total).sort((a, b) => a - b);
      const out = [];
      let prev = 0;
      for (const n of sorted) {
        if (prev && n - prev > 1) out.push("...");
        out.push(n);
        prev = n;
      }
      return out;
    }

    // Hapus data jurnal (dengan konfirmasi)
    async function deleteJurnal(row) {
      const label = `${row.tanggal} / ${row.kelas} / ${row.mapel}`;
      if (!confirm(`Hapus jurnal "${label}"?\nTindakan ini tidak dapat dibatalkan.`)) return;

      try {
        const res = await fetch(`/api/jurnal/${row.id}`, { method: "DELETE" });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) {
          loadJurnal();
          return;
        }
        if (res.status === 401) { location.replace("/"); return; }
        alert(data.message || "Gagal menghapus data.");
      } catch {
        alert("Tidak dapat terhubung ke server.");
      }
    }

    function escapeHtml(s) {
      return String(s).replace(/[&<>"']/g, (c) => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
      })[c]);
    }

    // Format tanggal YYYY-MM-DD -> dd/mm/yyyy
    function formatTanggal(s) {
      if (!s) return "-";
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s));
      if (!m) return s;
      return `${m[3]}/${m[2]}/${m[1]}`;
    }

    loadJurnal();
  }

  // ---------- Pengaturan: Manajemen User ----------
  function initUsers() {
    const modal = document.getElementById("userModal");
    const openBtn = document.getElementById("btnAddUser");
    const closeBtn = document.getElementById("userModalClose");
    const cancelBtn = document.getElementById("userCancel");
    const form = document.getElementById("userForm");
    const formError = document.getElementById("userFormError");
    const submitBtn = document.getElementById("userSubmit");
    const tbody = document.getElementById("userBody");

    if (!modal || !openBtn || !form) return;

    let editingId = null;
    let userRows = [];

    function openModal(title) {
      modal.querySelector(".modal-header h3").textContent = title;
      modal.classList.add("show");
      modal.setAttribute("aria-hidden", "false");
      setTimeout(() => document.getElementById("u_name").focus(), 50);
    }

    openBtn.addEventListener("click", function () {
      editingId = null;
      form.reset();
      clearErrors();
      hideFormError();
      submitBtn.textContent = "Simpan";
      const passReq = document.getElementById("u_pass_req");
      if (passReq) passReq.style.display = "";
      form.password.placeholder = "Minimal 6 karakter";
      openModal("Tambah User");
    });

    function openEdit(row) {
      editingId = row.id;
      clearErrors();
      hideFormError();
      form.name.value = row.name;
      form.email.value = row.email;
      form.password.value = "";
      form.role.value = row.role;
      submitBtn.textContent = "Simpan Perubahan";
      const passReq = document.getElementById("u_pass_req");
      if (passReq) passReq.style.display = "none";
      form.password.placeholder = "Kosongkan jika tidak mengubah kata sandi";
      openModal("Edit User");
    }

    function closeModal() {
      modal.classList.remove("show");
      modal.setAttribute("aria-hidden", "true");
    }
    closeBtn.addEventListener("click", closeModal);
    cancelBtn.addEventListener("click", closeModal);
    modal.addEventListener("click", function (e) {
      if (e.target === modal) closeModal();
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && modal.classList.contains("show")) closeModal();
    });

    function clearErrors() {
      form.querySelectorAll(".field.invalid").forEach((f) => f.classList.remove("invalid"));
      form.querySelectorAll(".error").forEach((el) => (el.textContent = ""));
    }
    function hideFormError() {
      formError.textContent = "";
      formError.classList.remove("show");
    }
    function showFormError(msg) {
      formError.textContent = msg;
      formError.classList.add("show");
    }
    function setFieldError(name, msg) {
      const input = form.querySelector(`[name="${name}"]`);
      if (!input) return;
      const field = input.closest(".field");
      field.classList.add("invalid");
      const err = field.querySelector(".error");
      if (err) err.textContent = msg;
    }

    function validate() {
      clearErrors();
      let ok = true;
      const v = (n) => form.querySelector(`[name="${n}"]`).value.trim();
      const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

      if (!v("name") || v("name").length > 100) { setFieldError("name", "Nama wajib diisi, maks 100 karakter."); ok = false; }
      if (!emailRe.test(v("email"))) { setFieldError("email", "Format email tidak valid."); ok = false; }
      const pass = form.password.value;
      if (pass && pass.length < 6) { setFieldError("password", "Kata sandi minimal 6 karakter."); ok = false; }
      if (!editingId && pass.length < 6) { setFieldError("password", "Kata sandi minimal 6 karakter."); ok = false; }
      if (!["guru", "administrator"].includes(v("role"))) { setFieldError("role", "Pilih role."); ok = false; }

      return ok;
    }

    form.addEventListener("submit", async function (e) {
      e.preventDefault();
      hideFormError();
      if (!validate()) return;

      submitBtn.disabled = true;
      submitBtn.textContent = "Menyimpan...";

      const payload = {
        name: form.name.value.trim(),
        email: form.email.value.trim(),
        password: form.password.value,
        role: form.role.value,
      };

      try {
        const url = editingId ? `/api/users/${editingId}` : "/api/users";
        const method = editingId ? "PUT" : "POST";
        const res = await fetch(url, {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));

        if (res.ok && data.ok) {
          closeModal();
          loadUsers();
          return;
        }
        if (data.fieldErrors) {
          Object.entries(data.fieldErrors).forEach(([k, msg]) => setFieldError(k, msg));
        }
        showFormError(data.message || "Gagal menyimpan. Coba lagi.");
      } catch {
        showFormError("Tidak dapat terhubung ke server.");
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = editingId ? "Simpan Perubahan" : "Simpan";
      }
    });

    async function loadUsers() {
      if (!tbody) return;
      try {
        const res = await fetch("/api/users");
        if (res.status === 401) { location.replace("/"); return; }
        if (res.status === 403) {
          tbody.innerHTML = '<tr><td colspan="5" class="empty-row">Hanya administrator yang dapat mengelola user.</td></tr>';
          return;
        }
        const data = await res.json();
        userRows = data.data || [];
        renderUsers();
      } catch {
        tbody.innerHTML = '<tr><td colspan="5" class="empty-row">Gagal memuat data.</td></tr>';
      }
    }

    function renderUsers() {
      if (!tbody) return;
      if (!userRows.length) {
        tbody.innerHTML = '<tr><td colspan="5" class="empty-row">Belum ada user. Klik "+ Tambah User" untuk menambah.</td></tr>';
        return;
      }
      tbody.innerHTML = userRows
        .map((r, i) => `<tr>
            <td>${i + 1}</td>
            <td>${escapeHtml(r.name)}</td>
            <td>${escapeHtml(r.email)}</td>
            <td><span class="role-badge ${escapeHtml(r.role)}">${escapeHtml(r.role)}</span></td>
            <td class="cell-actions">
              <button type="button" class="btn-edit" data-id="${r.id}">✏️ Edit</button>
              <button type="button" class="btn-delete" data-id="${r.id}">🗑️ Hapus</button>
            </td>
          </tr>`)
        .join("");

      tbody.querySelectorAll(".btn-edit").forEach((btn) => {
        btn.addEventListener("click", function () {
          const row = userRows.find((x) => x.id === Number(btn.dataset.id));
          if (row) openEdit(row);
        });
      });
      tbody.querySelectorAll(".btn-delete").forEach((btn) => {
        btn.addEventListener("click", function () {
          const row = userRows.find((x) => x.id === Number(btn.dataset.id));
          if (row) deleteUser(row);
        });
      });
    }

    async function deleteUser(row) {
      if (row.id === currentUser.id) {
        alert("Tidak dapat menghapus akun sendiri.");
        return;
      }
      if (!confirm(`Hapus user "${row.name}" (${row.email})?\nSemua data miliknya juga akan ikut terhapus.`)) return;

      try {
        const res = await fetch(`/api/users/${row.id}`, { method: "DELETE" });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) {
          loadUsers();
          return;
        }
        if (res.status === 401) { location.replace("/"); return; }
        alert(data.message || "Gagal menghapus user.");
      } catch {
        alert("Tidak dapat terhubung ke server.");
      }
    }

    function escapeHtml(s) {
      return String(s).replace(/[&<>"']/g, (c) => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
      })[c]);
    }

    loadUsers();
  }

  // ---------- Init ----------
  (async function init() {
    if (await loadSession()) {
      if (isAdmin()) initUsers();
      navigate();
    }
  })();
})();
