(() => {
  const state = {
    referidores: [],
    filteredReferidores: [],
    vencimientoTypes: [],
    selectedVencimientos: new Set(),
    tasa: null,
    stats: null,
    sortKey: "pago_minimo_usd",
    sortDir: "desc",
    searchQuery: "",
    page: 1,
    pageSize: 25,
    modalReferidor: null,
    modalRows: [],
    seguimientos: [],
    seguimientosLoaded: false,
    catalogoReferidores: [],
    emailPreviewItems: [],
    emailContacts: [],
    emailsTabLoaded: false,
  };

  // DOM elements
  const $ = (id) => document.getElementById(id);
  const tabBtnSegmentador = $("tabBtnSegmentador");
  const tabBtnSeguimiento = $("tabBtnSeguimiento");
  const tabBtnCorreos = $("tabBtnCorreos");
  const panelSegmentador = $("panelSegmentador");
  const panelSeguimiento = $("panelSeguimiento");
  const panelCorreos = $("panelCorreos");

  const smtpStatusBadge = $("smtpStatusBadge");
  const emailFechaCorte = $("emailFechaCorte");
  const chkEmailDemoData = $("chkEmailDemoData");
  const btnRefreshEmails = $("btnRefreshEmails");
  const btnSendAllEmails = $("btnSendAllEmails");
  const emailBulkSpinner = $("emailBulkSpinner");
  const emailDispatchTbody = $("emailDispatchTbody");
  const contactForm = $("contactForm");
  const contactReferidor = $("contactReferidor");
  const contactResponsable = $("contactResponsable");
  const contactEmail = $("contactEmail");
  const contactsTbody = $("contactsTbody");
  const btnRefreshEmailLogs = $("btnRefreshEmailLogs");
  const emailLogsTbody = $("emailLogsTbody");

  const seguimientoForm = $("seguimientoForm");
  const refComboWrap = $("refComboWrap");
  const segReferidor = $("segReferidor");
  const segReferidorTrigger = $("segReferidorTrigger");
  const segReferidorDisplay = $("segReferidorDisplay");
  const refComboPanel = $("refComboPanel");
  const refComboSearch = $("refComboSearch");
  const refComboList = $("refComboList");
  const segCanal = $("segCanal");
  const segEstado = $("segEstado");
  const segFechaRespuesta = $("segFechaRespuesta");
  const segCantidadClientes = $("segCantidadClientes");
  const segPagoMinimo = $("segPagoMinimo");
  const segObservaciones = $("segObservaciones");
  const btnResetSegForm = $("btnResetSegForm");
  const btnSaveSeguimiento = $("btnSaveSeguimiento");
  const segSpinner = $("segSpinner");
  const searchSeguimiento = $("searchSeguimiento");
  const btnRefreshSeguimientos = $("btnRefreshSeguimientos");
  const seguimientoTbody = $("seguimientoTbody");
  const alertBox = $("alertBox");
  const uploadForm = $("uploadForm");
  const fileOrigen = $("fileOrigen");
  const fileReferidores = $("fileReferidores");
  const dzOrigen = $("dzOrigen");
  const dzReferidores = $("dzReferidores");
  const labelOrigen = $("labelOrigen");
  const labelReferidores = $("labelReferidores");
  const inputTasa = $("inputTasa");
  const btnFetchBcv = $("btnFetchBcv");
  const bcvMeta = $("bcvMeta");
  const btnProcess = $("btnProcess");
  const processSpinner = $("processSpinner");
  const btnClearSession = $("btnClearSession");
  const lastProcessedBadge = $("lastProcessedBadge");

  const resultsSection = $("resultsSection");
  const kpiReferidores = $("kpiReferidores");
  const kpiMatchRate = $("kpiMatchRate");
  const kpiClientes = $("kpiClientes");
  const kpiTotalBase = $("kpiTotalBase");
  const kpiPagoMinimo = $("kpiPagoMinimo");
  const kpiTasaInfo = $("kpiTasaInfo");
  const kpiPagoTotal = $("kpiPagoTotal");

  const chkOnlyDebt = $("chkOnlyDebt");
  const chkOnlyOverdue = $("chkOnlyOverdue");
  const chkIncludeSinRef = $("chkIncludeSinRef");
  const chkIncludeTotalCol = $("chkIncludeTotalCol");
  const vencChips = $("vencChips");

  const btnDownloadZip = $("btnDownloadZip");
  const btnDownloadConsolidado = $("btnDownloadConsolidado");

  const searchReferidor = $("searchReferidor");
  const pageSizeSelect = $("pageSizeSelect");
  const referidoresTbody = $("referidoresTbody");
  const tableCountInfo = $("tableCountInfo");
  const paginationControls = $("paginationControls");

  const detailModal = $("detailModal");
  const modalTitle = $("modalTitle");
  const modalSubtitle = $("modalSubtitle");
  const modalDownloadBtn = $("modalDownloadBtn");
  const modalCloseBtn = $("modalCloseBtn");
  const modalSearch = $("modalSearch");
  const modalTbody = $("modalTbody");

  const fmtUSD = (n) =>
    new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(n || 0));
  const fmtInt = (n) => new Intl.NumberFormat("es-VE").format(Number(n || 0));

  function showAlert(message, type = "info") {
    alertBox.textContent = message;
    alertBox.className = `alert alert-${type}`;
    alertBox.classList.remove("hidden");
  }

  function hideAlert() {
    alertBox.classList.add("hidden");
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function buildFilterQuery(extra = {}) {
    const params = new URLSearchParams();
    params.set("only_with_debt", chkOnlyDebt.checked ? "true" : "false");
    params.set("only_overdue", chkOnlyOverdue.checked ? "true" : "false");
    params.set("include_sin_referidor", chkIncludeSinRef.checked ? "true" : "false");
    params.set("include_pago_total", chkIncludeTotalCol.checked ? "true" : "false");
    if (state.selectedVencimientos.size > 0) {
      params.set("vencimientos", Array.from(state.selectedVencimientos).join(","));
    }
    Object.entries(extra).forEach(([k, v]) => {
      if (v !== undefined && v !== null) params.set(k, String(v));
    });
    return params.toString();
  }

  // Dropzone wiring
  function setupDropzone(zone, input, label) {
    const updateLabel = () => {
      if (input.files && input.files.length > 0) {
        const f = input.files[0];
        const mb = (f.size / (1024 * 1024)).toFixed(2);
        label.textContent = `${f.name} (${mb} MB)`;
        zone.classList.add("has-file");
      } else {
        label.textContent = "Arrastra aquí o haz clic para seleccionar";
        zone.classList.remove("has-file");
      }
    };

    input.addEventListener("change", updateLabel);

    ["dragenter", "dragover"].forEach((evt) => {
      zone.addEventListener(evt, (e) => {
        e.preventDefault();
        zone.classList.add("dragover");
      });
    });

    ["dragleave", "drop"].forEach((evt) => {
      zone.addEventListener(evt, (e) => {
        e.preventDefault();
        zone.classList.remove("dragover");
      });
    });

    zone.addEventListener("drop", (e) => {
      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        input.files = e.dataTransfer.files;
        updateLabel();
      }
    });
  }

  setupDropzone(dzOrigen, fileOrigen, labelOrigen);
  setupDropzone(dzReferidores, fileReferidores, labelReferidores);

  // Fetch BCV Rate
  async function fetchBcvRate(silent = false) {
    btnFetchBcv.disabled = true;
    btnFetchBcv.textContent = "Consultando...";
    try {
      const resp = await fetch("/api/bcv-rate");
      const data = await resp.json();
      if (data.ok && data.rate) {
        inputTasa.value = data.rate;
        bcvMeta.textContent = `Tasa ${data.source}: Bs ${data.rate}${data.updated_at ? ` (${data.updated_at.slice(0, 10)})` : ""}`;
        if (!silent) showAlert(`Tasa BCV cargada: Bs ${data.rate} por USD.`, "success");
      } else if (!silent) {
        bcvMeta.textContent = data.message || "Ingresa la tasa manualmente.";
        showAlert(data.message || "No se pudo obtener la tasa BCV automáticamente.", "info");
      }
    } catch {
      if (!silent) showAlert("No se pudo conectar al servicio BCV. Ingresa la tasa manualmente.", "info");
    } finally {
      btnFetchBcv.disabled = false;
      btnFetchBcv.textContent = "Consultar BCV";
    }
  }

  btnFetchBcv.addEventListener("click", () => fetchBcvRate(false));

  // Render Vencimiento chips
  function renderVencChips(types) {
    state.vencimientoTypes = types || [];
    vencChips.innerHTML = "";
    state.vencimientoTypes.forEach((v) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip" + (state.selectedVencimientos.has(v) ? " active" : "");
      btn.textContent = v;
      btn.addEventListener("click", () => {
        if (state.selectedVencimientos.has(v)) {
          state.selectedVencimientos.delete(v);
          btn.classList.remove("active");
        } else {
          state.selectedVencimientos.add(v);
          btn.classList.add("active");
        }
        refreshSummary();
      });
      vencChips.appendChild(btn);
    });
  }

  // Apply response payload to UI
  function renderDashboard(data, rebuildChips = false) {
    state.tasa = data.tasa;
    state.stats = data.stats;
    state.referidores = data.referidores || [];

    if (rebuildChips) {
      state.selectedVencimientos.clear();
      renderVencChips(data.stats?.vencimiento_types || []);
    }

    const totalBase = data.stats?.total_records || 0;
    const matched = data.stats?.matched_count || 0;
    const matchPct = totalBase > 0 ? ((matched / totalBase) * 100).toFixed(1) : "0.0";

    kpiReferidores.textContent = fmtInt(data.kpis?.total_referidores || 0);
    kpiMatchRate.textContent = `Cruce exitoso: ${matchPct}% (${fmtInt(matched)}/${fmtInt(totalBase)})`;
    kpiClientes.textContent = fmtInt(data.kpis?.total_clientes || 0);
    kpiTotalBase.textContent = `Base total: ${fmtInt(totalBase)} registros`;
    kpiPagoMinimo.textContent = fmtUSD(data.kpis?.pago_minimo_usd || 0);
    kpiTasaInfo.textContent = `Tasa aplicada: Bs ${Number(data.tasa).toFixed(4)}`;
    kpiPagoTotal.textContent = fmtUSD(data.kpis?.pago_total_usd || 0);

    lastProcessedBadge.textContent = `Cargado: ${data.created_at?.replace("T", " ") || "Ahora"}`;
    lastProcessedBadge.classList.remove("hidden");
    btnClearSession.classList.remove("hidden");
    resultsSection.classList.remove("hidden");

    state.page = 1;
    applyTableFilterAndRender();
  }

  // Upload & Process
  uploadForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideAlert();

    if (!fileOrigen.files[0] || !fileReferidores.files[0]) {
      showAlert("Debes seleccionar ambos archivos: DATA ORIGEN y REFERIDORES.", "error");
      return;
    }

    const tasaVal = parseFloat(inputTasa.value);
    if (!tasaVal || tasaVal <= 0) {
      showAlert("Ingresa una tasa del día válida (mayor que 0).", "error");
      return;
    }

    const formData = new FormData();
    formData.append("data_origen", fileOrigen.files[0]);
    formData.append("referidores", fileReferidores.files[0]);
    formData.append("tasa", String(tasaVal));

    btnProcess.disabled = true;
    processSpinner.classList.remove("hidden");

    try {
      const resp = await fetch("/api/process", {
        method: "POST",
        body: formData,
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.detail || "No se pudo procesar la información.");
      }

      chkOnlyDebt.checked = false;
      chkOnlyOverdue.checked = false;
      chkIncludeSinRef.checked = true;

      renderDashboard(data, true);
      showAlert(
        `¡Cruce completado! ${fmtInt(data.stats.total_records)} registros segmentados en ${fmtInt(
          data.kpis.total_referidores
        )} referidores.`,
        "success"
      );
    } catch (err) {
      showAlert(err.message || "Error procesando los archivos.", "error");
    } finally {
      btnProcess.disabled = false;
      processSpinner.classList.add("hidden");
    }
  });

  // Refresh summary when filters change
  async function refreshSummary() {
    try {
      const qs = buildFilterQuery();
      const resp = await fetch(`/api/summary?${qs}`);
      const data = await resp.json();
      if (!resp.ok) {
        if (resp.status === 404 || resp.status === 410) {
          resultsSection.classList.add("hidden");
          btnClearSession.classList.add("hidden");
          showAlert(data.detail, "info");
          return;
        }
        throw new Error(data.detail || "Error actualizando filtros.");
      }
      renderDashboard(data, false);
    } catch (err) {
      showAlert(err.message, "error");
    }
  }

  [chkOnlyDebt, chkOnlyOverdue, chkIncludeSinRef].forEach((el) => {
    el.addEventListener("change", refreshSummary);
  });

  // Search, Sort, Paginate DataTable
  function applyTableFilterAndRender() {
    const q = state.searchQuery.trim().toLowerCase();
    let list = state.referidores.filter((r) => !q || r.referidor.toLowerCase().includes(q));

    const { sortKey, sortDir } = state;
    const mult = sortDir === "asc" ? 1 : -1;
    list.sort((a, b) => {
      const va = a[sortKey];
      const vb = b[sortKey];
      if (typeof va === "string") return va.localeCompare(vb, "es") * mult;
      return (va - vb) * mult;
    });

    state.filteredReferidores = list;
    renderTablePage();
  }

  function renderTablePage() {
    const list = state.filteredReferidores;
    const total = list.length;
    const totalPages = Math.max(1, Math.ceil(total / state.pageSize));
    if (state.page > totalPages) state.page = totalPages;

    const start = (state.page - 1) * state.pageSize;
    const end = Math.min(start + state.pageSize, total);
    const slice = list.slice(start, end);

    referidoresTbody.innerHTML = "";

    if (slice.length === 0) {
      const tr = document.createElement("tr");
      tr.innerHTML = `<td colspan="6" style="text-align:center; padding: 28px; color: var(--text-muted);">No se encontraron referidores con el criterio actual.</td>`;
      referidoresTbody.appendChild(tr);
    } else {
      slice.forEach((row) => {
        const tr = document.createElement("tr");
        tr.innerHTML = `
          <td class="ref-name">${escapeHtml(row.referidor)}</td>
          <td class="num">${fmtInt(row.total_clientes)}</td>
          <td class="num">${fmtInt(row.clientes_vencidos)}</td>
          <td class="num"><strong>${fmtUSD(row.pago_minimo_usd)}</strong></td>
          <td class="num">${fmtUSD(row.pago_total_usd)}</td>
          <td class="actions-col">
            <div class="row-actions">
              <button type="button" class="btn btn-outline btn-sm btn-preview">Ver</button>
              <button type="button" class="btn btn-seg btn-sm btn-log-seg">Registrar gestión</button>
              <button type="button" class="btn btn-download btn-sm btn-dl-one">Descargar Excel</button>
            </div>
          </td>
        `;

        tr.querySelector(".btn-preview").addEventListener("click", () => openReferidorModal(row.referidor));
        tr.querySelector(".btn-log-seg").addEventListener("click", () => openSeguimientoForRow(row));
        tr.querySelector(".btn-dl-one").addEventListener("click", () => downloadReferidor(row.referidor));
        referidoresTbody.appendChild(tr);
      });
    }

    tableCountInfo.textContent =
      total === 0
        ? "Mostrando 0 referidores"
        : `Mostrando ${fmtInt(start + 1)}–${fmtInt(end)} de ${fmtInt(total)} referidores`;

    renderPagination(totalPages);
  }

  function renderPagination(totalPages) {
    paginationControls.innerHTML = "";
    if (totalPages <= 1) return;

    const addBtn = (label, page, disabled = false, active = false) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "page-btn" + (active ? " active" : "");
      btn.textContent = label;
      btn.disabled = disabled;
      btn.addEventListener("click", () => {
        state.page = page;
        renderTablePage();
      });
      paginationControls.appendChild(btn);
    };

    addBtn("‹ Anterior", state.page - 1, state.page === 1);

    const maxButtons = 5;
    let startP = Math.max(1, state.page - 2);
    let endP = Math.min(totalPages, startP + maxButtons - 1);
    startP = Math.max(1, endP - maxButtons + 1);

    for (let p = startP; p <= endP; p++) {
      addBtn(String(p), p, false, p === state.page);
    }

    addBtn("Siguiente ›", state.page + 1, state.page === totalPages);
  }

  searchReferidor.addEventListener("input", () => {
    state.searchQuery = searchReferidor.value;
    state.page = 1;
    applyTableFilterAndRender();
  });

  pageSizeSelect.addEventListener("change", () => {
    state.pageSize = parseInt(pageSizeSelect.value, 10) || 25;
    state.page = 1;
    renderTablePage();
  });

  document.querySelectorAll("#referidoresTable th.sortable").forEach((th) => {
    th.addEventListener("click", () => {
      const key = th.dataset.sort;
      if (state.sortKey === key) {
        state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
      } else {
        state.sortKey = key;
        state.sortDir = key === "referidor" ? "asc" : "desc";
      }

      document.querySelectorAll("#referidoresTable th.sortable").forEach((el) => {
        el.classList.remove("active-sort", "asc", "desc");
      });
      th.classList.add("active-sort", state.sortDir);
      applyTableFilterAndRender();
    });
  });

  // Downloads
  function downloadReferidor(referidorName) {
    const qs = buildFilterQuery({ referidor: referidorName });
    window.location.href = `/api/download/referidor?${qs}`;
  }

  btnDownloadZip.addEventListener("click", () => {
    const qs = buildFilterQuery();
    window.location.href = `/api/download/zip?${qs}`;
  });

  btnDownloadConsolidado.addEventListener("click", () => {
    const qs = buildFilterQuery();
    window.location.href = `/api/download/consolidado?${qs}`;
  });

  // Preview Modal
  async function openReferidorModal(referidorName) {
    state.modalReferidor = referidorName;
    modalTitle.textContent = referidorName;
    modalSubtitle.textContent = "Cargando clientes...";
    modalSearch.value = "";
    modalTbody.innerHTML = "";
    detailModal.classList.remove("hidden");

    const showTotal = chkIncludeTotalCol.checked;
    document.querySelectorAll(".modal-col-total").forEach((el) => {
      el.classList.toggle("hidden", !showTotal);
    });

    try {
      const qs = buildFilterQuery({ referidor: referidorName });
      const resp = await fetch(`/api/referidor-detail?${qs}`);
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || "No se pudo cargar el detalle.");

      state.modalRows = data.rows || [];
      modalSubtitle.textContent = `${fmtInt(data.total)} clientes · Pago Mínimo: ${fmtUSD(
        data.pago_minimo_usd
      )} · Pago Total: ${fmtUSD(data.pago_total_usd)}`;
      renderModalRows();
    } catch (err) {
      modalSubtitle.textContent = err.message;
    }
  }

  function vencBadgeClass(venc) {
    const v = String(venc || "").toLowerCase();
    if (v === "vigente") return "badge-venc badge-vigente";
    if (v.includes("30") || v.includes("60")) return "badge-venc badge-mora-mid";
    return "badge-venc badge-mora";
  }

  function renderModalRows() {
    const q = modalSearch.value.trim().toLowerCase();
    const showTotal = chkIncludeTotalCol.checked;
    const filtered = state.modalRows.filter((r) => {
      if (!q) return true;
      return (
        r.documento.toLowerCase().includes(q) ||
        r.nombre.toLowerCase().includes(q) ||
        r.email.toLowerCase().includes(q) ||
        r.tipo_vencimiento.toLowerCase().includes(q)
      );
    });

    modalTbody.innerHTML = "";
    const limit = 300;
    filtered.slice(0, limit).forEach((r) => {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td><code>${escapeHtml(r.documento)}</code></td>
        <td>${escapeHtml(r.nombre)}</td>
        <td>${escapeHtml(r.telefono)}</td>
        <td>${escapeHtml(r.email)}</td>
        <td class="num">${fmtUSD(r.pago_minimo_usd)}</td>
        <td class="num modal-col-total ${showTotal ? "" : "hidden"}">${fmtUSD(r.pago_total_usd)}</td>
        <td><span class="${vencBadgeClass(r.tipo_vencimiento)}">${escapeHtml(r.tipo_vencimiento)}</span></td>
        <td>${escapeHtml(r.referidor)}</td>
      `;
      modalTbody.appendChild(tr);
    });

    if (filtered.length > limit) {
      const tr = document.createElement("tr");
      tr.innerHTML = `<td colspan="8" style="text-align:center; color: var(--text-muted); padding: 14px;">Mostrando los primeros ${limit} de ${fmtInt(
        filtered.length
      )} registros. Descarga el Excel para ver el listado completo.</td>`;
      modalTbody.appendChild(tr);
    }
  }

  modalSearch.addEventListener("input", renderModalRows);
  modalDownloadBtn.addEventListener("click", () => {
    if (state.modalReferidor) downloadReferidor(state.modalReferidor);
  });

  function closeModal() {
    detailModal.classList.add("hidden");
  }
  modalCloseBtn.addEventListener("click", closeModal);
  detailModal.addEventListener("click", (e) => {
    if (e.target === detailModal) closeModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !detailModal.classList.contains("hidden")) closeModal();
  });

  // Clear ephemeral session
  btnClearSession.addEventListener("click", async () => {
    try {
      await fetch("/api/clear", { method: "POST" });
      resultsSection.classList.add("hidden");
      btnClearSession.classList.add("hidden");
      lastProcessedBadge.classList.add("hidden");
      state.referidores = [];
      showAlert("Los datos temporales han sido eliminados de memoria.", "info");
    } catch {
      showAlert("No se pudo limpiar la sesión.", "error");
    }
  });

  // ==========================================
  // TABS & SEGUIMIENTO DE REFERIDORES
  // ==========================================

  function normalizeTextKey(str) {
    return String(str || "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .toUpperCase();
  }

  function switchTab(tabName) {
    const isSeg = tabName === "seguimiento";
    const isMail = tabName === "correos";
    tabBtnSegmentador.classList.toggle("active", !isSeg && !isMail);
    tabBtnSeguimiento.classList.toggle("active", isSeg);
    tabBtnCorreos.classList.toggle("active", isMail);

    panelSegmentador.classList.toggle("hidden", isSeg || isMail);
    panelSeguimiento.classList.toggle("hidden", !isSeg);
    panelCorreos.classList.toggle("hidden", !isMail);

    if (isSeg && !state.seguimientosLoaded) {
      loadSeguimientos();
    }
    if (isMail) {
      loadEmailTab();
    }
  }

  tabBtnSegmentador.addEventListener("click", () => switchTab("segmentador"));
  tabBtnSeguimiento.addEventListener("click", () => switchTab("seguimiento"));
  tabBtnCorreos.addEventListener("click", () => switchTab("correos"));

  // Searchable Closed Combobox for Referidores
  function setSelectedReferidor(value) {
    segReferidor.value = value || "";
    if (value) {
      segReferidorDisplay.textContent = value;
      segReferidorDisplay.className = "combo-selected";
    } else {
      segReferidorDisplay.textContent = "Seleccionar referidor...";
      segReferidorDisplay.className = "combo-placeholder";
    }
  }

  function renderComboOptions(filterText = "") {
    const q = normalizeTextKey(filterText);
    const matches = state.catalogoReferidores.filter((name) => !q || normalizeTextKey(name).includes(q));
    refComboList.innerHTML = "";

    if (matches.length === 0) {
      refComboList.innerHTML = `<li class="combo-empty">No se encontraron referidores.</li>`;
      return;
    }

    const currentKey = normalizeTextKey(segReferidor.value);
    matches.forEach((name) => {
      const li = document.createElement("li");
      li.className = "combo-item" + (normalizeTextKey(name) === currentKey ? " active" : "");
      li.textContent = name;
      li.setAttribute("role", "option");
      li.addEventListener("click", () => {
        setSelectedReferidor(name);
        closeCombo();
        // Auto-fill stats if this referidor is in the loaded Excel cut
        const loadedMatch = state.referidores.find(
          (r) => normalizeTextKey(r.referidor) === normalizeTextKey(name)
        );
        if (loadedMatch) {
          const morosos = loadedMatch.clientes_vencidos > 0 ? loadedMatch.clientes_vencidos : loadedMatch.total_clientes;
          if (!segCantidadClientes.value && morosos > 0) segCantidadClientes.value = morosos;
          if (!segPagoMinimo.value && loadedMatch.pago_minimo_usd > 0) {
            segPagoMinimo.value = Number(loadedMatch.pago_minimo_usd).toFixed(2);
          }
        }
      });
      refComboList.appendChild(li);
    });
  }

  function openCombo() {
    refComboPanel.classList.remove("hidden");
    segReferidorTrigger.classList.add("open");
    segReferidorTrigger.setAttribute("aria-expanded", "true");
    refComboSearch.value = "";
    renderComboOptions("");
    setTimeout(() => refComboSearch.focus(), 10);
  }

  function closeCombo() {
    refComboPanel.classList.add("hidden");
    segReferidorTrigger.classList.remove("open");
    segReferidorTrigger.setAttribute("aria-expanded", "false");
  }

  segReferidorTrigger.addEventListener("click", () => {
    if (refComboPanel.classList.contains("hidden")) {
      openCombo();
    } else {
      closeCombo();
    }
  });

  refComboSearch.addEventListener("input", () => {
    renderComboOptions(refComboSearch.value);
  });

  document.addEventListener("click", (e) => {
    if (!refComboWrap.contains(e.target)) {
      closeCombo();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !refComboPanel.classList.contains("hidden")) {
      closeCombo();
    }
  });

  function openSeguimientoForRow(row) {
    const targetKey = normalizeTextKey(row.referidor);
    const catalogMatch = state.catalogoReferidores.find((name) => normalizeTextKey(name) === targetKey);
    setSelectedReferidor(catalogMatch || "");

    const morosos = row.clientes_vencidos > 0 ? row.clientes_vencidos : row.total_clientes;
    segCantidadClientes.value = morosos > 0 ? morosos : "";
    segPagoMinimo.value = row.pago_minimo_usd > 0 ? Number(row.pago_minimo_usd).toFixed(2) : "";

    switchTab("seguimiento");
    if (!catalogMatch) {
      showAlert(
        `El referidor "${row.referidor}" no coincide exactamente con la lista cerrada; selecciónalo en el desplegable.`,
        "info"
      );
    }
    segCanal.focus();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function loadCatalogos() {
    try {
      const resp = await fetch("/api/seguimiento/catalogos");
      const data = await resp.json();
      state.catalogoReferidores = data.referidores || [];
      renderComboOptions("");
    } catch {
      state.catalogoReferidores = [];
    }
  }

  function estadoBadgeClass(estado) {
    const e = normalizeTextKey(estado);
    if (e.includes("CERRADO") || e.includes("COMPROMISO") || e.includes("ENVIADO")) {
      return "badge-venc badge-vigente";
    }
    if (e.includes("SIN RESPUESTA")) {
      return "badge-venc badge-mora";
    }
    return "badge-venc badge-mora-mid";
  }

  function renderSeguimientosTable() {
    const q = normalizeTextKey(searchSeguimiento.value);
    const filtered = state.seguimientos.filter((r) => {
      if (!q) return true;
      return (
        normalizeTextKey(r.referidor).includes(q) ||
        normalizeTextKey(r.canal).includes(q) ||
        normalizeTextKey(r.estado).includes(q) ||
        normalizeTextKey(r.observaciones).includes(q)
      );
    });

    seguimientoTbody.innerHTML = "";
    if (filtered.length === 0) {
      seguimientoTbody.innerHTML = `<tr><td colspan="8" style="text-align:center; padding: 28px; color: var(--text-muted);">No hay registros de seguimiento para mostrar.</td></tr>`;
      return;
    }

    filtered.forEach((r) => {
      const tr = document.createElement("tr");
      const cliStr =
        r.cantidadReferidosMorosos !== null && r.cantidadReferidosMorosos !== ""
          ? fmtInt(r.cantidadReferidosMorosos)
          : "—";
      const montoStr =
        r.montoMinimoUsd !== null && r.montoMinimoUsd !== "" ? fmtUSD(r.montoMinimoUsd) : "—";
      tr.innerHTML = `
        <td style="white-space:nowrap;">${escapeHtml(r.fechaCreacion || "—")}</td>
        <td class="ref-name">${escapeHtml(r.referidor || "—")}</td>
        <td>${escapeHtml(r.canal || "—")}</td>
        <td><span class="${estadoBadgeClass(r.estado)}">${escapeHtml(r.estado || "—")}</span></td>
        <td style="white-space:nowrap;">${escapeHtml(r.fechaRespuesta || "—")}</td>
        <td class="num">${cliStr}</td>
        <td class="num"><strong>${montoStr}</strong></td>
        <td class="obs-cell">${escapeHtml(r.observaciones || "—")}</td>
      `;
      seguimientoTbody.appendChild(tr);
    });
  }

  async function loadSeguimientos() {
    seguimientoTbody.innerHTML = `<tr><td colspan="8" style="text-align:center; padding: 28px; color: var(--text-muted);">Cargando historial...</td></tr>`;
    try {
      const resp = await fetch("/api/seguimiento");
      const data = await resp.json();
      if (!resp.ok) {
        seguimientoTbody.innerHTML = `<tr><td colspan="8" style="text-align:center; padding: 28px; color: var(--text-muted);">${escapeHtml(
          data.detail || "No se pudo cargar el historial."
        )}</td></tr>`;
        return;
      }
      state.seguimientos = data.registros || [];
      state.seguimientosLoaded = true;
      renderSeguimientosTable();
    } catch {
      seguimientoTbody.innerHTML = `<tr><td colspan="8" style="text-align:center; padding: 28px; color: var(--text-muted);">Error de conexión al cargar el historial.</td></tr>`;
    }
  }

  searchSeguimiento.addEventListener("input", renderSeguimientosTable);
  btnRefreshSeguimientos.addEventListener("click", loadSeguimientos);

  btnResetSegForm.addEventListener("click", () => {
    seguimientoForm.reset();
    setSelectedReferidor("");
  });

  seguimientoForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideAlert();

    const referidorVal = segReferidor.value.trim();
    const canalVal = segCanal.value.trim();
    const estadoVal = segEstado.value.trim();
    const cantidadVal = parseInt(segCantidadClientes.value, 10);
    const montoVal = parseFloat(segPagoMinimo.value);
    const obsVal = segObservaciones.value.trim();

    if (!referidorVal) {
      showAlert("Debes seleccionar un referidor de la lista.", "error");
      openCombo();
      return;
    }
    if (!canalVal) {
      showAlert("Debes seleccionar un canal de contacto.", "error");
      segCanal.focus();
      return;
    }
    if (!estadoVal) {
      showAlert("Debes seleccionar un estado / resultado.", "error");
      segEstado.focus();
      return;
    }
    if (isNaN(cantidadVal) || cantidadVal <= 0) {
      showAlert("La cantidad de referidos morosos es obligatoria y debe ser mayor a 0.", "error");
      segCantidadClientes.focus();
      return;
    }
    if (isNaN(montoVal) || montoVal <= 0) {
      showAlert("El monto total mínimo a cancelar (USD) es obligatorio y debe ser mayor a 0.", "error");
      segPagoMinimo.focus();
      return;
    }
    if (!obsVal) {
      showAlert("Las observaciones son obligatorias.", "error");
      segObservaciones.focus();
      return;
    }

    const payload = {
      referidor: referidorVal.toUpperCase(),
      canal: canalVal.toUpperCase(),
      estado: estadoVal.toUpperCase(),
      fecha_respuesta: segFechaRespuesta.value || "",
      cantidad_referidos_morosos: cantidadVal,
      monto_minimo_usd: Number(montoVal.toFixed(2)),
      observaciones: obsVal.toUpperCase(),
    };

    btnSaveSeguimiento.disabled = true;
    segSpinner.classList.remove("hidden");

    try {
      const resp = await fetch("/api/seguimiento", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.detail || "No se pudo guardar el registro.");
      }

      showAlert(`Registro de "${payload.referidor}" guardado exitosamente.`, "success");
      seguimientoForm.reset();
      setSelectedReferidor("");

      if (data.registro) {
        state.seguimientos.unshift(data.registro);
        state.seguimientosLoaded = true;
        renderSeguimientosTable();
      } else {
        loadSeguimientos();
      }
    } catch (err) {
      showAlert(err.message || "Error al guardar el registro.", "error");
    } finally {
      btnSaveSeguimiento.disabled = false;
      segSpinner.classList.add("hidden");
    }
  });

  // ==========================================
  // ENVÍO DE CORREOS POR OUTLOOK
  // ==========================================

  function initDefaultFechaCorte() {
    if (!emailFechaCorte.value) {
      const now = new Date();
      const yyyy = now.getFullYear();
      const mm = String(now.getMonth() + 1).padStart(2, "0");
      const dd = String(now.getDate()).padStart(2, "0");
      emailFechaCorte.value = `${yyyy}-${mm}-${dd}`;
    }
  }

  async function loadEmailTab() {
    initDefaultFechaCorte();
    await Promise.all([loadEmailContacts(), loadEmailPreview(), loadEmailLogs()]);
    state.emailsTabLoaded = true;
  }

  async function loadEmailContacts() {
    try {
      const resp = await fetch("/api/emails/contacts");
      const data = await resp.json();
      state.emailContacts = data.contacts || [];
      if (data.smtp_configured) {
        smtpStatusBadge.textContent = `SMTP activo: ${data.smtp_user}`;
        smtpStatusBadge.className = "badge badge-connected";
      } else {
        smtpStatusBadge.textContent = "Configurar SMTP_USER / SMTP_PASSWORD en Render";
        smtpStatusBadge.className = "badge badge-disconnected";
      }
      renderContactsTable();
    } catch {
      smtpStatusBadge.textContent = "Error verificando correo";
      smtpStatusBadge.className = "badge badge-disconnected";
    }
  }

  function renderContactsTable() {
    contactsTbody.innerHTML = "";
    if (!state.emailContacts.length) {
      contactsTbody.innerHTML = `<tr><td colspan="4" style="text-align:center; padding: 20px; color: var(--text-muted);">No hay destinatarios configurados.</td></tr>`;
      return;
    }
    state.emailContacts.forEach((c) => {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td class="ref-name">${escapeHtml(c.referidor)}</td>
        <td>${escapeHtml(c.responsable)}</td>
        <td><code>${escapeHtml(c.email)}</code></td>
        <td class="actions-col">
          <button type="button" class="btn btn-danger-soft btn-sm btn-del-contact">Eliminar</button>
        </td>
      `;
      tr.querySelector(".btn-del-contact").addEventListener("click", async () => {
        try {
          const resp = await fetch(`/api/emails/contacts?referidor=${encodeURIComponent(c.referidor)}`, {
            method: "DELETE",
          });
          if (resp.ok) {
            await Promise.all([loadEmailContacts(), loadEmailPreview()]);
          }
        } catch {
          showAlert("No se pudo eliminar el contacto.", "error");
        }
      });
      contactsTbody.appendChild(tr);
    });
  }

  contactForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideAlert();
    const payload = {
      referidor: contactReferidor.value.trim(),
      responsable: contactResponsable.value.trim(),
      email: contactEmail.value.trim(),
    };
    if (!payload.referidor || !payload.responsable || !payload.email) {
      showAlert("Completa Referidor, Responsable y Correo.", "error");
      return;
    }
    try {
      const resp = await fetch("/api/emails/contacts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || "No se pudo guardar el contacto.");
      contactForm.reset();
      showAlert(`Contacto "${payload.referidor}" guardado.`, "success");
      await Promise.all([loadEmailContacts(), loadEmailPreview()]);
    } catch (err) {
      showAlert(err.message, "error");
    }
  });

  async function loadEmailPreview() {
    emailDispatchTbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding: 24px; color: var(--text-muted);">Cargando destinatarios...</td></tr>`;
    try {
      const useDemo = chkEmailDemoData.checked ? "true" : "false";
      const resp = await fetch(`/api/emails/preview?use_demo_data=${useDemo}`);
      const data = await resp.json();
      state.emailPreviewItems = data.items || [];
      renderEmailDispatchTable();
    } catch {
      emailDispatchTbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding: 24px; color: var(--text-muted);">Error cargando destinatarios.</td></tr>`;
    }
  }

  function renderEmailDispatchTable() {
    emailDispatchTbody.innerHTML = "";
    if (!state.emailPreviewItems.length) {
      emailDispatchTbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding: 24px; color: var(--text-muted);">No hay destinatarios en el directorio.</td></tr>`;
      return;
    }

    state.emailPreviewItems.forEach((item) => {
      const tr = document.createElement("tr");
      let statusBadge = `<span class="badge-venc badge-mora-mid">PENDIENTE</span>`;
      if (item.enviado_hoy) {
        statusBadge = `<span class="badge-venc badge-vigente">YA ENVIADO HOY</span>`;
      } else if (item.cantidad_usuarios === 0) {
        statusBadge = `<span class="badge-venc badge-neutral">SIN SALDO</span>`;
      }

      tr.innerHTML = `
        <td class="ref-name">${escapeHtml((item.referidores || []).join(", "))}</td>
        <td>${escapeHtml(item.responsable)}</td>
        <td><code>${escapeHtml(item.email)}</code></td>
        <td class="num">${fmtInt(item.cantidad_usuarios)}</td>
        <td class="num"><strong>${fmtUSD(item.monto_total_usd)}</strong></td>
        <td>${statusBadge}</td>
        <td class="actions-col">
          <button type="button" class="btn btn-primary btn-sm btn-send-one" ${item.puede_enviar ? "" : "disabled"}>
            ${item.enviado_hoy ? "Enviado" : "Enviar"}
          </button>
        </td>
      `;

      tr.querySelector(".btn-send-one").addEventListener("click", () => sendEmails([item.email]));
      emailDispatchTbody.appendChild(tr);
    });
  }

  async function sendEmails(targetEmails = null) {
    hideAlert();
    initDefaultFechaCorte();
    const fechaCorte = emailFechaCorte.value;
    if (!fechaCorte) {
      showAlert("Selecciona la fecha de corte antes de enviar.", "error");
      return;
    }

    btnSendAllEmails.disabled = true;
    emailBulkSpinner.classList.remove("hidden");

    try {
      const resp = await fetch("/api/emails/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fecha_corte: fechaCorte,
          target_emails: targetEmails,
          use_demo_data: chkEmailDemoData.checked,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.detail || "Error al enviar correos.");

      const results = data.results || [];
      const sentCount = results.filter((r) => r.status === "ENVIADO").length;
      const errItems = results.filter((r) => r.status === "ERROR");
      const skipCount = results.filter((r) => r.status === "OMITIDO").length;

      if (errItems.length > 0) {
        showAlert(
          `Enviados: ${sentCount} · Omitidos: ${skipCount} · Errores: ${errItems.length} (${errItems[0].detail})`,
          "error"
        );
      } else {
        showAlert(`Proceso completado: ${sentCount} correo(s) enviado(s), ${skipCount} omitido(s).`, "success");
      }

      await Promise.all([loadEmailPreview(), loadEmailLogs()]);
    } catch (err) {
      showAlert(err.message || "Error al enviar correos.", "error");
    } finally {
      btnSendAllEmails.disabled = false;
      emailBulkSpinner.classList.add("hidden");
    }
  }

  btnSendAllEmails.addEventListener("click", () => sendEmails(null));
  btnRefreshEmails.addEventListener("click", loadEmailTab);
  chkEmailDemoData.addEventListener("change", loadEmailPreview);

  async function loadEmailLogs() {
    emailLogsTbody.innerHTML = `<tr><td colspan="9" style="text-align:center; padding: 24px; color: var(--text-muted);">Cargando historial de envíos...</td></tr>`;
    try {
      const resp = await fetch("/api/emails/logs");
      const data = await resp.json();
      if (!resp.ok) {
        emailLogsTbody.innerHTML = `<tr><td colspan="9" style="text-align:center; padding: 24px; color: var(--text-muted);">${escapeHtml(
          data.detail || "No se pudo cargar el historial."
        )}</td></tr>`;
        return;
      }
      const logs = data.logs || [];
      if (!logs.length) {
        emailLogsTbody.innerHTML = `<tr><td colspan="9" style="text-align:center; padding: 24px; color: var(--text-muted);">Aún no hay correos enviados registrados.</td></tr>`;
        return;
      }
      emailLogsTbody.innerHTML = "";
      logs.forEach((l) => {
        const badgeCls = l.estadoEnvio === "ENVIADO" ? "badge-venc badge-vigente" : "badge-venc badge-mora";
        const tr = document.createElement("tr");
        tr.innerHTML = `
          <td style="white-space:nowrap;">${escapeHtml(l.fechaEnvio)}</td>
          <td style="white-space:nowrap;">${escapeHtml(l.fechaCorte)}</td>
          <td class="ref-name">${escapeHtml(l.responsable)}</td>
          <td><code>${escapeHtml(l.email)}</code></td>
          <td>${escapeHtml(l.referidores)}</td>
          <td class="num">${fmtInt(l.cantidadUsuarios)}</td>
          <td class="num"><strong>${fmtUSD(l.montoTotalUsd)}</strong></td>
          <td><span class="${badgeCls}">${escapeHtml(l.estadoEnvio)}</span></td>
          <td class="obs-cell">${escapeHtml(l.detalle || "—")}</td>
        `;
        emailLogsTbody.appendChild(tr);
      });
    } catch {
      emailLogsTbody.innerHTML = `<tr><td colspan="9" style="text-align:center; padding: 24px; color: var(--text-muted);">Error al consultar el historial de envíos.</td></tr>`;
    }
  }

  btnRefreshEmailLogs.addEventListener("click", loadEmailLogs);

  // Initial boot: load catalogos, check if ephemeral data already exists & try fetching BCV rate
  (async function init() {
    loadCatalogos();
    try {
      const resp = await fetch("/api/status");
      const status = await resp.json();
      if (status.has_data) {
        inputTasa.value = status.tasa;
        const sumResp = await fetch("/api/summary");
        if (sumResp.ok) {
          const sumData = await sumResp.json();
          renderDashboard(sumData, true);
        }
      } else {
        fetchBcvRate(true);
      }
    } catch {
      // Ignore boot errors
    }
  })();
})();
