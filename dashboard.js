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
    "rekap-siswa": "Rekap Siswa",
    "foto-kbm": "Foto KBM",
    "guru-wali": "Guru Wali",
    "budaya-positif": "Budaya Positif",
    "master-data-siswa": "Master Data Siswa",
    "master-data-mapel": "Master Data Mata Pelajaran",
    "pengaturan": "Pengaturan",
  };

  function navigate() {
    let hash = location.hash.replace("#/", "") || "jurnal";
    if (hash === "master-data") hash = "master-data-siswa"; // alias tautan lama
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

    // Menu induk "Master Data" ikut aktif saat salah satu submenunya dibuka
    const mdParent = document.getElementById("navMasterData");
    if (mdParent) {
      mdParent.classList.toggle("active", page === "master-data-siswa" || page === "master-data-mapel");
    }

    // Tandai tombol Pengaturan di kanan atas saat halaman itu aktif
    const settingsBtn = document.getElementById("settingsBtn");
    if (settingsBtn) {
      settingsBtn.classList.toggle("active", page === "pengaturan");
    }

    document.getElementById("pageTitle").textContent = PAGES[page];
  }

  window.addEventListener("hashchange", navigate);

  // ---------- Master Data Mapel: dropdown Mapel & Materi ----------
  // Cache daftar mapel+materi agar tidak request berulang. Set null untuk memuat ulang.
  let mapelMasterCache = null;
  function loadMapelMaster(force) {
    if (mapelMasterCache && !force) return Promise.resolve(mapelMasterCache);
    return fetch("/api/mapel")
      .then((r) => r.json())
      .then((d) => { mapelMasterCache = (d && d.data) || []; return mapelMasterCache; })
      .catch(() => { mapelMasterCache = []; return mapelMasterCache; });
  }
  function escapeAttr(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function fillMapelSelect(select, selected, placeholder) {
    if (!select) return;
    const list = mapelMasterCache || [];
    select.innerHTML = `<option value="">${placeholder || "— Pilih Mapel —"}</option>` +
      list.map((m) => `<option value="${escapeAttr(m.nama)}">${escapeAttr(m.nama)}</option>`).join("");
    if (selected && list.some((m) => m.nama === selected)) select.value = selected;
  }
  function fillMateriSelect(select, mapelNama, selected, placeholder) {
    if (!select) return;
    const m = (mapelMasterCache || []).find((x) => x.nama === mapelNama);
    const list = (m && m.materi) || [];
    select.innerHTML = `<option value="">${placeholder || "— Pilih Materi —"}</option>` +
      list.map((x) => `<option value="${escapeAttr(x.nama)}">${escapeAttr(x.nama)}</option>`).join("");
    if (selected && list.some((x) => x.nama === selected)) select.value = selected;
  }

  // ---------- Paging bersama (maks 50 baris per halaman) ----------
  const PAGE_SIZE = 50;
  function createPager(containerId, onChange) {
    const el = document.getElementById(containerId);
    let page = 1;

    function render(total) {
      if (!el) return;
      const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
      if (page > totalPages) page = totalPages;
      if (page < 1) page = 1;
      if (totalPages <= 1) { el.innerHTML = ""; return; }

      const btn = (label, p, opts) =>
        `<button type="button" class="page-btn${opts.active ? " active" : ""}"${opts.disabled ? " disabled" : ""} data-page="${p}">${label}</button>`;
      const parts = [btn("‹ Sebelumnya", page - 1, { disabled: page === 1 })];

      const pages = [];
      if (totalPages <= 9) {
        for (let p = 1; p <= totalPages; p++) pages.push(p);
      } else {
        pages.push(1);
        const start = Math.max(2, page - 2), end = Math.min(totalPages - 1, page + 2);
        if (start > 2) pages.push("...");
        for (let p = start; p <= end; p++) pages.push(p);
        if (end < totalPages - 1) pages.push("...");
        pages.push(totalPages);
      }
      pages.forEach((p) => {
        if (p === "...") parts.push('<span class="page-ellipsis">…</span>');
        else parts.push(btn(String(p), p, { active: p === page }));
      });

      parts.push(btn("Berikutnya ›", page + 1, { disabled: page === totalPages }));
      el.innerHTML = parts.join("");

      el.querySelectorAll(".page-btn").forEach((b) => {
        if (b.disabled) return;
        b.addEventListener("click", () => {
          const p = Number(b.dataset.page);
          if (p >= 1 && p <= totalPages && p !== page) { page = p; onChange(); }
        });
      });
    }

    return {
      // Baris yang ditampilkan + offset nomor urut.
      // Bila sedang difilter/dicari, semua baris ditampilkan tanpa paging.
      view(list, filtered) {
        if (filtered) {
          if (el) el.innerHTML = "";
          return { rows: list, offset: 0 };
        }
        render(list.length);
        return {
          rows: list.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
          offset: (page - 1) * PAGE_SIZE,
        };
      },
      slice: (list) => list.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
      offset: () => (page - 1) * PAGE_SIZE,
      render,
      reset() { page = 1; },
    };
  }

  // ---------- Dropdown menu Master Data ----------
  (function initNavDropdown() {
    const group = document.getElementById("navMasterDataGroup");
    const parent = document.getElementById("navMasterData");
    if (!group || !parent) return;
    parent.addEventListener("click", (e) => {
      e.stopPropagation();
      const open = group.classList.toggle("open");
      parent.setAttribute("aria-expanded", open ? "true" : "false");
    });
    document.addEventListener("click", () => {
      group.classList.remove("open");
      parent.setAttribute("aria-expanded", "false");
    });
    group.querySelectorAll(".submenu a").forEach((a) =>
      a.addEventListener("click", () => {
        group.classList.remove("open");
        parent.setAttribute("aria-expanded", "false");
      }));
  })();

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

  // ---------- Daftar Hadir ----------
  initDaftarHadir();

  // ---------- Master Data: Siswa ----------
  initSiswa();

  // ---------- Master Data: Mapel ----------
  initMapel();

  // ---------- Foto KBM ----------
  initFotoKBM();

  // ---------- Guru Wali (Penanganan Siswa) ----------
  initPenanganan();

  // ---------- Budaya Positif ----------
  initBudayaPositif();

  // ---------- Nilai ----------
  initNilai();

  // ---------- Rekap Siswa ----------
  initRekapSiswa();

  // ---------- Master Data: Mapel ----------
  function initMapel() {
    const modal = document.getElementById("mapelModal");
    const openBtn = document.getElementById("btnAddMapel");
    const closeBtn = document.getElementById("mapelModalClose");
    const cancelBtn = document.getElementById("mapelCancel");
    const form = document.getElementById("mapelForm");
    const formError = document.getElementById("mapelFormError");
    const submitBtn = document.getElementById("mapelSubmit");
    const tbody = document.getElementById("mapelBody");
    const searchInput = document.getElementById("mapelSearchInput");
    const searchClear = document.getElementById("mapelSearchClear");
    const title = document.getElementById("mapelModalTitle");
    const pager = createPager("mapelPagination", renderRows);
    const materiList = document.getElementById("mapelMateriList");
    const addMateriBtn = document.getElementById("btnAddMateri");

    if (!modal || !openBtn || !form) return;

    let rows = [];
    let editingId = null;
    let searchTerm = "";

    function escapeHtml(s) {
      return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    }
    function setErr(field, msg) {
      const el = document.getElementById("err_m_" + field);
      if (el) el.textContent = msg;
      const wrap = el ? el.closest(".field") : null;
      if (wrap) wrap.classList.toggle("invalid", !!msg);
    }
    function clearErrors() {
      form.querySelectorAll(".field.invalid").forEach((f) => f.classList.remove("invalid"));
      form.querySelectorAll(".error").forEach((el) => (el.textContent = ""));
      formError.textContent = "";
      formError.classList.remove("show");
    }

    function getFiltered() {
      if (!searchTerm) return rows;
      const q = searchTerm.toLowerCase();
      return rows.filter((r) => {
        const hay = [r.nama, ...(r.materi || []).map((m) => m.nama)].join(" ").toLowerCase();
        return hay.includes(q);
      });
    }

    // ---------- Baris input materi (bisa lebih dari satu) ----------
    function addMateriRow(value) {
      if (!materiList) return;
      const row = document.createElement("div");
      row.className = "materi-row";
      row.innerHTML = `<input type="text" class="materi-input" maxlength="200" placeholder="Nama materi" value="${escapeHtml(value || "")}" />
        <button type="button" class="btn-remove-materi" title="Hapus materi" aria-label="Hapus materi">✖</button>`;
      row.querySelector(".btn-remove-materi").addEventListener("click", () => row.remove());
      materiList.appendChild(row);
    }
    function clearMateriRows() {
      if (materiList) materiList.innerHTML = "";
    }
    function getMateriValues() {
      return [...(materiList ? materiList.querySelectorAll(".materi-input") : [])]
        .map((i) => i.value.trim())
        .filter(Boolean);
    }

    function renderRows() {
      if (!tbody) return;
      const list = getFiltered();
      if (!rows.length) {
        tbody.innerHTML = '<tr><td colspan="4" class="empty-row">Belum ada data mapel. Klik "+ Tambah Mapel".</td></tr>';
        pager.render(0);
        return;
      }
      if (!list.length) {
        tbody.innerHTML = '<tr><td colspan="4" class="empty-row">Tidak ada mapel yang cocok.</td></tr>';
        pager.render(0);
        return;
      }
      const view = pager.view(list, !!searchTerm);
      tbody.innerHTML = view.rows.map((r, i) => `<tr>
        <td>${view.offset + i + 1}</td>
        <td>${escapeHtml(r.nama)}</td>
        <td>${(r.materi || []).map((m) => `<span class="chip chip-bk">${escapeHtml(m.nama)}</span>`).join(" ") || "-"}</td>
        <td class="cell-actions">
          <button class="btn-edit" data-edit="${r.id}" title="Edit" aria-label="Edit">✏️</button>
          <button class="btn-delete" data-del="${r.id}" title="Hapus" aria-label="Hapus">🗑️</button>
        </td>
      </tr>`).join("");
      tbody.querySelectorAll("[data-edit]").forEach((b) =>
        b.addEventListener("click", () => openEdit(Number(b.dataset.edit))));
      tbody.querySelectorAll("[data-del]").forEach((b) =>
        b.addEventListener("click", () => deleteRow(Number(b.dataset.del))));
    }

    function loadRows() {
      mapelMasterCache = null; // data master berubah: paksa halaman lain memuat ulang
      fetch("/api/mapel")
        .then((r) => r.json())
        .then((d) => { rows = (d && d.data) || []; renderRows(); })
        .catch(() => {
          if (tbody) tbody.innerHTML = '<tr><td colspan="4" class="empty-row">Gagal memuat data.</td></tr>';
        });
    }

    function openModal(t) {
      if (title) title.textContent = t;
      modal.classList.add("show");
      modal.setAttribute("aria-hidden", "false");
      setTimeout(() => document.getElementById("m_nama").focus(), 50);
    }
    function closeModal() {
      modal.classList.remove("show");
      modal.setAttribute("aria-hidden", "true");
    }
    function openEdit(id) {
      const row = rows.find((r) => r.id === id);
      if (!row) return;
      editingId = id;
      form.reset();
      clearErrors();
      form.nama.value = row.nama || "";
      clearMateriRows();
      (row.materi || []).forEach((m) => addMateriRow(m.nama));
      if (!(row.materi || []).length) addMateriRow("");
      submitBtn.textContent = "Simpan Perubahan";
      openModal("Edit Mapel");
    }
    async function deleteRow(id) {
      const row = rows.find((r) => r.id === id);
      if (!confirm(`Hapus mapel "${row ? row.nama : ""}"?`)) return;
      try {
        const res = await fetch(`/api/mapel/${id}`, { method: "DELETE" });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) loadRows();
        else alert(data.message || "Gagal menghapus data.");
      } catch {
        alert("Tidak dapat terhubung ke server.");
      }
    }

    openBtn.addEventListener("click", () => {
      editingId = null;
      form.reset();
      clearErrors();
      clearMateriRows();
      addMateriRow("");
      submitBtn.textContent = "Simpan";
      openModal("Tambah Mapel");
    });
    if (closeBtn) closeBtn.addEventListener("click", closeModal);
    if (cancelBtn) cancelBtn.addEventListener("click", closeModal);
    modal.addEventListener("click", (e) => { if (e.target === modal) closeModal(); });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && modal.classList.contains("show")) closeModal();
    });

    form.addEventListener("submit", async function (e) {
      e.preventDefault();
      clearErrors();
      const nama = form.nama.value.trim();
      const materi = getMateriValues();
      if (!nama) { setErr("nama", "Nama mapel wajib diisi."); return; }
      if (!materi.length) { setErr("materi", "Minimal satu materi mapel."); return; }

      submitBtn.disabled = true;
      submitBtn.textContent = "Menyimpan...";
      try {
        const url = editingId ? `/api/mapel/${editingId}` : "/api/mapel";
        const res = await fetch(url, {
          method: editingId ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ nama, materi }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) { closeModal(); loadRows(); return; }
        if (data.fieldErrors) {
          if (data.fieldErrors.nama) setErr("nama", data.fieldErrors.nama);
          if (data.fieldErrors.materi) setErr("materi", data.fieldErrors.materi);
        }
        formError.textContent = data.message || "Gagal menyimpan. Coba lagi.";
        formError.classList.add("show");
      } catch {
        formError.textContent = "Tidak dapat terhubung ke server.";
        formError.classList.add("show");
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = editingId ? "Simpan Perubahan" : "Simpan";
      }
    });

    if (addMateriBtn) addMateriBtn.addEventListener("click", () => addMateriRow(""));
    if (searchInput) {
      searchInput.addEventListener("input", () => {
        searchTerm = searchInput.value.trim();
        pager.reset();
        renderRows();
      });
    }
    if (searchClear) {
      searchClear.addEventListener("click", () => {
        searchTerm = "";
        if (searchInput) searchInput.value = "";
        pager.reset();
        renderRows();
      });
    }

    // ---------- Import CSV ----------
    // Format: header "Nama Mapel, Materi". Beberapa materi dalam satu sel
    // dipisahkan tanda | . Pemisah kolom ( , ; tab ) dideteksi otomatis.
    function parseCsvText(text) {
      text = String(text).replace(/^﻿/, ""); // buang BOM UTF-8 dari Excel
      const firstLine = text.split(/\r?\n/, 1)[0] || "";
      const candidates = [",", ";", "\t", "|"].map((d) => [d, firstLine.split(d).length - 1]);
      candidates.sort((a, b) => b[1] - a[1]);
      const delim = candidates[0][1] > 0 ? candidates[0][0] : ",";
      const rows = [];
      let row = [], field = "", inQuotes = false;
      for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (inQuotes) {
          if (ch === '"') {
            if (text[i + 1] === '"') { field += '"'; i++; }
            else inQuotes = false;
          } else field += ch;
          continue;
        }
        if (ch === '"') { if (field === "") inQuotes = true; else field += ch; }
        else if (ch === delim) { row.push(field); field = ""; }
        else if (ch === "\r") { /* abaikan */ }
        else if (ch === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
        else field += ch;
      }
      if (field !== "" || row.length) { row.push(field); rows.push(row); }
      return rows;
    }

    function parseMapelCsv(text) {
      const raw = parseCsvText(text);
      if (!raw.length) return null;
      const header = raw[0].map((h) => String(h || "").trim().toLowerCase().replace(/\s+/g, " "));
      const findCol = (names) => header.findIndex((h) => names.includes(h));
      const iNama = findCol(["nama mapel", "mapel", "nama", "mata pelajaran"]);
      const iMateri = findCol(["materi", "materi mapel", "daftar materi"]);
      if (iNama === -1) return null;
      const out = [];
      for (let r = 1; r < raw.length; r++) {
        const cells = raw[r];
        if (!cells.some((c) => String(c).trim() !== "")) continue; // lewati baris kosong
        const nama = String(cells[iNama] ?? "").trim();
        const materi = (iMateri >= 0 ? String(cells[iMateri] ?? "") : "")
          .split("|").map((s) => s.trim()).filter(Boolean);
        out.push({ nama, materi });
      }
      return out;
    }

    const importBtn = document.getElementById("btnImportMapel");
    const csvInput = document.getElementById("mapelCsvInput");
    if (importBtn && csvInput) {
      importBtn.addEventListener("click", () => {
        csvInput.value = "";
        csvInput.click();
      });
      csvInput.addEventListener("change", async () => {
        const file = csvInput.files && csvInput.files[0];
        if (!file) return;
        try {
          const rowsImport = parseMapelCsv(await file.text());
          if (!rowsImport || !rowsImport.length) {
            alert("File CSV kosong atau kolomnya tidak dikenali.\nPastikan baris pertama adalah header: Nama Mapel, Materi\n(Pisahkan beberapa materi dalam satu sel dengan tanda |)");
            return;
          }
          if (!confirm(`Akan mengimpor ${rowsImport.length} baris mapel dari "${file.name}". Lanjutkan?`)) return;

          const res = await fetch("/api/mapel/import", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ rows: rowsImport }),
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok && data.ok) {
            loadRows();
            let msg = `Impor selesai.\nMapel baru: ${data.imported}\nMateri ditambahkan: ${data.materi}\nBaris dilewati: ${data.skipped}`;
            if (data.errors && data.errors.length) msg += "\n\nCatatan:\n" + data.errors.join("\n");
            alert(msg);
          } else {
            alert(data.message || "Gagal mengimpor data.");
          }
        } catch (err) {
          alert("Gagal membaca file: " + err.message);
        }
      });
    }

    loadRows();
  }

  // ---------- Rekap Siswa: laporan kehadiran per bulan ----------
  // Sumber data: master data siswa (NIS/nama/JK) + detail daftar hadir (H/S/I/A).
  function initRekapSiswa() {
    const tbody = document.getElementById("rekapBody");
    const monthSel = document.getElementById("rekapMonth");
    const yearSel = document.getElementById("rekapYear");
    const kelasSel = document.getElementById("rekapKelas");
    const angkatanSel = document.getElementById("rekapAngkatan");
    const filterReset = document.getElementById("rekapFilterReset");
    const exportBtn = document.getElementById("btnExportRekap");
    const pager = createPager("rekapPagination", renderRows);

    if (!tbody) return;

    let siswaRows = [];
    let jurnalRows = [];

    function escapeHtml(s) {
      return String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
        ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    }
    // Minggu ke berapa dalam 1 bulan: tanggal 1-7 = M1, 8-14 = M2, dst.
    const weekOf = (day) => Math.min(5, Math.max(1, Math.ceil(day / 7)));
    function statusOf(pct) {
      if (pct >= 90) return { label: "Sangat Baik", cls: "chip-done" };
      if (pct >= 80) return { label: "Baik", cls: "chip-bk" };
      if (pct >= 70) return { label: "Cukup", cls: "chip-monitor" };
      return { label: "Kurang", cls: "chip-eskalasi" };
    }

    function populateYears() {
      if (!yearSel) return;
      const cur = yearSel.value;
      const years = [...new Set(
        jurnalRows.map((r) => (/^(\d{4})/.exec(String(r.tanggal || "")) || [])[1]).filter(Boolean)
      )].sort();
      yearSel.innerHTML = '<option value="">Semua Tahun</option>' +
        years.map((y) => `<option value="${y}">${y}</option>`).join("");
      if (years.includes(cur)) yearSel.value = cur;
    }

    function populateKelas() {
      if (!kelasSel) return;
      const cur = kelasSel.value;
      const kelas = [...new Set(
        siswaRows.map((s) => String(s.kelas || "").trim()).filter(Boolean)
      )].sort((a, b) => a.localeCompare(b, "id", { sensitivity: "base" }));
      kelasSel.innerHTML = '<option value="">Semua Kelas</option>' +
        kelas.map((k) => `<option value="${escapeHtml(k)}">${escapeHtml(k)}</option>`).join("");
      if (kelas.includes(cur)) kelasSel.value = cur;
    }

    function populateAngkatan() {
      if (!angkatanSel) return;
      const cur = angkatanSel.value;
      const list = [...new Set(
        siswaRows.map((s) => String(s.tahun || "").trim()).filter(Boolean)
      )].sort((a, b) => b.localeCompare(a, "id", { numeric: true }));
      angkatanSel.innerHTML = '<option value="">Semua Angkatan</option>' +
        list.map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join("");
      if (list.includes(cur)) angkatanSel.value = cur;
    }

    function computeRows() {
      const year = yearSel ? yearSel.value : "";
      const month = monthSel ? monthSel.value : "";
      const kelasFilter = kelasSel ? kelasSel.value : "";
      const angkatanFilter = angkatanSel ? angkatanSel.value : "";

      // Kumpulkan status per siswa (dari detail daftar hadir) pada periode terpilih
      const per = new Map();
      for (const j of jurnalRows) {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(j.tanggal || ""));
        if (!m) continue;
        if (year && m[1] !== year) continue;
        if (month && m[2] !== month) continue;
        let detail = [];
        try { detail = j.detail ? JSON.parse(j.detail) : []; } catch { detail = []; }
        if (!detail.length) continue;
        const w = weekOf(Number(m[3])) - 1;
        for (const d of detail) {
          const key = d.siswa_id != null ? "id:" + d.siswa_id : "nm:" + String(d.nama || "").trim().toLowerCase();
          let agg = per.get(key);
          if (!agg) { agg = { key, nama: d.nama || "", m: [0, 0, 0, 0, 0], H: 0, I: 0, S: 0, A: 0 }; per.set(key, agg); }
          const st = ["H", "S", "I", "A"].includes(d.status) ? d.status : "H";
          if (st === "H") { agg.H++; agg.m[w]++; }
          else if (st === "S") agg.S++;
          else if (st === "I") agg.I++;
          else agg.A++;
        }
      }

      function makeRow(s, agg) {
        const m = agg ? agg.m : [0, 0, 0, 0, 0];
        const H = agg ? agg.H : 0, I = agg ? agg.I : 0, S = agg ? agg.S : 0, A = agg ? agg.A : 0;
        const total = H + I + S + A;
        const pct = total ? (H / total) * 100 : 0;
        return {
          nis: s ? s.nis : "-",
          nama: s ? s.nama : (agg && agg.nama) || "(tidak dikenal)",
          jk: s ? s.jk : "-",
          m, H, I, S, A,
          pct,
          status: statusOf(pct),
        };
      }

      // Tampilkan SEMUA siswa; siswa tanpa data kehadiran dihitung 0.
      const out = [];
      const used = new Set();
      for (const s of siswaRows) {
        if (kelasFilter && String(s.kelas || "") !== kelasFilter) continue;
        if (angkatanFilter && String(s.tahun || "") !== angkatanFilter) continue;
        const kId = "id:" + s.id;
        const kNm = "nm:" + String(s.nama || "").trim().toLowerCase();
        const agg = per.get(kId) || per.get(kNm) || null;
        if (per.has(kId)) used.add(kId);
        if (per.has(kNm)) used.add(kNm);
        out.push(makeRow(s, agg));
      }
      // Entri kehadiran milik siswa yang sudah tidak ada di master data
      if (!kelasFilter && !angkatanFilter) {
        for (const agg of per.values()) {
          if (used.has(agg.key)) continue;
          out.push(makeRow(null, agg));
        }
      }
      out.sort((a, b) => String(a.nama).localeCompare(String(b.nama), "id", { sensitivity: "base" }));
      return out;
    }

    function renderRows() {
      const list = computeRows();
      if (!list.length) {
        tbody.innerHTML = '<tr><td colspan="14" class="empty-row">Belum ada data kehadiran pada periode ini.</td></tr>';
        pager.render(0);
        return;
      }
      const view = pager.view(list, !!((monthSel && monthSel.value) || (yearSel && yearSel.value) || (kelasSel && kelasSel.value) || (angkatanSel && angkatanSel.value)));
      tbody.innerHTML = view.rows.map((r) => `<tr>
        <td>${escapeHtml(r.nis || "-")}</td>
        <td>${escapeHtml(r.nama)}</td>
        <td>${escapeHtml(r.jk || "-")}</td>
        ${r.m.map((n) => `<td>${n}</td>`).join("")}
        <td>${r.H}</td>
        <td>${r.I}</td>
        <td>${r.S}</td>
        <td>${r.A}</td>
        <td>${r.pct.toFixed(1)}%</td>
        <td><span class="chip ${r.status.cls}">${r.status.label}</span></td>
      </tr>`).join("");
    }

    function loadData() {
      Promise.all([
        fetch("/api/siswa").then((r) => r.json()).catch(() => ({})),
        fetch("/api/jurnal").then((r) => r.json()).catch(() => ({})),
      ]).then(([ds, dj]) => {
        siswaRows = (ds && ds.data) || [];
        jurnalRows = (dj && dj.data) || [];
        populateYears();
        populateKelas();
        populateAngkatan();
        renderRows();
      });
    }

    function exportExcel() {
      if (typeof ExcelJS === "undefined") { alert("Library export (ExcelJS) belum termuat."); return; }
      const list = computeRows();
      if (!list.length) { alert("Tidak ada data untuk diexport."); return; }
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet("Rekap Siswa");
      ws.columns = [
        { header: "NIS", key: "nis", width: 14 },
        { header: "Nama Siswa", key: "nama", width: 30 },
        { header: "Jenis Kelamin", key: "jk", width: 8 },
        { header: "M1", key: "m1", width: 6 },
        { header: "M2", key: "m2", width: 6 },
        { header: "M3", key: "m3", width: 6 },
        { header: "M4", key: "m4", width: 6 },
        { header: "M5", key: "m5", width: 6 },
        { header: "H", key: "H", width: 6 },
        { header: "I", key: "I", width: 6 },
        { header: "S", key: "S", width: 6 },
        { header: "A", key: "A", width: 6 },
        { header: "%", key: "pct", width: 8 },
        { header: "Status", key: "status", width: 14 },
      ];
      list.forEach((r) => ws.addRow({
        nis: r.nis || "",
        nama: r.nama,
        jk: r.jk || "",
        m1: r.m[0], m2: r.m[1], m3: r.m[2], m4: r.m[3], m5: r.m[4],
        H: r.H, I: r.I, S: r.S, A: r.A,
        pct: Number(r.pct.toFixed(1)),
        status: r.status.label,
      }));
      ws.getRow(1).font = { bold: true };

      const d = new Date();
      const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      wb.xlsx.writeBuffer()
        .then((buf) => {
          const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `rekap_siswa_${stamp}.xlsx`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
        })
        .catch(() => alert("Gagal mengexport."));
    }

    if (monthSel) monthSel.addEventListener("change", () => { pager.reset(); renderRows(); });
    if (yearSel) yearSel.addEventListener("change", () => { pager.reset(); renderRows(); });
    if (kelasSel) kelasSel.addEventListener("change", () => { pager.reset(); renderRows(); });
    if (angkatanSel) angkatanSel.addEventListener("change", () => { pager.reset(); renderRows(); });
    if (filterReset) {
      filterReset.addEventListener("click", () => {
        if (monthSel) monthSel.value = "";
        if (yearSel) yearSel.value = "";
        if (kelasSel) kelasSel.value = "";
        if (angkatanSel) angkatanSel.value = "";
        pager.reset();
        renderRows();
      });
    }
    if (exportBtn) exportBtn.addEventListener("click", exportExcel);
    // Ikut menyegarkan saat data kehadiran berubah dari halaman lain
    document.addEventListener("jurnal:reload", loadData);
    document.addEventListener("daftarhadir:reload", loadData);

    loadData();
  }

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

    const PAGE_SIZE = 50;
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

      // Saat mencari: tampilkan semua hasil tanpa paging.
      let totalPages = 0;
      let pageRows;
      if (searchTerm) {
        pageRows = rows;
        if (pagination) pagination.innerHTML = "";
      } else {
        totalPages = Math.ceil(total / PAGE_SIZE);
        if (currentPage > totalPages) currentPage = totalPages;
        const start = (currentPage - 1) * PAGE_SIZE;
        pageRows = rows.slice(start, start + PAGE_SIZE);
      }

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
                <button type="button" class="btn-edit" data-id="${r.id}" title="Edit" aria-label="Edit">✏️</button>
                <button type="button" class="btn-delete" data-id="${r.id}" title="Hapus" aria-label="Hapus">🗑️</button>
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
        if (obj.tanggal_lahir !== undefined) obj.tanggal_lahir = normalizeTanggalLahir(obj.tanggal_lahir);
        rows.push(obj);
      }
      return rows;
    }

    function normalizeHeader(h) {
      return String(h || "").trim().toLowerCase().replace(/\s+/g, " ");
    }

    // Ubah tanggal lahir dari CSV (DD/MM/YYYY, DD-MM-YYYY, dsb.) ke YYYY-MM-DD
    function normalizeTanggalLahir(v) {
      const s = String(v || "").trim();
      if (!s) return "";
      let m = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/.exec(s);
      if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
      m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
      if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
      return s; // biarkan apa adanya; server akan memvalidasi
    }

    // Parser CSV sederhana: mendukung kutipan "...", pemisah koma/titik-koma/tab, dan baris baru
    function parseCsv(text) {
      text = String(text).replace(/^﻿/, ""); // buang BOM UTF-8 dari Excel
      const delim = detectDelimiter(text);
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
        } else if (ch === delim) {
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

    // Deteksi pemisah dari baris pertama (di luar tanda kutip): , ; tab atau |
    function detectDelimiter(text) {
      const firstLine = text.split(/\r?\n/, 1)[0] || "";
      const candidates = [",", ";", "\t", "|"];
      let best = ",", bestCount = 0;
      for (const d of candidates) {
        let count = 0, inQuotes = false;
        for (let i = 0; i < firstLine.length; i++) {
          const ch = firstLine[i];
          if (ch === '"') inQuotes = !inQuotes;
          else if (!inQuotes && ch === d) count++;
        }
        if (count > bestCount) { bestCount = count; best = d; }
      }
      return best;
    }

    function reportImport(data) {
      const n = data.imported || 0;
      const skipped = data.skipped || 0;
      const errs = data.errors || [];
      const list = errs.slice(0, 10).map((e) => `Baris ${e.row}: ${formatFieldErrors(e.fieldErrors)}`);
      const more = errs.length > 10 ? `\n… dan ${errs.length - 10} baris lainnya.` : "";
      const skipNote = skipped ? ` ${skipped} baris dilewati (NIS sudah ada).` : "";
      if (n && !errs.length) {
        alert(`Berhasil mengimpor ${n} siswa.${skipNote}`);
      } else if (n) {
        alert(`Berhasil ${n} siswa, ${errs.length} baris gagal.${skipNote}\n\n${list.join("\n")}${more}`);
      } else if (skipped && !errs.length) {
        alert(`Tidak ada data baru.${skipNote}`);
      } else {
        alert(`Tidak ada baris yang berhasil diimpor.${skipNote}\n\n${list.join("\n")}${more}`);
      }
    }

    function formatFieldErrors(fe) {
      return Object.values(fe || {}).join("; ");
    }

    loadSiswa();
  }

  function initFotoKBM() {
    const modal = document.getElementById("fotoModal");
    const openBtn = document.getElementById("btnAddFoto");
    const closeBtn = document.getElementById("fotoModalClose");
    const cancelBtn = document.getElementById("fotoCancel");
    const form = document.getElementById("fotoForm");
    const formError = document.getElementById("fotoFormError");
    const submitBtn = document.getElementById("fotoSubmit");
    const fileInput = document.getElementById("f_foto");
    const preview = document.getElementById("fotoPreview");
    const grid = document.getElementById("fotoGrid");
    const viewer = document.getElementById("fotoViewer");
    const viewerClose = document.getElementById("fotoViewerClose");
    const viewerImg = document.getElementById("fotoViewerImg");
    const viewerEdit = document.getElementById("fotoViewerEdit");
    const viewerDelete = document.getElementById("fotoViewerDelete");
    const pager = createPager("fotoPagination", renderFotos);
    const kelasSelect = document.getElementById("f_kelas");
    const angkatanSelect = document.getElementById("f_angkatan");
    const mapelSelect = document.getElementById("f_mapel");
    const materiSelect = document.getElementById("f_materi");

    if (!modal || !openBtn || !grid) return;

    let editingId = null;      // null = tambah baru; angka = edit info foto
    let fotoRows = [];
    let currentImageData = ""; // dataURL base64 foto terkompresi (untuk unggah baru)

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
    const fotoUrl = (f) => `/uploads/foto_kbm/${encodeURIComponent(f.file)}`;

    // ---------- Filter bulan & tahun ----------
    const monthSel = document.getElementById("fotoMonth");
    const yearSel = document.getElementById("fotoYear");
    const filterReset = document.getElementById("fotoFilterReset");
    const exportBtn = document.getElementById("btnExportFoto");

    function getFilteredFotos() {
      const month = monthSel ? monthSel.value : "";
      const year = yearSel ? yearSel.value : "";
      if (!month && !year) return fotoRows;
      return fotoRows.filter((r) => {
        const m = /^(\d{4})-(\d{2})/.exec(String(r.tanggal || ""));
        if (!m) return false;
        if (year && m[1] !== year) return false;
        if (month && m[2] !== month) return false;
        return true;
      });
    }
    function populateYears() {
      if (!yearSel) return;
      const cur = yearSel.value;
      const years = [...new Set(
        fotoRows.map((r) => (/^(\d{4})/.exec(String(r.tanggal || "")) || [])[1]).filter(Boolean)
      )].sort();
      yearSel.innerHTML = '<option value="">Semua Tahun</option>' +
        years.map((y) => `<option value="${y}">${y}</option>`).join("");
      if (years.includes(cur)) yearSel.value = cur;
    }
    function applyFilter() { renderFotos(); }
    if (monthSel) monthSel.addEventListener("change", () => { pager.reset(); applyFilter(); });
    if (yearSel) yearSel.addEventListener("change", () => { pager.reset(); applyFilter(); });
    if (filterReset) {
      filterReset.addEventListener("click", function () {
        if (monthSel) monthSel.value = "";
        if (yearSel) yearSel.value = "";
        pager.reset();
        applyFilter();
      });
    }

    // ---------- Export Excel dengan foto ter-embed (.xlsx / ExcelJS) ----------
    // Catatan: pendekatan lama (.xls HTML berisi <img src="data:...">) tidak
    // menampilkan foto di Excel karena Excel tidak merender data URI base64.
    // SheetJS Community Edition juga TIDAK punya API addImage (fitur berbayar),
    // jadi kita pakai ExcelJS agar gambar tersimpan sebagai objek gambar asli.

    // Ambil gambar sebagai dataURL (fetch menyertakan cookie sesi)
    function toDataUrl(url) {
      return fetch(url)
        .then((res) => {
          if (!res.ok) throw new Error("Gagal memuat foto");
          return res.blob();
        })
        .then(
          (blob) =>
            new Promise((resolve, reject) => {
              const fr = new FileReader();
              fr.onload = () => resolve(fr.result);
              fr.onerror = () => reject(new Error("Gagal membaca foto"));
              fr.readAsDataURL(blob);
            })
        );
    }

    // Ekstensi gambar dari data URI (mis. "data:image/png;base64,..." -> "png")
    function imageExtFromDataUrl(dataUrl) {
      const m = /^data:image\/([a-zA-Z0-9.+-]+)/.exec(dataUrl || "");
      if (!m) return "jpeg";
      const t = m[1].toLowerCase();
      if (t.includes("png")) return "png";
      if (t.includes("gif")) return "gif";
      if (t.includes("bmp")) return "bmp";
      if (t.includes("svg")) return "svg";
      return "jpeg"; // jpeg/jpg/webp -> turunkan ke jpeg (ExcelJS tidak dukung webp)
    }

    async function exportFotos() {
      if (typeof ExcelJS === "undefined") {
        alert("Library export (ExcelJS) belum termuat. Muat ulang halaman.");
        return;
      }
      const rows = getFilteredFotos();
      if (!rows.length) { alert("Tidak ada data foto untuk diexport."); return; }

      const imgs = await Promise.all(rows.map((r) => toDataUrl(fotoUrl(r)).catch(() => "")));

      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet("Foto KBM");

      // Lebar kolom
      ws.columns = [
        { width: 5 },   // No
        { width: 16 },  // Foto
        { width: 14 },  // Tanggal
        { width: 12 },  // Kelas
        { width: 14 },  // Tahun Angkatan
        { width: 28 },  // Mata Pelajaran
        { width: 24 },  // Materi
        { width: 32 },  // Kegiatan
        { width: 40 },  // Keterangan
      ];

      // Header
      ws.addRow(["No", "Foto", "Tanggal", "Kelas", "Tahun Angkatan", "Mata Pelajaran", "Materi", "Kegiatan", "Keterangan"]);

      // Data (kolom "Foto" dibiarkan kosong, diisi lewat ws.addImage)
      rows.forEach((r, i) => {
        ws.addRow([
          i + 1,
          "",
          formatTanggal(r.tanggal),
          r.kelas || "",
          r.angkatan || "",
          r.mapel || "",
          r.materi || "",
          r.kegiatan || "",
          r.keterangan || "",
        ]);
      });

      // Tinggi baris header & data agar foto (120 px) tidak tertutup
      ws.getRow(1).height = 22;
      for (let i = 2; i <= rows.length + 1; i++) ws.getRow(i).height = 90;

      // Tempel foto ke kolom B (indeks 1) pada tiap baris data
      imgs.forEach((b64, i) => {
        if (!b64) return;
        try {
          const id = wb.addImage({ base64: b64, extension: imageExtFromDataUrl(b64) });
          ws.addImage(id, {
            tl: { col: 1, row: i + 1 },  // kolom B, baris data ke-(i+1)
            ext: { width: 160, height: 120 },
          });
        } catch (err) {
          console.error("Gagal menyisipkan foto baris ke-" + (i + 1), err);
        }
      });

      const d = new Date();
      const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

      // Tulis buffer lalu unduh sebagai .xlsx
      const buf = await wb.xlsx.writeBuffer();
      const blob = new Blob([buf], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `foto_kbm_${stamp}.xlsx`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }
    if (exportBtn) exportBtn.addEventListener("click", exportFotos);

    function openModal(title) {
      modal.querySelector(".modal-header h3").textContent = title;
      modal.classList.add("show");
      modal.setAttribute("aria-hidden", "false");
    }
    function clearFormError() {
      if (formError) { formError.textContent = ""; formError.classList.remove("show"); }
      form.querySelectorAll(".field.invalid").forEach((f) => f.classList.remove("invalid"));
      form.querySelectorAll(".error").forEach((el) => (el.textContent = ""));
    }
    function showFormError(msg) {
      if (!formError) return;
      formError.textContent = msg;
      formError.classList.add("show");
    }
    function setErr(name, msg) {
      const input = form.querySelector(`[name="${name}"]`);
      if (!input) return;
      const f = input.closest(".field");
      if (f) f.classList.add("invalid");
      const err = f ? f.querySelector(".error") : null;
      if (err) err.textContent = msg;
    }
    function resetForm() {
      form.reset();
      clearFormError();
      if (preview) { preview.style.display = "none"; preview.src = ""; }
      currentImageData = "";
    }
    function closeModal() {
      modal.classList.remove("show");
      modal.setAttribute("aria-hidden", "true");
      editingId = null;
      resetForm();
    }
    closeBtn.addEventListener("click", closeModal);
    cancelBtn.addEventListener("click", closeModal);
    modal.addEventListener("click", (e) => { if (e.target === modal) closeModal(); });

    // Isi dropdown kelas dari master data siswa
    async function loadKelas() {
      if (!kelasSelect) return;
      try {
        const res = await fetch("/api/kelas");
        if (res.status === 401) return;
        const data = await res.json();
        const list = (data && data.data) || [];
        const cur = kelasSelect.value;
        kelasSelect.innerHTML =
          '<option value="">— Pilih Kelas —</option>' +
          list.map((k) => `<option value="${escapeHtml(k)}">${escapeHtml(k)}</option>`).join("");
        if (list.includes(cur)) kelasSelect.value = cur;
      } catch { /* abaikan */ }
    }

    // Isi dropdown Tahun Angkatan dari master data siswa (opsional difilter kelas)
    async function loadAngkatan(kelas, selected) {
      if (!angkatanSelect) return;
      try {
        const res = await fetch("/api/siswa");
        if (res.status === 401) return;
        const data = await res.json();
        const list = (data && data.data) || [];
        const years = [...new Set(
          list
            .filter((s) => !kelas || String(s.kelas) === String(kelas))
            .map((s) => String(s.tahun || "").trim())
            .filter(Boolean)
        )].sort((a, b) => b.localeCompare(a, "id", { numeric: true }));
        const cur = selected !== undefined ? selected : angkatanSelect.value;
        angkatanSelect.innerHTML = '<option value="">— Pilih Angkatan —</option>' +
          years.map((y) => `<option value="${escapeHtml(y)}">${escapeHtml(y)}</option>`).join("");
        if (cur && years.includes(cur)) angkatanSelect.value = cur;
      } catch { /* abaikan */ }
    }

    // Kompres foto di sisi klien agar payload kecil (maks 1280px, JPEG 0.8)
    function compressImage(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const img = new Image();
          img.onload = () => {
            const MAX = 1280;
            let w = img.width, h = img.height;
            if (w > MAX || h > MAX) {
              const ratio = Math.min(MAX / w, MAX / h);
              w = Math.round(w * ratio);
              h = Math.round(h * ratio);
            }
            const canvas = document.createElement("canvas");
            canvas.width = w;
            canvas.height = h;
            canvas.getContext("2d").drawImage(img, 0, 0, w, h);
            resolve(canvas.toDataURL("image/jpeg", 0.8));
          };
          img.onerror = () => reject(new Error("Gagal membaca gambar."));
          img.src = reader.result;
        };
        reader.onerror = () => reject(new Error("Gagal membaca file."));
        reader.readAsDataURL(file);
      });
    }

    // Pratinjau saat memilih file
    const MAX_FOTO_BYTES = 1024 * 1024; // batas ukuran foto: 1 MB
    if (fileInput) {
      fileInput.addEventListener("change", async function () {
        const file = fileInput.files && fileInput.files[0];
        if (!file) { currentImageData = ""; if (preview) preview.style.display = "none"; return; }
        if (file.size > MAX_FOTO_BYTES) {
          setErr("foto", "Ukuran foto maksimal 1 MB.");
          currentImageData = "";
          if (preview) preview.style.display = "none";
          fileInput.value = "";
          return;
        }
        try {
          currentImageData = await compressImage(file);
          if (preview) { preview.src = currentImageData; preview.style.display = "block"; }
        } catch (e) {
          setErr("foto", e.message);
        }
      });
    }

    // Tombol + Tambah Foto
    openBtn.addEventListener("click", function () {
      editingId = null;
      resetForm();
      if (fileInput) fileInput.value = "";
      submitBtn.textContent = "Simpan";
      loadKelas().then(() => loadAngkatan(""));
      loadMapelMaster().then(() => {
        fillMapelSelect(mapelSelect);
        fillMateriSelect(materiSelect, "");
      });
      openModal("Tambah Foto");
    });
    if (mapelSelect) mapelSelect.addEventListener("change", () => fillMateriSelect(materiSelect, mapelSelect.value));
    if (kelasSelect) kelasSelect.addEventListener("change", () => loadAngkatan(kelasSelect.value));

    // Simpan (tambah / edit)
    form.addEventListener("submit", async function (e) {
      e.preventDefault();
      clearFormError();
      const tanggal = form.tanggal.value.trim();
      const kelas = form.kelas.value;
      const angkatan = form.angkatan.value;
      const mapel = form.mapel.value.trim();
      const materi = form.materi.value.trim();
      const kegiatan = form.kegiatan.value.trim();
      const keterangan = form.keterangan.value.trim();

      let ok = true;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) { setErr("tanggal", "Tanggal wajib diisi."); ok = false; }
      if (!kelas) { setErr("kelas", "Kelas wajib dipilih."); ok = false; }
      if (!angkatan) { setErr("angkatan", "Tahun Angkatan wajib dipilih."); ok = false; }
      if (!mapel) { setErr("mapel", "Mata Pelajaran wajib dipilih."); ok = false; }
      if (!materi) { setErr("materi", "Materi wajib dipilih."); ok = false; }
      if (!kegiatan) { setErr("kegiatan", "Kegiatan wajib diisi."); ok = false; }
      if (!editingId && !currentImageData) { setErr("foto", "Pilih file foto."); ok = false; }
      if (!ok) return;

      submitBtn.disabled = true;
      submitBtn.textContent = "Menyimpan...";
      try {
        const url = editingId ? `/api/foto/${editingId}` : "/api/foto";
        const method = editingId ? "PUT" : "POST";
        const payload = { tanggal, kelas, angkatan, mapel, materi, kegiatan, keterangan };
        if (!editingId) payload.image = currentImageData;
        const res = await fetch(url, {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) {
          closeModal();
          loadFotos();
          return;
        }
        showFormError(data.message || "Gagal menyimpan. Coba lagi.");
      } catch {
        showFormError("Tidak dapat terhubung ke server.");
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = editingId ? "Simpan Perubahan" : "Simpan";
      }
    });

    // Hapus foto
    async function deleteFoto(row) {
      if (!confirm("Hapus foto ini?")) return;
      try {
        const res = await fetch(`/api/foto/${row.id}`, { method: "DELETE" });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) {
          closeViewer();
          loadFotos();
        } else {
          alert(data.message || "Gagal menghapus foto.");
        }
      } catch {
        alert("Tidak dapat terhubung ke server.");
      }
    }
    viewerDelete.addEventListener("click", function () {
      const row = fotoRows.find((r) => r.id === editingId);
      if (row) deleteFoto(row);
    });

    // Muat daftar foto
    async function loadFotos() {
      if (!grid) return;
      try {
        const res = await fetch("/api/foto");
        if (res.status === 401) { location.replace("/"); return; }
        const data = await res.json();
        fotoRows = (data && data.data) || [];
        populateYears();
        renderFotos();
      } catch {
        grid.innerHTML = '<p class="foto-empty">Gagal memuat foto.</p>';
      }
    }

    function renderFotos() {
      if (!grid) return;
      const rows = getFilteredFotos();
      if (!fotoRows.length) {
        grid.innerHTML = '<p class="foto-empty">Belum ada foto KBM. Klik "+ Tambah Foto" untuk menambah.</p>';
        pager.render(0);
        return;
      }
      if (!rows.length) {
        grid.innerHTML = '<p class="foto-empty">Tidak ada foto pada bulan/tahun terpilih.</p>';
        pager.render(0);
        return;
      }
      const view = pager.view(rows, !!((monthSel && monthSel.value) || (yearSel && yearSel.value)));
      grid.innerHTML = view.rows.map((r) => `
        <div class="foto-card" data-id="${r.id}">
          <img class="foto-thumb" src="${fotoUrl(r)}" alt="${escapeHtml(r.kegiatan || "Foto KBM")}" loading="lazy" />
          <div class="foto-caption">
            <div class="fc-title">${escapeHtml(r.kegiatan || "Tanpa kegiatan")}</div>
            <div class="fc-sub">${escapeHtml(r.tanggal || "")} · ${escapeHtml(r.kelas || "-")}</div>
          </div>
        </div>`).join("");

      grid.querySelectorAll(".foto-card").forEach((card) => {
        card.addEventListener("click", () => openViewer(Number(card.dataset.id)));
      });
    }

    // Popup lihat detail foto
    function openViewer(id) {
      const row = fotoRows.find((r) => r.id === id);
      if (!row) return;
      editingId = id;
      viewerImg.src = fotoUrl(row);
      document.getElementById("vi_tanggal").textContent = formatTanggal(row.tanggal);
      document.getElementById("vi_kelas").textContent = row.kelas || "-";
      document.getElementById("vi_angkatan").textContent = row.angkatan || "-";
      document.getElementById("vi_mapel").textContent = row.mapel || "-";
      document.getElementById("vi_materi").textContent = row.materi || "-";
      document.getElementById("vi_kegiatan").textContent = row.kegiatan || "-";
      document.getElementById("vi_keterangan").textContent = row.keterangan || "-";
      viewer.classList.add("show");
      viewer.setAttribute("aria-hidden", "false");
    }
    function closeViewer() {
      viewer.classList.remove("show");
      viewer.setAttribute("aria-hidden", "true");
      editingId = null;
    }
    viewerClose.addEventListener("click", closeViewer);
    viewer.addEventListener("click", (e) => { if (e.target === viewer) closeViewer(); });

    // Edit info foto dari viewer (tanpa mengganti berkas)
    viewerEdit.addEventListener("click", function () {
      const row = fotoRows.find((r) => r.id === editingId);
      if (!row) return;
      closeViewer();
      editingId = row.id;
      resetForm();
      if (fileInput) fileInput.value = "";
      form.tanggal.value = row.tanggal || "";
      form.kegiatan.value = row.kegiatan || "";
      form.keterangan.value = row.keterangan || "";
      submitBtn.textContent = "Simpan Perubahan";
      loadKelas().then(() => { if (row.kelas) form.kelas.value = row.kelas; });
      loadAngkatan(row.kelas || "", row.angkatan || "");
      loadMapelMaster().then(() => {
        fillMapelSelect(mapelSelect, row.mapel || "");
        fillMateriSelect(materiSelect, row.mapel || "", row.materi || "");
      });
      openModal("Edit Foto");
    });

    loadFotos();
  }

  // ---------- Guru Wali (Penanganan Siswa) ----------
  function initPenanganan() {
    const modal = document.getElementById("penangananModal");
    const openBtn = document.getElementById("btnAddPenanganan");
    const closeBtn = document.getElementById("penangananModalClose");
    const cancelBtn = document.getElementById("penangananCancel");
    const form = document.getElementById("penangananForm");
    const formError = document.getElementById("penangananFormError");
    const submitBtn = document.getElementById("penangananSubmit");
    const tbody = document.getElementById("penangananBody");
    const siswaInput = document.getElementById("p_siswa");
    const siswaList = document.getElementById("p_siswaList");
    const kelasInput = document.getElementById("p_kelas");
    const fileInput = document.getElementById("p_foto");
    const preview = document.getElementById("p_fotoPreview");
    const removeWrap = document.getElementById("p_fotoRemoveWrap");
    const removeCheck = document.getElementById("p_fotoRemove");
    const statusFilter = document.getElementById("penStatus");
    const searchInput = document.getElementById("penSearch");
    const filterReset = document.getElementById("penFilterReset");
    const exportBtn = document.getElementById("btnExportPenanganan");
    const modalTitle = document.getElementById("penangananModalTitle");
    const pager = createPager("penangananPagination", renderRows);

    let rows = [];
    let editingId = null;      // null = tambah baru; angka = edit
    let currentImageData = ""; // data URL foto baru / pengganti
    let currentFile = "";      // nama berkas foto lama (mode edit)
    let studentList = [];      // daftar siswa (untuk pencarian)
    let studentMap = {};       // id siswa -> objek siswa
    let selectedSiswaId = null; // id siswa yang dipilih lewat pencarian

    const fotoUrl = (file) => `/uploads/penanganan/${encodeURIComponent(file)}`;

    // Ambil gambar sebagai dataURL (fetch menyertakan cookie sesi)
    function toDataUrl(url) {
      return fetch(url)
        .then((res) => {
          if (!res.ok) throw new Error("Gagal memuat foto");
          return res.blob();
        })
        .then(
          (blob) =>
            new Promise((resolve, reject) => {
              const fr = new FileReader();
              fr.onload = () => resolve(fr.result);
              fr.onerror = () => reject(new Error("Gagal membaca foto"));
              fr.readAsDataURL(blob);
            })
        );
    }

    // Ekstensi gambar dari data URI (mis. "data:image/png;base64,..." -> "png")
    function imageExtFromDataUrl(dataUrl) {
      const m = /^data:image\/([a-zA-Z0-9.+-]+)/.exec(dataUrl || "");
      if (!m) return "jpeg";
      const t = m[1].toLowerCase();
      if (t.includes("png")) return "png";
      if (t.includes("gif")) return "gif";
      if (t.includes("bmp")) return "bmp";
      if (t.includes("svg")) return "svg";
      return "jpeg"; // jpeg/jpg/webp -> turunkan ke jpeg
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

    function setErr(name, msg) {
      const el = document.getElementById("err_p_" + name);
      if (el) el.textContent = msg;
      const field = el ? el.closest(".field") : null;
      if (field) field.classList.toggle("invalid", !!msg);
    }
    function clearFormError() {
      if (formError) { formError.textContent = ""; formError.classList.remove("show"); }
      form.querySelectorAll(".field.invalid").forEach((f) => f.classList.remove("invalid"));
      form.querySelectorAll(".error").forEach((el) => (el.textContent = ""));
    }
    function showFormError(msg) {
      if (formError) { formError.textContent = msg; formError.classList.add("show"); }
    }

    // Kompres foto (sama seperti Foto KBM): maks 1280px, JPEG 0.8
    function compressPhoto(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const img = new Image();
          img.onload = () => {
            const MAX = 1280;
            let w = img.width, h = img.height;
            if (w > MAX || h > MAX) {
              const ratio = Math.min(MAX / w, MAX / h);
              w = Math.round(w * ratio);
              h = Math.round(h * ratio);
            }
            const canvas = document.createElement("canvas");
            canvas.width = w;
            canvas.height = h;
            canvas.getContext("2d").drawImage(img, 0, 0, w, h);
            resolve(canvas.toDataURL("image/jpeg", 0.8));
          };
          img.onerror = () => reject(new Error("Gagal membaca gambar."));
          img.src = reader.result;
        };
        reader.onerror = () => reject(new Error("Gagal membaca file."));
        reader.readAsDataURL(file);
      });
    }

    // ---------- Filter ----------
    function getFiltered() {
      const st = statusFilter ? statusFilter.value : "";
      const q = (searchInput ? searchInput.value : "").trim().toLowerCase();
      return rows.filter((r) => {
        if (st && r.status !== st) return false;
        if (q) {
          const hay = `${r.nama || ""} ${r.kelas || ""} ${r.permasalahan || ""} ${r.keterangan || ""}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    }

    function chipClass(status) {
      const s = String(status || "");
      if (s === "Selesai") return "done";
      if (s === "Eskalasi Wali Kelas") return "eskalasi";
      if (s === "Rujukan BK") return "bk";
      if (s === "Panggilan Orang Tua") return "ortu";
      return "monitor";
    }

    function renderRows() {
      if (!rows.length) {
        tbody.innerHTML = '<tr><td colspan="12" class="empty-row">Belum ada data penanganan. Klik "+ Tambah".</td></tr>';
        pager.render(0);
        return;
      }
      const list = getFiltered();
      if (!list.length) {
        tbody.innerHTML = '<tr><td colspan="12" class="empty-row">Tidak ada data sesuai filter.</td></tr>';
        pager.render(0);
        return;
      }
      const view = pager.view(list, !!((statusFilter && statusFilter.value) || (searchInput && searchInput.value)));
      tbody.innerHTML = view.rows
        .map((r, i) => {
          return `<tr>
            <td>${view.offset + i + 1}</td>
            <td>${formatTanggal(r.tanggal)}</td>
            <td>${escapeHtml(r.nama)}</td>
            <td>${escapeHtml(r.kelas)}</td>
            <td>${escapeHtml(r.aspek || "")}</td>
            <td>${escapeHtml(r.permasalahan || "")}</td>
            <td>${escapeHtml(r.arahan || "")}</td>
            <td>${r.batas_waktu ? formatTanggal(r.batas_waktu) : ""}</td>
            <td><span class="chip chip-${chipClass(r.status)}">${escapeHtml(r.status)}</span></td>
            <td>${escapeHtml(r.koordinasi || "")}</td>
            <td>${escapeHtml(r.keterangan || "")}</td>
            <td class="cell-actions">
              <button class="btn-edit" data-edit="${r.id}" title="Edit">✏️</button>
              <button class="btn-delete" data-del="${r.id}" title="Hapus">🗑️</button>
            </td>
          </tr>`;
        })
        .join("");
      tbody.querySelectorAll("[data-edit]").forEach((b) =>
        b.addEventListener("click", () => openEdit(Number(b.dataset.edit))));
      tbody.querySelectorAll("[data-del]").forEach((b) =>
        b.addEventListener("click", () => deleteRow(Number(b.dataset.del))));
    }

    // ---------- Data ----------
    function loadStudents() {
      return fetch("/api/siswa")
        .then((r) => r.json())
        .then((d) => {
          const list = (d && d.data) || [];
          studentList = list;
          studentMap = {};
          list.forEach((s) => { studentMap[s.id] = s; });
        })
        .catch(() => {});
    }

    // ---------- Pencarian siswa (autocomplete) ----------
    function searchStudents(q) {
      const query = (q || "").trim().toLowerCase();
      if (!query) return [];
      return studentList
        .filter((s) => {
          const hay = `${s.nama || ""} ${s.nis || ""} ${s.kelas || ""}`.toLowerCase();
          return hay.includes(query);
        })
        .slice(0, 12);
    }

    function hideSuggestions() {
      if (siswaList) { siswaList.innerHTML = ""; siswaList.style.display = "none"; }
    }

    function renderSuggestions() {
      if (!siswaList) return;
      const q = siswaInput.value;
      const matches = searchStudents(q);
      if (!q.trim() || !matches.length) { hideSuggestions(); return; }
      siswaList.innerHTML = matches
        .map((s) => {
          const meta = [s.kelas, s.nis].filter(Boolean).map((x) => escapeHtml(x)).join(" · ");
          return `<div class="autocomplete-item" data-id="${s.id}" role="option">
            <span>${escapeHtml(s.nama)}</span>
            <span class="autocomplete-meta">${meta}</span>
          </div>`;
        })
        .join("");
      siswaList.style.display = "block";
      siswaList.querySelectorAll(".autocomplete-item").forEach((item) => {
        item.addEventListener("mousedown", (e) => {
          e.preventDefault(); // cegah blur sebelum klik
          selectStudent(Number(item.dataset.id));
        });
      });
    }

    function selectStudent(id) {
      const s = studentMap[id];
      if (!s) return;
      selectedSiswaId = id;
      siswaInput.value = s.nama;
      kelasInput.value = s.kelas || "";
      hideSuggestions();
      setErr("siswa", "");
    }

    function onSiswaInput() {
      selectedSiswaId = null;
      kelasInput.value = "";
      setErr("siswa", "");
      renderSuggestions();
    }

    function loadRows() {
      return fetch("/api/penanganan")
        .then((r) => r.json())
        .then((d) => { rows = (d && d.data) || []; renderRows(); })
        .catch(() => {
          tbody.innerHTML = '<tr><td colspan="12" class="empty-row">Gagal memuat data.</td></tr>';
        });
    }

    // ---------- Modal ----------
    function openModal() {
      modal.classList.add("show");
      modal.setAttribute("aria-hidden", "false");
    }
    function resetForm() {
      form.reset();
      clearFormError();
      editingId = null;
      currentImageData = "";
      currentFile = "";
      selectedSiswaId = null;
      if (siswaInput) siswaInput.value = "";
      kelasInput.value = "";
      hideSuggestions();
      if (preview) { preview.style.display = "none"; preview.removeAttribute("src"); }
      if (removeWrap) removeWrap.style.display = "none";
      if (removeCheck) removeCheck.checked = false;
      submitBtn.textContent = "Simpan";
      if (modalTitle) modalTitle.textContent = "Tambah Penanganan";
    }
    function closeModal() {
      modal.classList.remove("show");
      modal.setAttribute("aria-hidden", "true");
      resetForm();
    }
    function openEdit(id) {
      const row = rows.find((r) => r.id === id);
      if (!row) return;
      editingId = id;
      currentFile = row.file || "";
      currentImageData = "";
      selectedSiswaId = null;
      form.reset();
      clearFormError();
      form.tanggal.value = row.tanggal || "";
      form.batas_waktu.value = row.batas_waktu || "";
      form.aspek.value = row.aspek || "";
      form.permasalahan.value = row.permasalahan || "";
      form.arahan.value = row.arahan || "";
      form.status.value = row.status || "Pemantauan";
      form.koordinasi.value = row.koordinasi || "";
      form.keterangan.value = row.keterangan || "";
      if (preview) { preview.style.display = "none"; preview.removeAttribute("src"); }
      if (removeWrap) removeWrap.style.display = currentFile ? "flex" : "none";
      if (removeCheck) removeCheck.checked = false;
      submitBtn.textContent = "Simpan Perubahan";
      if (modalTitle) modalTitle.textContent = "Edit Penanganan";
      // Isi siswa dari master data, lalu tampilkan kelas otomatis
      loadStudents().then(() => {
        if (row.siswa_id && studentMap[row.siswa_id]) {
          selectStudent(row.siswa_id);
        } else {
          selectedSiswaId = null;
          siswaInput.value = row.nama || "";
          kelasInput.value = row.kelas || "";
        }
      });
      openModal();
    }

    // ---------- Simpan ----------
    async function submitHandler(e) {
      e.preventDefault();
      clearFormError();
      const tanggal = form.tanggal.value.trim();
      const siswa_id = selectedSiswaId;
      const aspek = form.aspek.value.trim();
      const permasalahan = form.permasalahan.value.trim();
      const arahan = form.arahan.value.trim();
      const batas_waktu = form.batas_waktu.value.trim();
      const status = form.status.value;
      const koordinasi = form.koordinasi.value;
      const keterangan = form.keterangan.value.trim();

      let ok = true;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) { setErr("tanggal", "Tanggal wajib diisi."); ok = false; }
      if (!siswa_id) { setErr("siswa", "Pilih siswa."); ok = false; }
      if (!permasalahan) { setErr("permasalahan", "Permasalahan wajib diisi."); ok = false; }
      if (!ok) return;

      const payload = { tanggal, siswa_id, aspek, permasalahan, arahan, batas_waktu, status, koordinasi, keterangan };
      if (currentImageData) payload.image = currentImageData;
      if (editingId && removeCheck && removeCheck.checked) payload.removeImage = true;

      submitBtn.disabled = true;
      submitBtn.textContent = "Menyimpan...";
      try {
        const url = editingId ? `/api/penanganan/${editingId}` : "/api/penanganan";
        const method = editingId ? "PUT" : "POST";
        const res = await fetch(url, {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) { closeModal(); loadRows(); return; }
        if (data.fieldErrors) {
          Object.keys(data.fieldErrors).forEach((k) => setErr(k, data.fieldErrors[k]));
        }
        showFormError(data.message || "Gagal menyimpan. Coba lagi.");
      } catch {
        showFormError("Tidak dapat terhubung ke server.");
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = editingId ? "Simpan Perubahan" : "Simpan";
      }
    }

    async function deleteRow(id) {
      if (!confirm("Hapus data penanganan ini?")) return;
      try {
        const res = await fetch(`/api/penanganan/${id}`, { method: "DELETE" });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) loadRows();
        else alert(data.message || "Gagal menghapus data.");
      } catch {
        alert("Tidak dapat terhubung ke server.");
      }
    }

    // ---------- Export Excel (dengan foto ter-embed, sama seperti Foto KBM) ----------
    async function exportExcel() {
      if (typeof ExcelJS === "undefined") { alert("Library export (ExcelJS) belum termuat."); return; }
      const list = getFiltered();
      if (!list.length) { alert("Tidak ada data untuk diexport."); return; }

      // Muat foto (jika ada) sebagai dataURL
      const imgs = await Promise.all(
        list.map((r) => (r.file ? toDataUrl(fotoUrl(r.file)).catch(() => "") : Promise.resolve("")))
      );

      const header = ["No", "Tanggal", "Nama", "Kelas", "Aspek", "Permasalahan", "Arahan", "Batas Waktu", "Status", "Koordinasi", "Keterangan", "Foto"];
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet("Guru Wali");
      ws.columns = [
        { width: 5 }, { width: 14 }, { width: 24 }, { width: 10 }, { width: 18 },
        { width: 40 }, { width: 40 }, { width: 14 }, { width: 20 }, { width: 16 },
        { width: 30 }, { width: 16 },
      ];
      ws.addRow(header);
      list.forEach((r, i) => {
        ws.addRow([
          i + 1,
          formatTanggal(r.tanggal),
          r.nama || "",
          r.kelas || "",
          r.aspek || "",
          r.permasalahan || "",
          r.arahan || "",
          r.batas_waktu ? formatTanggal(r.batas_waktu) : "",
          r.status || "",
          r.koordinasi || "",
          r.keterangan || "",
          "", // kolom Foto diisi gambar lewat addImage
        ]);
      });

      // Tinggi baris agar foto tidak tertutup
      ws.getRow(1).height = 20;
      for (let i = 2; i <= list.length + 1; i++) ws.getRow(i).height = 90;

      // Tempel foto ke kolom L (indeks 11) pada tiap baris data
      imgs.forEach((b64, i) => {
        if (!b64) return;
        try {
          const id = wb.addImage({ base64: b64, extension: imageExtFromDataUrl(b64) });
          ws.addImage(id, {
            tl: { col: 11, row: i + 1 },
            ext: { width: 160, height: 120 },
          });
        } catch (err) {
          console.error("Gagal menyisipkan foto baris ke-" + (i + 1), err);
        }
      });

      const d = new Date();
      const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      wb.xlsx.writeBuffer()
        .then((buf) => {
          const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `guru_wali_${stamp}.xlsx`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
        })
        .catch(() => alert("Gagal mengexport."));
    }

    // ---------- Listener ----------
    if (openBtn) {
      openBtn.addEventListener("click", () => {
        resetForm();
        loadStudents();
        openModal();
      });
    }
    if (closeBtn) closeBtn.addEventListener("click", closeModal);
    if (cancelBtn) cancelBtn.addEventListener("click", closeModal);
    modal.addEventListener("click", (e) => { if (e.target === modal) closeModal(); });
    if (siswaInput) {
      siswaInput.addEventListener("input", onSiswaInput);
      siswaInput.addEventListener("focus", renderSuggestions);
      siswaInput.addEventListener("blur", () => setTimeout(hideSuggestions, 150));
      siswaInput.addEventListener("keydown", (e) => {
        const items = siswaList ? siswaList.querySelectorAll(".autocomplete-item") : [];
        if (e.key === "Enter" && items.length) {
          e.preventDefault();
          selectStudent(Number(items[0].dataset.id));
        } else if (e.key === "Escape") {
          hideSuggestions();
        }
      });
    }
    if (fileInput) {
      fileInput.addEventListener("change", async function () {
        const file = fileInput.files && fileInput.files[0];
        if (!file) { currentImageData = ""; if (preview) preview.style.display = "none"; return; }
        if (file.size > 1024 * 1024) {
          setErr("foto", "Ukuran foto maksimal 1 MB.");
          currentImageData = "";
          if (preview) preview.style.display = "none";
          fileInput.value = "";
          return;
        }
        try {
          currentImageData = await compressPhoto(file);
          if (preview) { preview.src = currentImageData; preview.style.display = "block"; }
        } catch (e) {
          setErr("foto", e.message);
        }
      });
    }
    form.addEventListener("submit", submitHandler);
    if (statusFilter) statusFilter.addEventListener("change", () => { pager.reset(); renderRows(); });
    if (searchInput) searchInput.addEventListener("input", () => { pager.reset(); renderRows(); });
    if (filterReset) {
      filterReset.addEventListener("click", () => {
        if (statusFilter) statusFilter.value = "";
        if (searchInput) searchInput.value = "";
        pager.reset();
        renderRows();
      });
    }
    if (exportBtn) exportBtn.addEventListener("click", exportExcel);

    loadRows();
  }

  // ---------- Budaya Positif ----------
  function initBudayaPositif() {
    const modal = document.getElementById("budayaModal");
    const openBtn = document.getElementById("btnAddBudaya");
    const closeBtn = document.getElementById("budayaModalClose");
    const cancelBtn = document.getElementById("budayaCancel");
    const form = document.getElementById("budayaForm");
    const formError = document.getElementById("budayaFormError");
    const submitBtn = document.getElementById("budayaSubmit");
    const grid = document.getElementById("budayaGrid");
    const viewer = document.getElementById("budayaViewer");
    const viewerClose = document.getElementById("budayaViewerClose");
    const viewerImg = document.getElementById("budayaViewerImg");
    const viewerEdit = document.getElementById("budayaViewerEdit");
    const viewerDelete = document.getElementById("budayaViewerDelete");
    const kelasSelect = document.getElementById("bp_kelas");
    const angkatanSelect = document.getElementById("bp_angkatan");
    const fileInput = document.getElementById("bp_foto");
    const preview = document.getElementById("bp_fotoPreview");
    const monthSel = document.getElementById("bpMonth");
    const yearSel = document.getElementById("bpYear");
    const filterReset = document.getElementById("bpFilterReset");
    const exportBtn = document.getElementById("btnExportBudaya");
    const modalTitle = document.getElementById("budayaModalTitle");
    const pager = createPager("budayaPagination", renderRows);

    let rows = [];
    let editingId = null;
    let currentImageData = "";
    let currentFile = "";

    const fotoUrl = (file) => `/uploads/budaya_positif/${encodeURIComponent(file)}`;

    // Ambil gambar sebagai dataURL (fetch menyertakan cookie sesi)
    function toDataUrl(url) {
      return fetch(url)
        .then((res) => {
          if (!res.ok) throw new Error("Gagal memuat foto");
          return res.blob();
        })
        .then(
          (blob) =>
            new Promise((resolve, reject) => {
              const fr = new FileReader();
              fr.onload = () => resolve(fr.result);
              fr.onerror = () => reject(new Error("Gagal membaca foto"));
              fr.readAsDataURL(blob);
            })
        );
    }

    // Ekstensi gambar dari data URI
    function imageExtFromDataUrl(dataUrl) {
      const m = /^data:image\/([a-zA-Z0-9.+-]+)/.exec(dataUrl || "");
      if (!m) return "jpeg";
      const t = m[1].toLowerCase();
      if (t.includes("png")) return "png";
      if (t.includes("gif")) return "gif";
      if (t.includes("bmp")) return "bmp";
      if (t.includes("svg")) return "svg";
      return "jpeg";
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
    function setErr(name, msg) {
      const el = document.getElementById("err_bp_" + name);
      if (el) el.textContent = msg;
      const field = el ? el.closest(".field") : null;
      if (field) field.classList.toggle("invalid", !!msg);
    }
    function clearFormError() {
      if (formError) { formError.textContent = ""; formError.classList.remove("show"); }
      form.querySelectorAll(".field.invalid").forEach((f) => f.classList.remove("invalid"));
      form.querySelectorAll(".error").forEach((el) => (el.textContent = ""));
    }
    function showFormError(msg) {
      if (formError) { formError.textContent = msg; formError.classList.add("show"); }
    }

    // Kompres foto: maks 1280px, JPEG 0.8
    function compressPhoto(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const img = new Image();
          img.onload = () => {
            const MAX = 1280;
            let w = img.width, h = img.height;
            if (w > MAX || h > MAX) {
              const ratio = Math.min(MAX / w, MAX / h);
              w = Math.round(w * ratio);
              h = Math.round(h * ratio);
            }
            const canvas = document.createElement("canvas");
            canvas.width = w;
            canvas.height = h;
            canvas.getContext("2d").drawImage(img, 0, 0, w, h);
            resolve(canvas.toDataURL("image/jpeg", 0.8));
          };
          img.onerror = () => reject(new Error("Gagal membaca gambar."));
          img.src = reader.result;
        };
        reader.onerror = () => reject(new Error("Gagal membaca file."));
        reader.readAsDataURL(file);
      });
    }

    function getFiltered() {
      const month = monthSel ? monthSel.value : "";
      const year = yearSel ? yearSel.value : "";
      if (!month && !year) return rows;
      return rows.filter((r) => {
        const m = /^(\d{4})-(\d{2})/.exec(String(r.tanggal || ""));
        if (!m) return false;
        if (year && m[1] !== year) return false;
        if (month && m[2] !== month) return false;
        return true;
      });
    }

    function populateYears() {
      if (!yearSel) return;
      const cur = yearSel.value;
      const years = [...new Set(
        rows.map((r) => (/^(\d{4})/.exec(String(r.tanggal || "")) || [])[1]).filter(Boolean)
      )].sort();
      yearSel.innerHTML = '<option value="">Semua Tahun</option>' +
        years.map((y) => `<option value="${y}">${y}</option>`).join("");
      if (years.includes(cur)) yearSel.value = cur;
    }

    function renderRows() {
      if (!grid) return;
      if (!rows.length) {
        grid.innerHTML = '<p class="foto-empty">Belum ada data Budaya Positif. Klik "+ Tambah" untuk menambah.</p>';
        pager.render(0);
        return;
      }
      const list = getFiltered();
      if (!list.length) {
        grid.innerHTML = '<p class="foto-empty">Tidak ada data sesuai pencarian.</p>';
        pager.render(0);
        return;
      }
      const view = pager.view(list, !!((monthSel && monthSel.value) || (yearSel && yearSel.value)));
      grid.innerHTML = view.rows.map((r) => {
        const thumb = r.file
          ? `<img class="foto-thumb" src="${fotoUrl(r.file)}" alt="${escapeHtml(r.kegiatan || "Budaya Positif")}" loading="lazy" />`
          : `<div class="foto-thumb bp-noimg">Tanpa foto</div>`;
        return `<div class="foto-card" data-id="${r.id}">
          ${thumb}
          <div class="foto-caption">
            <div class="fc-title">${escapeHtml(r.kegiatan || "Tanpa kegiatan")}</div>
            <div class="fc-sub">${formatTanggal(r.tanggal)} · ${escapeHtml(r.kelas || "-")}</div>
          </div>
        </div>`;
      }).join("");

      grid.querySelectorAll(".foto-card").forEach((card) => {
        card.addEventListener("click", () => openViewer(Number(card.dataset.id)));
      });
    }

    // Popup lihat detail
    function openViewer(id) {
      const row = rows.find((r) => r.id === id);
      if (!row) return;
      editingId = id;
      if (row.file) {
        viewerImg.src = fotoUrl(row.file);
        viewerImg.style.display = "block";
      } else {
        viewerImg.removeAttribute("src");
        viewerImg.style.display = "none";
      }
      document.getElementById("bvi_tanggal").textContent = formatTanggal(row.tanggal);
      document.getElementById("bvi_kelas").textContent = row.kelas || "-";
      document.getElementById("bvi_angkatan").textContent = row.angkatan || "-";
      document.getElementById("bvi_kegiatan").textContent = row.kegiatan || "-";
      document.getElementById("bvi_keterangan").textContent = row.keterangan || "-";
      viewer.classList.add("show");
      viewer.setAttribute("aria-hidden", "false");
    }
    function closeViewer() {
      viewer.classList.remove("show");
      viewer.setAttribute("aria-hidden", "true");
      editingId = null;
    }

    function loadKelas() {
      return fetch("/api/kelas")
        .then((r) => r.json())
        .then((d) => {
          const list = (d && d.data) || [];
          const cur = kelasSelect.value;
          kelasSelect.innerHTML = '<option value="">— Pilih Kelas —</option>' +
            list.map((k) => `<option value="${escapeHtml(k)}">${escapeHtml(k)}</option>`).join("");
          if (list.includes(cur)) kelasSelect.value = cur;
        })
        .catch(() => {});
    }

    // Isi dropdown Tahun Angkatan dari master data siswa (opsional difilter kelas)
    async function loadAngkatan(kelas, selected) {
      if (!angkatanSelect) return;
      try {
        const res = await fetch("/api/siswa");
        if (res.status === 401) return;
        const data = await res.json();
        const list = (data && data.data) || [];
        const years = [...new Set(
          list
            .filter((s) => !kelas || String(s.kelas) === String(kelas))
            .map((s) => String(s.tahun || "").trim())
            .filter(Boolean)
        )].sort((a, b) => b.localeCompare(a, "id", { numeric: true }));
        const cur = selected !== undefined ? selected : angkatanSelect.value;
        angkatanSelect.innerHTML = '<option value="">— Pilih Angkatan —</option>' +
          years.map((y) => `<option value="${escapeHtml(y)}">${escapeHtml(y)}</option>`).join("");
        if (cur && years.includes(cur)) angkatanSelect.value = cur;
      } catch { /* abaikan */ }
    }

    function loadRows() {
      return fetch("/api/budaya-positif")
        .then((r) => r.json())
        .then((d) => { rows = (d && d.data) || []; populateYears(); renderRows(); })
        .catch(() => {
          if (grid) grid.innerHTML = '<p class="foto-empty">Gagal memuat data.</p>';
        });
    }

    function openModal() {
      modal.classList.add("show");
      modal.setAttribute("aria-hidden", "false");
    }
    function resetForm() {
      form.reset();
      clearFormError();
      editingId = null;
      currentImageData = "";
      currentFile = "";
      if (preview) { preview.style.display = "none"; preview.removeAttribute("src"); }
      submitBtn.textContent = "Simpan";
      if (modalTitle) modalTitle.textContent = "Tambah Budaya Positif";
    }
    function closeModal() {
      modal.classList.remove("show");
      modal.setAttribute("aria-hidden", "true");
      resetForm();
    }
    function openEdit(id) {
      const row = rows.find((r) => r.id === id);
      if (!row) return;
      editingId = id;
      currentFile = row.file || "";
      currentImageData = "";
      form.reset();
      clearFormError();
      form.tanggal.value = row.tanggal || "";
      form.kegiatan.value = row.kegiatan || "";
      form.keterangan.value = row.keterangan || "";
      if (preview) { preview.style.display = "none"; preview.removeAttribute("src"); }
      submitBtn.textContent = "Simpan Perubahan";
      if (modalTitle) modalTitle.textContent = "Edit Budaya Positif";
      loadKelas().then(() => {
        kelasSelect.value = row.kelas || "";
        return loadAngkatan(row.kelas || "", row.angkatan || "");
      });
      openModal();
    }

    async function submitHandler(e) {
      e.preventDefault();
      clearFormError();
      const tanggal = form.tanggal.value.trim();
      const kelas = form.kelas.value;
      const angkatan = form.angkatan.value;
      const kegiatan = form.kegiatan.value.trim();
      const keterangan = form.keterangan.value.trim();

      let ok = true;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) { setErr("tanggal", "Tanggal wajib diisi."); ok = false; }
      if (!kelas) { setErr("kelas", "Kelas wajib dipilih."); ok = false; }
      if (!angkatan) { setErr("angkatan", "Tahun Angkatan wajib dipilih."); ok = false; }
      if (!kegiatan) { setErr("kegiatan", "Kegiatan wajib diisi."); ok = false; }
      // Foto wajib: butuh foto baru, atau (saat edit) masih ada foto lama
      if (!currentImageData && !currentFile) { setErr("foto", "Foto wajib diunggah."); ok = false; }
      if (!ok) return;

      const payload = { tanggal, kelas, angkatan, kegiatan, keterangan };
      if (currentImageData) payload.image = currentImageData;

      submitBtn.disabled = true;
      submitBtn.textContent = "Menyimpan...";
      try {
        const url = editingId ? `/api/budaya-positif/${editingId}` : "/api/budaya-positif";
        const method = editingId ? "PUT" : "POST";
        const res = await fetch(url, {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) { closeModal(); loadRows(); return; }
        if (data.fieldErrors) {
          Object.keys(data.fieldErrors).forEach((k) => setErr(k, data.fieldErrors[k]));
        }
        showFormError(data.message || "Gagal menyimpan. Coba lagi.");
      } catch {
        showFormError("Tidak dapat terhubung ke server.");
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = editingId ? "Simpan Perubahan" : "Simpan";
      }
    }

    async function deleteRow(id) {
      if (!confirm("Hapus data ini?")) return;
      try {
        const res = await fetch(`/api/budaya-positif/${id}`, { method: "DELETE" });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) { closeViewer(); loadRows(); }
        else alert(data.message || "Gagal menghapus data.");
      } catch {
        alert("Tidak dapat terhubung ke server.");
      }
    }

    // ---------- Export Excel (foto ter-embed) ----------
    async function exportExcel() {
      if (typeof ExcelJS === "undefined") { alert("Library export (ExcelJS) belum termuat."); return; }
      const list = getFiltered();
      if (!list.length) { alert("Tidak ada data untuk diexport."); return; }

      const imgs = await Promise.all(
        list.map((r) => (r.file ? toDataUrl(fotoUrl(r.file)).catch(() => "") : Promise.resolve("")))
      );

      const header = ["No", "Tanggal", "Kelas", "Tahun Angkatan", "Kegiatan", "Keterangan", "Foto"];
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet("Budaya Positif");
      ws.columns = [
        { width: 5 }, { width: 14 }, { width: 14 }, { width: 14 }, { width: 30 }, { width: 40 }, { width: 16 },
      ];
      ws.addRow(header);
      list.forEach((r, i) => {
        ws.addRow([
          i + 1,
          formatTanggal(r.tanggal),
          r.kelas || "",
          r.angkatan || "",
          r.kegiatan || "",
          r.keterangan || "",
          "", // kolom Foto diisi gambar lewat addImage
        ]);
      });

      ws.getRow(1).height = 20;
      for (let i = 2; i <= list.length + 1; i++) ws.getRow(i).height = 90;

      // Foto di kolom G (indeks 6)
      imgs.forEach((b64, i) => {
        if (!b64) return;
        try {
          const id = wb.addImage({ base64: b64, extension: imageExtFromDataUrl(b64) });
          ws.addImage(id, { tl: { col: 6, row: i + 1 }, ext: { width: 160, height: 120 } });
        } catch (err) {
          console.error("Gagal menyisipkan foto baris ke-" + (i + 1), err);
        }
      });

      const d = new Date();
      const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      try {
        const buf = await wb.xlsx.writeBuffer();
        const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `budaya_positif_${stamp}.xlsx`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      } catch {
        alert("Gagal mengexport.");
      }
    }

    // ---------- Listener ----------
    if (openBtn) {
      openBtn.addEventListener("click", () => {
        resetForm();
        loadKelas().then(() => loadAngkatan(""));
        openModal();
      });
    }
    if (kelasSelect) kelasSelect.addEventListener("change", () => loadAngkatan(kelasSelect.value));
    if (closeBtn) closeBtn.addEventListener("click", closeModal);
    if (cancelBtn) cancelBtn.addEventListener("click", closeModal);
    modal.addEventListener("click", (e) => { if (e.target === modal) closeModal(); });
    if (fileInput) {
      fileInput.addEventListener("change", async function () {
        const file = fileInput.files && fileInput.files[0];
        if (!file) { currentImageData = ""; if (preview) preview.style.display = "none"; return; }
        if (file.size > 1024 * 1024) {
          setErr("foto", "Ukuran foto maksimal 1 MB.");
          currentImageData = "";
          if (preview) preview.style.display = "none";
          fileInput.value = "";
          return;
        }
        try {
          currentImageData = await compressPhoto(file);
          if (preview) { preview.src = currentImageData; preview.style.display = "block"; }
        } catch (e) {
          setErr("foto", e.message);
        }
      });
    }
    form.addEventListener("submit", submitHandler);
    if (monthSel) monthSel.addEventListener("change", renderRows);
    if (yearSel) yearSel.addEventListener("change", renderRows);
    if (exportBtn) exportBtn.addEventListener("click", exportExcel);
    if (filterReset) {
      filterReset.addEventListener("click", () => {
        if (monthSel) monthSel.value = "";
        if (yearSel) yearSel.value = "";
        renderRows();
      });
    }
    // Viewer
    viewerClose.addEventListener("click", closeViewer);
    viewer.addEventListener("click", (e) => { if (e.target === viewer) closeViewer(); });
    viewerEdit.addEventListener("click", function () {
      const row = rows.find((r) => r.id === editingId);
      if (!row) return;
      closeViewer();
      openEdit(row.id);
    });
    viewerDelete.addEventListener("click", function () {
      if (editingId) deleteRow(editingId);
    });

    loadRows();
  }

  // ---------- Nilai ----------
  function initNilai() {
    const formWrap = document.getElementById("nilaiFormWrap");
    const openBtn = document.getElementById("btnAddNilai");
    const cancelBtn = document.getElementById("nilaiCancel");
    const form = document.getElementById("nilaiForm");
    const formError = document.getElementById("nilaiFormError");
    const submitBtn = document.getElementById("nilaiSubmit");
    const tbody = document.getElementById("nilaiBody");
    const kelasSelect = document.getElementById("n_kelas");
    const angkatanSelect = document.getElementById("n_angkatan");
    const mapelSelect = document.getElementById("n_mapel");
    const materiSelect = document.getElementById("n_materi");
    const siswaListEl = document.getElementById("nilaiSiswaList");
    const terisiEl = document.getElementById("nilaiTerisi");
    const rataEl = document.getElementById("nilaiRata");
    const monthSel = document.getElementById("nilaiMonth");
    const yearSel = document.getElementById("nilaiYear");
    const filterReset = document.getElementById("nilaiFilterReset");
    const exportBtn = document.getElementById("btnExportNilai");
    const modalTitle = document.getElementById("nilaiModalTitle");
    const viewer = document.getElementById("nilaiViewer");
    const viewerClose = document.getElementById("nilaiViewerClose");
    const pager = createPager("nilaiPagination", renderRows);

    let rows = [];
    let editingId = null;
    let detailRows = []; // [{ siswa_id, nama, skor }] untuk kelas terpilih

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
    function setErr(name, msg) {
      const el = document.getElementById("err_n_" + name);
      if (el) el.textContent = msg;
      const field = el ? el.closest(".field") : null;
      if (field) field.classList.toggle("invalid", !!msg);
    }
    function clearFormError() {
      if (formError) { formError.textContent = ""; formError.classList.remove("show"); }
      form.querySelectorAll(".field.invalid").forEach((f) => f.classList.remove("invalid"));
      form.querySelectorAll(".error").forEach((el) => (el.textContent = ""));
    }
    function showFormError(msg) {
      if (formError) { formError.textContent = msg; formError.classList.add("show"); }
    }

    function getFiltered() {
      const month = monthSel ? monthSel.value : "";
      const year = yearSel ? yearSel.value : "";
      if (!month && !year) return rows;
      return rows.filter((r) => {
        const m = /^(\d{4})-(\d{2})/.exec(String(r.tanggal || ""));
        if (!m) return false;
        if (year && m[1] !== year) return false;
        if (month && m[2] !== month) return false;
        return true;
      });
    }

    function populateYears() {
      if (!yearSel) return;
      const cur = yearSel.value;
      const years = [...new Set(
        rows.map((r) => (/^(\d{4})/.exec(String(r.tanggal || "")) || [])[1]).filter(Boolean)
      )].sort();
      yearSel.innerHTML = '<option value="">Semua Tahun</option>' +
        years.map((y) => `<option value="${y}">${y}</option>`).join("");
      if (years.includes(cur)) yearSel.value = cur;
    }

    function renderRows() {
      if (!rows.length) {
        tbody.innerHTML = '<tr><td colspan="9" class="empty-row">Belum ada data nilai. Klik "+ Tambah".</td></tr>';
        pager.render(0);
        return;
      }
      const list = getFiltered();
      if (!list.length) {
        tbody.innerHTML = '<tr><td colspan="9" class="empty-row">Tidak ada data sesuai pencarian.</td></tr>';
        pager.render(0);
        return;
      }
      const view = pager.view(list, !!((monthSel && monthSel.value) || (yearSel && yearSel.value)));
      tbody.innerHTML = view.rows.map((r, i) => `<tr>
        <td>${view.offset + i + 1}</td>
        <td>${formatTanggal(r.tanggal)}</td>
        <td>${escapeHtml(r.kelas)}</td>
        <td>${escapeHtml(r.mapel)}</td>
        <td>${escapeHtml(r.materi || "-")}</td>
        <td>${escapeHtml(r.jenis)}</td>
        <td>${r.terisi}</td>
        <td>${Number(r.rata_rata).toFixed(2)}</td>
        <td class="cell-actions">
          <button class="btn-view" data-view="${r.id}" title="Lihat" aria-label="Lihat">👁️</button>
          <button class="btn-edit" data-edit="${r.id}" title="Edit" aria-label="Edit">✏️</button>
          <button class="btn-delete" data-del="${r.id}" title="Hapus" aria-label="Hapus">🗑️</button>
        </td>
      </tr>`).join("");
      tbody.querySelectorAll("[data-view]").forEach((b) =>
        b.addEventListener("click", () => openViewer(Number(b.dataset.view))));
      tbody.querySelectorAll("[data-edit]").forEach((b) =>
        b.addEventListener("click", () => openEdit(Number(b.dataset.edit))));
      tbody.querySelectorAll("[data-del]").forEach((b) =>
        b.addEventListener("click", () => deleteRow(Number(b.dataset.del))));
    }

    function loadKelas() {
      return fetch("/api/kelas")
        .then((r) => r.json())
        .then((d) => {
          const list = (d && d.data) || [];
          const cur = kelasSelect.value;
          kelasSelect.innerHTML = '<option value="">— Pilih Kelas —</option>' +
            list.map((k) => `<option value="${escapeHtml(k)}">${escapeHtml(k)}</option>`).join("");
          if (list.includes(cur)) kelasSelect.value = cur;
        })
        .catch(() => {});
    }

    // Muat siswa pada kelas terpilih, lalu tampilkan input nilai.
    // savedDetail: detail tersimpan (saat edit) untuk mengisi nilai otomatis.
    // Isi pilihan Tahun Angkatan dari data siswa pada kelas terpilih
    function populateAngkatan(list) {
      if (!angkatanSelect) return;
      const cur = angkatanSelect.value;
      const years = [...new Set(
        list.map((s) => String(s.tahun || "").trim()).filter(Boolean)
      )].sort((a, b) => b.localeCompare(a, "id", { numeric: true }));
      angkatanSelect.innerHTML = '<option value="">Semua Angkatan</option>' +
        years.map((y) => `<option value="${escapeHtml(y)}">${escapeHtml(y)}</option>`).join("");
      if (years.includes(cur)) angkatanSelect.value = cur;
    }

    function loadSiswaKelas(kelas, savedDetail, keepMissing = true) {
      if (!siswaListEl) return Promise.resolve();
      if (!kelas) {
        detailRows = [];
        siswaListEl.innerHTML = '<p class="nilai-siswa-empty">Pilih kelas untuk menampilkan daftar siswa.</p>';
        populateAngkatan([]);
        recomputeSummary();
        return Promise.resolve();
      }
      const saved = Array.isArray(savedDetail) ? savedDetail : [];
      const scoreOf = (s) => {
        const hit = saved.find(
          (d) => (d.siswa_id && s.id && Number(d.siswa_id) === Number(s.id)) ||
                 (d.nama && String(d.nama) === String(s.nama))
        );
        return hit && hit.skor !== null && hit.skor !== undefined && hit.skor !== "" ? Number(hit.skor) : null;
      };
      return fetch("/api/siswa")
        .then((r) => r.json())
        .then((d) => {
          const all = (d && d.data) || [];
          const inKelasAll = all.filter((s) => String(s.kelas) === String(kelas));
          populateAngkatan(inKelasAll);
          // Saat edit: pilih otomatis angkatan milik siswa yang tersimpan
          if (angkatanSelect && !angkatanSelect.value && keepMissing && saved.length) {
            const first = inKelasAll.find((s) => saved.some((x) =>
              (x.siswa_id && Number(x.siswa_id) === Number(s.id)) ||
              (x.nama && String(x.nama) === String(s.nama))));
            if (first && first.tahun) angkatanSelect.value = String(first.tahun);
          }
          const angkatan = angkatanSelect ? angkatanSelect.value : "";
          const inKelas = angkatan
            ? inKelasAll.filter((s) => String(s.tahun) === String(angkatan))
            : inKelasAll;
          detailRows = inKelas.map((s) => ({ siswa_id: s.id, nama: s.nama, skor: scoreOf(s) }));
          // Pertahankan nilai lama untuk siswa yang sudah tidak ada di kelas
          if (keepMissing) {
            const known = new Set(detailRows.map((d) => String(d.nama)));
            saved.forEach((d) => {
              if (!known.has(String(d.nama))) {
                detailRows.push({ siswa_id: d.siswa_id || null, nama: d.nama || "(siswa lama)", skor: d.skor ?? null });
              }
            });
          }
          renderSiswaList();
        })
        .catch(() => {
          siswaListEl.innerHTML = '<p class="nilai-siswa-empty">Gagal memuat daftar siswa.</p>';
        });
    }

    function renderSiswaList() {
      if (!siswaListEl) return;
      if (!detailRows.length) {
        siswaListEl.innerHTML = '<p class="nilai-siswa-empty">Tidak ada siswa pada kelas ini.</p>';
        recomputeSummary();
        return;
      }
      siswaListEl.innerHTML = detailRows
        .map((d, i) => `<div class="nilai-siswa-row">
          <span class="nilai-siswa-nama">${escapeHtml(d.nama)}</span>
          <input type="number" class="nilai-input" data-idx="${i}" min="0" max="100" step="1"
            value="${d.skor === null || d.skor === undefined ? "" : d.skor}" placeholder="—" />
        </div>`)
        .join("");
      siswaListEl.querySelectorAll(".nilai-input").forEach((inp) => {
        inp.addEventListener("input", () => {
          const idx = Number(inp.dataset.idx);
          const v = inp.value.trim();
          if (v === "") {
            detailRows[idx].skor = null;
          } else {
            let n = Number(v);
            if (Number.isFinite(n)) {
              if (n < 0) { n = 0; inp.value = 0; }
              if (n > 100) { n = 100; inp.value = 100; }
              detailRows[idx].skor = n;
            }
          }
          recomputeSummary();
        });
      });
      recomputeSummary();
    }

    function recomputeSummary() {
      const skor = detailRows.map((d) => d.skor).filter((s) => s !== null && s !== undefined);
      if (terisiEl) terisiEl.textContent = String(skor.length);
      if (rataEl) rataEl.textContent = skor.length ? (skor.reduce((a, b) => a + b, 0) / skor.length).toFixed(2) : "0.00";
    }

    function loadRows() {
      return fetch("/api/nilai")
        .then((r) => r.json())
        .then((d) => { rows = (d && d.data) || []; populateYears(); renderRows(); })
        .catch(() => {
          tbody.innerHTML = '<tr><td colspan="9" class="empty-row">Gagal memuat data.</td></tr>';
        });
    }

    function openModal() {
      formWrap.classList.add("show");
      formWrap.setAttribute("aria-hidden", "false");
      // gulir ke form agar terlihat saat dibuka
      if (formWrap.scrollIntoView) formWrap.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
    function resetForm() {
      form.reset();
      clearFormError();
      editingId = null;
      detailRows = [];
      if (siswaListEl) siswaListEl.innerHTML = '<p class="nilai-siswa-empty">Pilih kelas untuk menampilkan daftar siswa.</p>';
      recomputeSummary();
      submitBtn.textContent = "Simpan";
      if (modalTitle) modalTitle.textContent = "Input Nilai Siswa";
    }
    function closeModal() {
      formWrap.classList.remove("show");
      formWrap.setAttribute("aria-hidden", "true");
      resetForm();
    }
    function openEdit(id) {
      const row = rows.find((r) => r.id === id);
      if (!row) return;
      editingId = id;
      form.reset();
      clearFormError();
      form.tanggal.value = row.tanggal || "";
      form.jenis.value = row.jenis || "Tugas";
      let savedDetail = [];
      try { savedDetail = row.detail ? JSON.parse(row.detail) : []; } catch { savedDetail = []; }
      loadKelas().then(() => {
        kelasSelect.value = row.kelas || "";
        return loadMapelMaster();
      }).then(() => {
        fillMapelSelect(mapelSelect, row.mapel || "");
        fillMateriSelect(materiSelect, row.mapel || "", row.materi || "");
        if (angkatanSelect) angkatanSelect.value = "";
        return loadSiswaKelas(row.kelas || "", savedDetail);
      });
      submitBtn.textContent = "Simpan Perubahan";
      if (modalTitle) modalTitle.textContent = "Edit Nilai";
      openModal();
    }

    // ---------- Viewer detail nilai ----------
    function openViewer(id) {
      const row = rows.find((r) => r.id === id);
      if (!row || !viewer) return;
      document.getElementById("nvi_tanggal").textContent = formatTanggal(row.tanggal);
      document.getElementById("nvi_kelas").textContent = row.kelas || "-";
      document.getElementById("nvi_mapel").textContent = row.mapel || "-";
      document.getElementById("nvi_materi").textContent = row.materi || "-";
      document.getElementById("nvi_jenis").textContent = row.jenis || "-";
      document.getElementById("nvi_terisi").textContent = String(row.terisi ?? 0);
      document.getElementById("nvi_rata").textContent = Number(row.rata_rata || 0).toFixed(2);

      let detail = [];
      try { detail = row.detail ? JSON.parse(row.detail) : []; } catch { detail = []; }
      const body = document.getElementById("nvi_body");
      if (!detail.length) {
        body.innerHTML = '<tr><td colspan="3" class="empty-row">Tidak ada detail nilai siswa.</td></tr>';
      } else {
        body.innerHTML = detail.map((d, i) => {
          const skor = d.skor === null || d.skor === undefined || d.skor === ""
            ? '<span style="color:var(--muted)">belum mengerjakan</span>'
            : d.skor;
          return `<tr><td>${i + 1}</td><td>${escapeHtml(d.nama || "-")}</td><td>${skor}</td></tr>`;
        }).join("");
      }
      viewer.classList.add("show");
      viewer.setAttribute("aria-hidden", "false");
    }
    function closeViewer() {
      if (!viewer) return;
      viewer.classList.remove("show");
      viewer.setAttribute("aria-hidden", "true");
    }

    // ---------- Export Excel ----------
    function exportNilai() {
      if (typeof ExcelJS === "undefined") { alert("Library export (ExcelJS) belum termuat."); return; }
      const list = getFiltered();
      if (!list.length) { alert("Tidak ada data untuk diexport."); return; }
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet("Nilai");
      ws.columns = [
        { header: "No", key: "no", width: 5 },
        { header: "Tanggal", key: "tanggal", width: 14 },
        { header: "Kelas", key: "kelas", width: 16 },
        { header: "Mata Pelajaran", key: "mapel", width: 22 },
        { header: "Materi", key: "materi", width: 24 },
        { header: "Jenis", key: "jenis", width: 16 },
        { header: "Terisi", key: "terisi", width: 10 },
        { header: "Rata-rata", key: "rata", width: 12 },
      ];
      list.forEach((r, i) => {
        ws.addRow({
          no: i + 1,
          tanggal: formatTanggal(r.tanggal),
          kelas: r.kelas || "",
          mapel: r.mapel || "",
          materi: r.materi || "",
          jenis: r.jenis || "",
          terisi: r.terisi ?? 0,
          rata: Number(r.rata_rata || 0).toFixed(2),
        });
      });
      ws.getRow(1).font = { bold: true };

      const d = new Date();
      const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      wb.xlsx.writeBuffer()
        .then((buf) => {
          const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `nilai_${stamp}.xlsx`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
        })
        .catch(() => alert("Gagal mengexport."));
    }

    async function submitHandler(e) {
      e.preventDefault();
      clearFormError();
      const tanggal = form.tanggal.value.trim();
      const kelas = form.kelas.value;
      const angkatan = form.angkatan.value;
      const mapel = form.mapel.value.trim();
      const materi = form.materi.value;
      const jenis = form.jenis.value;

      let ok = true;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) { setErr("tanggal", "Tanggal wajib diisi."); ok = false; }
      if (!kelas) { setErr("kelas", "Kelas wajib dipilih."); ok = false; }
      if (!angkatan) { setErr("angkatan", "Tahun Angkatan wajib dipilih."); ok = false; }
      if (!mapel) { setErr("mapel", "Mata Pelajaran wajib dipilih."); ok = false; }
      if (!materi) { setErr("materi", "Materi wajib dipilih."); ok = false; }
      if (!ok) return;

      const detail = detailRows.map((d) => ({ siswa_id: d.siswa_id, nama: d.nama, skor: d.skor }));
      const payload = { tanggal, kelas, mapel, materi: form.materi.value, jenis, detail };
      submitBtn.disabled = true;
      submitBtn.textContent = "Menyimpan...";
      try {
        const url = editingId ? `/api/nilai/${editingId}` : "/api/nilai";
        const method = editingId ? "PUT" : "POST";
        const res = await fetch(url, {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) { closeModal(); loadRows(); return; }
        if (data.fieldErrors) {
          Object.keys(data.fieldErrors).forEach((k) => setErr(k, data.fieldErrors[k]));
        }
        showFormError(data.message || "Gagal menyimpan. Coba lagi.");
      } catch {
        showFormError("Tidak dapat terhubung ke server.");
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = editingId ? "Simpan Perubahan" : "Simpan";
      }
    }

    async function deleteRow(id) {
      if (!confirm("Hapus data nilai ini?")) return;
      try {
        const res = await fetch(`/api/nilai/${id}`, { method: "DELETE" });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) loadRows();
        else alert(data.message || "Gagal menghapus data.");
      } catch {
        alert("Tidak dapat terhubung ke server.");
      }
    }

    // ---------- Listener ----------
    if (openBtn) openBtn.addEventListener("click", () => {
      resetForm();
      loadKelas();
      loadMapelMaster().then(() => {
        fillMapelSelect(mapelSelect);
        fillMateriSelect(materiSelect, "");
      });
      openModal();
    });
    if (cancelBtn) cancelBtn.addEventListener("click", closeModal);
    if (kelasSelect) kelasSelect.addEventListener("change", () => loadSiswaKelas(kelasSelect.value, null));
    if (angkatanSelect) angkatanSelect.addEventListener("change", () => loadSiswaKelas(kelasSelect.value, detailRows, false));
    if (mapelSelect) mapelSelect.addEventListener("change", () => fillMateriSelect(materiSelect, mapelSelect.value));
    if (viewerClose) viewerClose.addEventListener("click", closeViewer);
    if (viewer) viewer.addEventListener("click", (e) => { if (e.target === viewer) closeViewer(); });
    form.addEventListener("submit", submitHandler);
    if (monthSel) monthSel.addEventListener("change", () => { pager.reset(); renderRows(); });
    if (yearSel) yearSel.addEventListener("change", () => { pager.reset(); renderRows(); });
    if (exportBtn) exportBtn.addEventListener("click", exportNilai);
    if (filterReset) {
      filterReset.addEventListener("click", () => {
        if (monthSel) monthSel.value = "";
        if (yearSel) yearSel.value = "";
        pager.reset();
        renderRows();
      });
    }

    loadRows();
  }

  // ---------- Daftar Hadir ----------
  // Form input kehadiran per siswa (H/S/I/A). Saat disimpan, data dikirim ke
  // POST /api/jurnal sehingga otomatis muncul di halaman Jurnal dan bisa diedit di sana.
  function initDaftarHadir() {
    const formWrap = document.getElementById("daftarHadirFormWrap");
    const openBtn = document.getElementById("btnAddDaftarHadir");
    const cancelBtn = document.getElementById("daftarHadirCancel");
    const form = document.getElementById("daftarHadirForm");
    const formError = document.getElementById("daftarHadirFormError");
    const submitBtn = document.getElementById("daftarHadirSubmit");
    const kelasSelect = document.getElementById("dh_kelas");
    const angkatanSelect = document.getElementById("dh_angkatan");
    const mapelSelect = document.getElementById("dh_mapel");
    const materiSelect = document.getElementById("dh_materi");
    const siswaListEl = document.getElementById("daftarHadirSiswaList");
    const hadirEl = document.getElementById("dhHadir");
    const sakitEl = document.getElementById("dhSakit");
    const izinEl = document.getElementById("dhIzin");
    const alpaEl = document.getElementById("dhAlpa");
    const formTitle = document.getElementById("daftarHadirFormTitle");
    const tbody = document.getElementById("daftarHadirBody");
    const viewer = document.getElementById("daftarHadirViewer");
    const viewerClose = document.getElementById("daftarHadirViewerClose");
    const monthSel = document.getElementById("dhMonth");
    const yearSel = document.getElementById("dhYear");
    const filterReset = document.getElementById("dhFilterReset");
    const exportBtn = document.getElementById("btnExportDaftarHadir");
    const pager = createPager("daftarHadirPagination", renderRows);

    if (!form || !openBtn || !formWrap) return;

    const STATUS = [
      { code: "H", title: "Hadir" },
      { code: "S", title: "Sakit" },
      { code: "I", title: "Izin" },
      { code: "A", title: "Alpha" },
    ];
    let detailRows = []; // [{ siswa_id, nama, status }]
    let rows = [];       // entri jurnal yang berasal dari daftar hadir (punya detail)
    let editingId = null;

    const STATUS_LABEL = { H: "Hadir", S: "Sakit", I: "Izin", A: "Alpha" };
    const STATUS_CHIP = { H: "chip-done", S: "chip-monitor", I: "chip-bk", A: "chip-eskalasi" };
    const jamRange = (r) => [r.jam_mulai, r.jam_selesai].filter(Boolean).join(" - ") || "-";

    // Persentase kehadiran: Hadir / (Hadir + Sakit + Izin + Alpha) × 100
    function percentOf(r) {
      const hadir = Number(r.hadir || 0);
      const total = hadir + Number(r.sakit || 0) + Number(r.izin || 0) + Number(r.alpa || 0);
      return total ? (hadir / total) * 100 : 0;
    }

    function setErr(name, msg) {
      const el = document.getElementById("err_dh_" + name);
      if (el) el.textContent = msg;
      const field = el ? el.closest(".field") : null;
      if (field) field.classList.toggle("invalid", !!msg);
    }
    function clearErrors() {
      form.querySelectorAll(".field.invalid").forEach((f) => f.classList.remove("invalid"));
      form.querySelectorAll(".error").forEach((el) => (el.textContent = ""));
      if (formError) { formError.textContent = ""; formError.classList.remove("show"); }
    }
    function showFormError(msg) {
      if (formError) { formError.textContent = msg; formError.classList.add("show"); }
    }

    function loadKelas() {
      return fetch("/api/kelas")
        .then((r) => r.json())
        .then((d) => {
          const list = (d && d.data) || [];
          const cur = kelasSelect.value;
          kelasSelect.innerHTML = '<option value="">— Pilih Kelas —</option>' +
            list.map((k) => `<option value="${escapeHtml(k)}">${escapeHtml(k)}</option>`).join("");
          if (list.includes(cur)) kelasSelect.value = cur;
        })
        .catch(() => {});
    }

    // Isi pilihan Tahun Angkatan dari data siswa pada kelas terpilih
    function populateAngkatan(list) {
      if (!angkatanSelect) return;
      const cur = angkatanSelect.value;
      const years = [...new Set(
        list.map((s) => String(s.tahun || "").trim()).filter(Boolean)
      )].sort((a, b) => b.localeCompare(a, "id", { numeric: true }));
      angkatanSelect.innerHTML = '<option value="">Semua Angkatan</option>' +
        years.map((y) => `<option value="${escapeHtml(y)}">${escapeHtml(y)}</option>`).join("");
      if (years.includes(cur)) angkatanSelect.value = cur;
    }

    function loadSiswaKelas(kelas, savedDetail, keepMissing = true) {
      if (!siswaListEl) return Promise.resolve();
      if (!kelas) {
        detailRows = [];
        siswaListEl.innerHTML = '<p class="nilai-siswa-empty">Pilih kelas untuk menampilkan daftar siswa.</p>';
        populateAngkatan([]);
        recomputeSummary();
        return Promise.resolve();
      }
      const saved = Array.isArray(savedDetail) ? savedDetail : [];
      const statusOf = (s) => {
        const hit = saved.find(
          (d) => (d.siswa_id && s.id && Number(d.siswa_id) === Number(s.id)) ||
                 (d.nama && String(d.nama) === String(s.nama))
        );
        return hit && ["H", "S", "I", "A"].includes(String(hit.status)) ? hit.status : "H";
      };
      return fetch("/api/siswa")
        .then((r) => r.json())
        .then((d) => {
          const all = (d && d.data) || [];
          const inKelasAll = all.filter((s) => String(s.kelas) === String(kelas));
          populateAngkatan(inKelasAll);
          // Saat edit: pilih otomatis angkatan milik siswa yang tersimpan
          if (angkatanSelect && !angkatanSelect.value && keepMissing && saved.length) {
            const first = inKelasAll.find((s) => saved.some((d) =>
              (d.siswa_id && Number(d.siswa_id) === Number(s.id)) ||
              (d.nama && String(d.nama) === String(s.nama))));
            if (first && first.tahun) angkatanSelect.value = String(first.tahun);
          }
          const angkatan = angkatanSelect ? angkatanSelect.value : "";
          const inKelas = angkatan
            ? inKelasAll.filter((s) => String(s.tahun) === String(angkatan))
            : inKelasAll;
          detailRows = inKelas.map((s) => ({ siswa_id: s.id, nama: s.nama, status: statusOf(s) }));
          // Pertahankan siswa lama yang sudah tidak ada di master data
          if (keepMissing) {
            const known = new Set(detailRows.map((x) => String(x.nama)));
            saved.forEach((x) => {
              if (x.nama && !known.has(String(x.nama))) {
                detailRows.push({
                  siswa_id: x.siswa_id || null,
                  nama: x.nama,
                  status: ["H", "S", "I", "A"].includes(String(x.status)) ? x.status : "H",
                });
              }
            });
          }
          renderSiswaList();
        })
        .catch(() => {
          siswaListEl.innerHTML = '<p class="nilai-siswa-empty">Gagal memuat daftar siswa.</p>';
        });
    }

    function renderSiswaList() {
      if (!siswaListEl) return;
      if (!detailRows.length) {
        siswaListEl.innerHTML = '<p class="nilai-siswa-empty">Tidak ada siswa pada kelas ini.</p>';
        recomputeSummary();
        return;
      }
      siswaListEl.innerHTML = detailRows
        .map((d, i) => `<div class="nilai-siswa-row">
          <span class="nilai-siswa-nama">${escapeHtml(d.nama)}</span>
          <span class="absen-group" data-idx="${i}">
            ${STATUS.map((s) => `<button type="button" class="absen-btn${d.status === s.code ? " active" : ""}" data-status="${s.code}" title="${s.title}" aria-label="${s.title}">${s.code}</button>`).join("")}
          </span>
        </div>`)
        .join("");
      siswaListEl.querySelectorAll(".absen-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          const group = btn.closest(".absen-group");
          const idx = Number(group.dataset.idx);
          detailRows[idx].status = btn.dataset.status;
          group.querySelectorAll(".absen-btn").forEach((b) => b.classList.toggle("active", b === btn));
          recomputeSummary();
        });
      });
      recomputeSummary();
    }

    function recomputeSummary() {
      const count = (code) => detailRows.filter((d) => d.status === code).length;
      if (hadirEl) hadirEl.textContent = String(count("H"));
      if (sakitEl) sakitEl.textContent = String(count("S"));
      if (izinEl) izinEl.textContent = String(count("I"));
      if (alpaEl) alpaEl.textContent = String(count("A"));
    }

    function openForm() {
      formWrap.classList.add("show");
      formWrap.setAttribute("aria-hidden", "false");
      if (formWrap.scrollIntoView) formWrap.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
    function closeForm() {
      formWrap.classList.remove("show");
      formWrap.setAttribute("aria-hidden", "true");
      form.reset();
      detailRows = [];
      editingId = null;
      if (siswaListEl) siswaListEl.innerHTML = '<p class="nilai-siswa-empty">Pilih kelas untuk menampilkan daftar siswa.</p>';
      if (formTitle) formTitle.textContent = "Input Daftar Hadir";
      submitBtn.textContent = "Simpan";
      recomputeSummary();
      clearErrors();
    }

    // ---------- Tabel data daftar hadir ----------
    function formatTanggal(s) {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s));
      return m ? `${m[3]}/${m[2]}/${m[1]}` : (s || "-");
    }
    function escapeHtml(s) {
      return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    }

    // ---------- Filter bulan & tahun ----------
    function getFiltered() {
      const month = monthSel ? monthSel.value : "";
      const year = yearSel ? yearSel.value : "";
      if (!month && !year) return rows;
      return rows.filter((r) => {
        const m = /^(\d{4})-(\d{2})/.exec(String(r.tanggal || ""));
        if (!m) return false;
        if (year && m[1] !== year) return false;
        if (month && m[2] !== month) return false;
        return true;
      });
    }

    function populateYears() {
      if (!yearSel) return;
      const cur = yearSel.value;
      const years = [...new Set(
        rows.map((r) => (/^(\d{4})/.exec(String(r.tanggal || "")) || [])[1]).filter(Boolean)
      )].sort();
      yearSel.innerHTML = '<option value="">Semua Tahun</option>' +
        years.map((y) => `<option value="${y}">${y}</option>`).join("");
      if (years.includes(cur)) yearSel.value = cur;
    }

    function loadRows() {
      if (!tbody) return;
      fetch("/api/jurnal")
        .then((r) => r.json())
        .then((d) => {
          // Hanya entri yang berasal dari daftar hadir (memiliki detail per siswa)
          rows = ((d && d.data) || []).filter((r) => r.detail);
          populateYears();
          renderRows();
        })
        .catch(() => {
          tbody.innerHTML = '<tr><td colspan="8" class="empty-row">Gagal memuat data.</td></tr>';
        });
    }

    function renderRows() {
      if (!tbody) return;
      if (!rows.length) {
        tbody.innerHTML = '<tr><td colspan="8" class="empty-row">Belum ada data daftar hadir.</td></tr>';
        pager.render(0);
        return;
      }
      const list = getFiltered();
      if (!list.length) {
        tbody.innerHTML = '<tr><td colspan="8" class="empty-row">Tidak ada data pada bulan/tahun terpilih.</td></tr>';
        pager.render(0);
        return;
      }
      const view = pager.view(list, !!((monthSel && monthSel.value) || (yearSel && yearSel.value)));
      tbody.innerHTML = view.rows.map((r, i) => `<tr>
        <td>${view.offset + i + 1}</td>
        <td>${escapeHtml(formatTanggal(r.tanggal))}</td>
        <td>${escapeHtml(jamRange(r))}</td>
        <td>${escapeHtml(r.kelas)}</td>
        <td>${escapeHtml(r.mapel)}</td>
        <td>${escapeHtml(r.materi || "-")}</td>
        <td>${percentOf(r).toFixed(1)}%</td>
        <td class="cell-actions">
          <button class="btn-view" data-view="${r.id}" title="Lihat" aria-label="Lihat">👁️</button>
          <button class="btn-edit" data-edit="${r.id}" title="Edit" aria-label="Edit">✏️</button>
          <button class="btn-delete" data-del="${r.id}" title="Hapus" aria-label="Hapus">🗑️</button>
        </td>
      </tr>`).join("");
      tbody.querySelectorAll("[data-view]").forEach((b) =>
        b.addEventListener("click", () => openViewer(Number(b.dataset.view))));
      tbody.querySelectorAll("[data-edit]").forEach((b) =>
        b.addEventListener("click", () => openEdit(Number(b.dataset.edit))));
      tbody.querySelectorAll("[data-del]").forEach((b) =>
        b.addEventListener("click", () => deleteRow(Number(b.dataset.del))));
    }

    function openViewer(id) {
      const row = rows.find((r) => r.id === id);
      if (!row || !viewer) return;
      document.getElementById("dhv_tanggal").textContent = formatTanggal(row.tanggal);
      document.getElementById("dhv_jam").textContent = jamRange(row);
      document.getElementById("dhv_kelas").textContent = row.kelas || "-";
      document.getElementById("dhv_mapel").textContent = row.mapel || "-";
      document.getElementById("dhv_materi").textContent = row.materi || "-";
      document.getElementById("dhv_tugas").textContent = row.tugas || "-";
      document.getElementById("dhv_evaluasi").textContent = row.evaluasi || "-";
      document.getElementById("dhv_keterangan").textContent = row.keterangan || "-";
      let detail = [];
      try { detail = row.detail ? JSON.parse(row.detail) : []; } catch { detail = []; }
      const body = document.getElementById("dhv_body");
      body.innerHTML = detail.length
        ? detail.map((d, i) => `<tr>
            <td>${i + 1}</td>
            <td>${escapeHtml(d.nama || "-")}</td>
            <td><span class="chip ${STATUS_CHIP[d.status] || ""}">${STATUS_LABEL[d.status] || d.status || "-"}</span></td>
          </tr>`).join("")
        : '<tr><td colspan="3" class="empty-row">Tidak ada detail siswa.</td></tr>';
      viewer.classList.add("show");
      viewer.setAttribute("aria-hidden", "false");
    }
    function closeViewer() {
      if (!viewer) return;
      viewer.classList.remove("show");
      viewer.setAttribute("aria-hidden", "true");
    }

    function openEdit(id) {
      const row = rows.find((r) => r.id === id);
      if (!row) return;
      editingId = id;
      form.reset();
      clearErrors();
      form.tanggal.value = row.tanggal || "";
      form.jam_mulai.value = row.jam_mulai || "";
      form.jam_selesai.value = row.jam_selesai || "";
      form.mapel.value = row.mapel || "";
      form.materi.value = row.materi || "";
      form.tugas.value = row.tugas || "";
      form.evaluasi.value = row.evaluasi || "";
      form.keterangan.value = row.keterangan || "";
      let savedDetail = [];
      try { savedDetail = row.detail ? JSON.parse(row.detail) : []; } catch { savedDetail = []; }
      loadKelas().then(() => {
        kelasSelect.value = row.kelas || "";
        return loadMapelMaster();
      }).then(() => {
        fillMapelSelect(mapelSelect, row.mapel || "");
        fillMateriSelect(materiSelect, row.mapel || "", row.materi || "");
        if (angkatanSelect) angkatanSelect.value = "";
        return loadSiswaKelas(row.kelas || "", savedDetail);
      });
      if (formTitle) formTitle.textContent = "Edit Daftar Hadir";
      submitBtn.textContent = "Simpan Perubahan";
      openForm();
    }

    async function deleteRow(id) {
      if (!confirm("Hapus data daftar hadir ini? Data di halaman Jurnal juga akan terhapus.")) return;
      try {
        const res = await fetch(`/api/jurnal/${id}`, { method: "DELETE" });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) {
          closeViewer();
          loadRows();
          document.dispatchEvent(new Event("jurnal:reload"));
        } else {
          alert(data.message || "Gagal menghapus data.");
        }
      } catch {
        alert("Tidak dapat terhubung ke server.");
      }
    }

    openBtn.addEventListener("click", () => {
      closeForm();
      loadKelas();
      loadMapelMaster().then(() => {
        fillMapelSelect(mapelSelect);
        fillMateriSelect(materiSelect, "");
      });
      openForm();
    });
    if (cancelBtn) cancelBtn.addEventListener("click", closeForm);
    if (kelasSelect) kelasSelect.addEventListener("change", () => loadSiswaKelas(kelasSelect.value));
    if (angkatanSelect) angkatanSelect.addEventListener("change", () => loadSiswaKelas(kelasSelect.value, detailRows, false));
    if (mapelSelect) mapelSelect.addEventListener("change", () => fillMateriSelect(materiSelect, mapelSelect.value));

    form.addEventListener("submit", async function (e) {
      e.preventDefault();
      clearErrors();
      const v = (n) => form.querySelector(`[name="${n}"]`).value.trim();
      let ok = true;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v("tanggal"))) { setErr("tanggal", "Tanggal wajib diisi."); ok = false; }
      if (!/^\d{2}:\d{2}$/.test(v("jam_mulai"))) { setErr("jam_mulai", "Jam mulai wajib diisi."); ok = false; }
      if (!/^\d{2}:\d{2}$/.test(v("jam_selesai"))) { setErr("jam_selesai", "Jam selesai wajib diisi."); ok = false; }
      else if (/^\d{2}:\d{2}$/.test(v("jam_mulai")) && v("jam_selesai") <= v("jam_mulai")) { setErr("jam_selesai", "Jam selesai harus lebih besar dari jam mulai."); ok = false; }
      if (!v("kelas")) { setErr("kelas", "Pilih kelas."); ok = false; }
      if (!v("angkatan")) { setErr("angkatan", "Tahun Angkatan wajib dipilih."); ok = false; }
      if (!v("mapel")) { setErr("mapel", "Mapel wajib diisi."); ok = false; }
      if (!v("materi")) { setErr("materi", "Materi wajib diisi."); ok = false; }
      if (!detailRows.length) { setErr("detail", "Pilih kelas agar daftar siswa tampil."); ok = false; }
      if (!ok) return;

      const count = (code) => detailRows.filter((d) => d.status === code).length;
      const payload = {
        tanggal: v("tanggal"),
        jam_mulai: v("jam_mulai"),
        jam_selesai: v("jam_selesai"),
        kelas: v("kelas"),
        mapel: v("mapel"),
        materi: v("materi"),
        hadir: count("H"),
        sakit: count("S"),
        izin: count("I"),
        alpa: count("A"),
        tugas: v("tugas"),
        evaluasi: v("evaluasi"),
        keterangan: v("keterangan"),
        detail: detailRows.map((d) => ({ siswa_id: d.siswa_id, nama: d.nama, status: d.status })),
      };

      submitBtn.disabled = true;
      submitBtn.textContent = "Menyimpan...";
      try {
        const res = await fetch(editingId ? `/api/jurnal/${editingId}` : "/api/jurnal", {
          method: editingId ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok) {
          closeForm();
          loadRows();
          // Segarkan tabel Jurnal agar perubahan langsung tampil.
          document.dispatchEvent(new Event("jurnal:reload"));
          return;
        }
        if (data.fieldErrors) Object.keys(data.fieldErrors).forEach((k) => setErr(k, data.fieldErrors[k]));
        showFormError(data.message || "Gagal menyimpan. Coba lagi.");
      } catch {
        showFormError("Tidak dapat terhubung ke server.");
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = "Simpan";
      }
    });

    // ---------- Export Excel ----------
    function exportExcel() {
      if (typeof ExcelJS === "undefined") { alert("Library export (ExcelJS) belum termuat."); return; }
      const list = getFiltered();
      if (!list.length) { alert("Tidak ada data untuk diexport."); return; }
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet("Daftar Hadir");
      ws.columns = [
        { header: "No", key: "no", width: 5 },
        { header: "Tanggal", key: "tanggal", width: 14 },
        { header: "Jam", key: "jam", width: 16 },
        { header: "Kelas", key: "kelas", width: 16 },
        { header: "Mata Pelajaran", key: "mapel", width: 22 },
        { header: "Materi", key: "materi", width: 24 },
        { header: "Hadir", key: "hadir", width: 8 },
        { header: "Sakit", key: "sakit", width: 8 },
        { header: "Izin", key: "izin", width: 8 },
        { header: "Alpa", key: "alpa", width: 8 },
        { header: "Kehadiran%", key: "persen", width: 12 },
      ];
      list.forEach((r, i) => {
        ws.addRow({
          no: i + 1,
          tanggal: formatTanggal(r.tanggal),
          jam: jamRange(r),
          kelas: r.kelas || "",
          mapel: r.mapel || "",
          materi: r.materi || "",
          hadir: Number(r.hadir || 0),
          sakit: Number(r.sakit || 0),
          izin: Number(r.izin || 0),
          alpa: Number(r.alpa || 0),
          persen: Number(percentOf(r).toFixed(1)),
        });
      });
      ws.getRow(1).font = { bold: true };

      const d = new Date();
      const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      wb.xlsx.writeBuffer()
        .then((buf) => {
          const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `daftar_hadir_${stamp}.xlsx`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
        })
        .catch(() => alert("Gagal mengexport."));
    }

    if (monthSel) monthSel.addEventListener("change", () => { pager.reset(); renderRows(); });
    if (yearSel) yearSel.addEventListener("change", () => { pager.reset(); renderRows(); });
    if (filterReset) {
      filterReset.addEventListener("click", () => {
        if (monthSel) monthSel.value = "";
        if (yearSel) yearSel.value = "";
        pager.reset();
        renderRows();
      });
    }
    if (exportBtn) exportBtn.addEventListener("click", exportExcel);

    if (viewerClose) viewerClose.addEventListener("click", closeViewer);
    if (viewer) viewer.addEventListener("click", (e) => { if (e.target === viewer) closeViewer(); });

    // Muat ulang tabel saat data diubah dari halaman Jurnal
    document.addEventListener("daftarhadir:reload", loadRows);

    loadRows();
  }

  function initJurnal() {
    const modal = document.getElementById("jurnalModal");
    const closeBtn = document.getElementById("jurnalModalClose");
    const cancelBtn = document.getElementById("jurnalCancel");
    const form = document.getElementById("jurnalForm");
    const formError = document.getElementById("jurnalFormError");
    const submitBtn = document.getElementById("jurnalSubmit");
    const tbody = document.getElementById("jurnalBody");
    const pagination = document.getElementById("jurnalPagination");

    if (!modal || !form) return;

    let editingId = null; // null = tambah baru; angka = sedang mengedit
    let jurnalRows = [];  // cache data baris untuk tombol Edit

    const PAGE_SIZE = 50;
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

    if (monthSel) monthSel.addEventListener("change", () => { pager.reset(); applyFilter(); });
    if (yearSel) yearSel.addEventListener("change", () => { pager.reset(); applyFilter(); });
    if (filterReset) {
      filterReset.addEventListener("click", function () {
        if (monthSel) monthSel.value = "";
        if (yearSel) yearSel.value = "";
        pager.reset();
        applyFilter();
      });
    }

    // ---------- Export ke Excel (.xlsx via ExcelJS) ----------

    // Rentang jam untuk tampilan tabel/export, mis. "07:00 - 08:30"
    function formatJamRange(r) {
      if (!r.jam_mulai && !r.jam_selesai) return "-";
      if (!r.jam_selesai) return r.jam_mulai;
      if (!r.jam_mulai) return r.jam_selesai;
      return `${r.jam_mulai} - ${r.jam_selesai}`;
    }

    function exportJurnal() {
      if (typeof ExcelJS === "undefined") { alert("Library export (ExcelJS) belum termuat."); return; }
      const rows = getFilteredRows(); // sesuai filter/search aktif; jika kosong, semua data
      if (!rows.length) {
        alert("Tidak ada data jurnal untuk diexport.");
        return;
      }
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet("Jurnal");
      ws.columns = [
        { header: "No", key: "no", width: 5 },
        { header: "Tanggal", key: "tanggal", width: 14 },
        { header: "Jam", key: "jam", width: 16 },
        { header: "Kelas", key: "kelas", width: 16 },
        { header: "Mapel", key: "mapel", width: 22 },
        { header: "Materi", key: "materi", width: 32 },
        { header: "Hadir", key: "hadir", width: 8 },
        { header: "Sakit", key: "sakit", width: 8 },
        { header: "Izin", key: "izin", width: 8 },
        { header: "Alpa", key: "alpa", width: 8 },
        { header: "Tugas", key: "tugas", width: 22 },
        { header: "Evaluasi", key: "evaluasi", width: 22 },
        { header: "Keterangan", key: "keterangan", width: 32 },
      ];
      rows.forEach((r, i) => {
        ws.addRow({
          no: i + 1,
          tanggal: formatTanggal(r.tanggal),
          jam: formatJamRange(r),
          kelas: r.kelas || "",
          mapel: r.mapel || "",
          materi: r.materi || "",
          hadir: Number(r.hadir) || 0,
          sakit: Number(r.sakit) || 0,
          izin: Number(r.izin) || 0,
          alpa: Number(r.alpa) || 0,
          tugas: r.tugas || "",
          evaluasi: r.evaluasi || "",
          keterangan: r.keterangan || "",
        });
      });
      ws.getRow(1).font = { bold: true };

      const d = new Date();
      const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      wb.xlsx.writeBuffer()
        .then((buf) => {
          const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `jurnal_${stamp}.xlsx`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
        })
        .catch(() => alert("Gagal mengexport."));
    }

    if (exportBtn) {
      exportBtn.addEventListener("click", exportJurnal);
    }

    // ---------- Dropdown Kelas dari master data siswa ----------
    const kelasSelect = document.getElementById("j_kelas");
    async function loadKelasOptions() {
      if (!kelasSelect) return;
      try {
        const res = await fetch("/api/kelas");
        if (res.status === 401) return;
        const data = await res.json();
        const list = (data && data.data) || [];
        const current = kelasSelect.value;
        kelasSelect.innerHTML =
          '<option value="">— Pilih Kelas —</option>' +
          list.map((k) => `<option value="${escapeHtml(k)}">${escapeHtml(k)}</option>`).join("");
        if (list.includes(current)) kelasSelect.value = current;
      } catch {
        /* abaikan bila gagal */
      }
    }
    loadKelasOptions();

    function openModal(title) {
      modal.querySelector(".modal-header h3").textContent = title;
      modal.classList.add("show");
      modal.setAttribute("aria-hidden", "false");
      setTimeout(() => document.getElementById("j_tanggal").focus(), 50);
    }

    // Buka modal untuk EDIT (diisi data baris terpilih)
    function openEdit(row) {
      editingId = row.id;
      clearErrors();
      hideFormError();
      form.tanggal.value = row.tanggal;
      form.jam_mulai.value = row.jam_mulai;
      form.jam_selesai.value = row.jam_selesai;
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
      if (!/^\d{2}:\d{2}$/.test(v("jam_mulai"))) { setFieldError("jam_mulai", "Jam mulai wajib diisi."); ok = false; }
      if (!/^\d{2}:\d{2}$/.test(v("jam_selesai"))) { setFieldError("jam_selesai", "Jam selesai wajib diisi."); ok = false; }
      else if (/^\d{2}:\d{2}$/.test(v("jam_mulai")) && v("jam_selesai") <= v("jam_mulai")) { setFieldError("jam_selesai", "Jam selesai harus lebih besar dari jam mulai."); ok = false; }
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
        jam_mulai: form.jam_mulai.value.trim(),
        jam_selesai: form.jam_selesai.value.trim(),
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
          document.dispatchEvent(new Event("daftarhadir:reload"));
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
        tbody.innerHTML = '<tr><td colspan="14" class="empty-row">Belum ada data jurnal. Tambahkan melalui halaman Daftar Hadir.</td></tr>';
        if (pagination) pagination.innerHTML = "";
        return;
      }
      if (total === 0) {
        tbody.innerHTML = '<tr><td colspan="14" class="empty-row">Tidak ada data jurnal pada bulan/tahun terpilih.</td></tr>';
        if (pagination) pagination.innerHTML = "";
        return;
      }

      // Saat filter bulan/tahun aktif: tampilkan semua hasil tanpa paging.
      const isFiltered = !!((monthSel && monthSel.value) || (yearSel && yearSel.value));
      let totalPages = Math.ceil(total / PAGE_SIZE);
      if (currentPage > totalPages) currentPage = totalPages;
      const start = isFiltered ? 0 : (currentPage - 1) * PAGE_SIZE;
      const pageRows = isFiltered ? rows : rows.slice(start, start + PAGE_SIZE);

      tbody.innerHTML = pageRows
        .map(
          (r, i) => `<tr>
              <td>${start + i + 1}</td>
              <td>${formatTanggal(r.tanggal)}</td>
              <td>${escapeHtml(formatJamRange(r))}</td>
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
                <button type="button" class="btn-edit" data-id="${r.id}" title="Edit" aria-label="Edit">✏️</button>
                <button type="button" class="btn-delete" data-id="${r.id}" title="Hapus" aria-label="Hapus">🗑️</button>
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

      renderPagination(isFiltered ? 0 : totalPages);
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
          document.dispatchEvent(new Event("daftarhadir:reload"));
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

    // Muat ulang tabel saat ada entri baru dari halaman Daftar Hadir
    document.addEventListener("jurnal:reload", loadJurnal);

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
    const pager = createPager("usersPagination", renderUsers);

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
        pager.render(0);
        return;
      }
      pager.render(userRows.length);
      tbody.innerHTML = pager.slice(userRows)
        .map((r, i) => `<tr>
            <td>${pager.offset() + i + 1}</td>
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
