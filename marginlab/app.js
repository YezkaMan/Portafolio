(() => {
  'use strict';

  const STORAGE_KEY = 'marginlab_v2_state';

  const DEFAULT_PRODUCTS = [
    {
      id: 'PRD-1',
      name: 'Caja Churros Clásicos x6',
      sku: 'CHR-06',
      channel: 'Mostrador / Local',
      price: 18000,
      material: 3800,
      packaging: 850,
      logistics: 0,
      feePct: 2.5,
      wastePct: 3.0,
      volume: 420,
    },
    {
      id: 'PRD-2',
      name: 'Box Degustación Rellenos x12',
      sku: 'CHR-12',
      channel: 'Web directa',
      price: 34000,
      material: 7200,
      packaging: 1600,
      logistics: 5500,
      feePct: 3.8,
      wastePct: 2.5,
      volume: 160,
    },
    {
      id: 'PRD-3',
      name: 'Combo Familiar Fin de Semana',
      sku: 'CMB-FAM',
      channel: 'Marketplace / App',
      price: 42000,
      material: 10500,
      packaging: 2100,
      logistics: 6500,
      feePct: 18.0,
      wastePct: 4.0,
      volume: 110,
    },
    {
      id: 'PRD-4',
      name: 'Promo Mini Churros x4',
      sku: 'MNI-04',
      channel: 'Marketplace / App',
      price: 9500,
      material: 2900,
      packaging: 950,
      logistics: 4500,
      feePct: 16.5,
      wastePct: 5.0,
      volume: 95,
    },
  ];

  const state = {
    products: [],
    fixedMonthly: 2400000,
    allocMode: 'volume',
    sim: {
      targetMargin: 25,
      inputDeltaPct: 0,
      discountPct: 0,
      volumeDeltaPct: 0,
    },
    selectedId: null,
  };

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => [...document.querySelectorAll(sel)];

  function normalizeText(str) {
    return String(str ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  }

  function escapeHtml(val) {
    return String(val ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    }[ch]));
  }

  function formatMoney(num) {
    const n = Number(num);
    if (!Number.isFinite(n)) return '—';
    return new Intl.NumberFormat('es-CO', {
      style: 'currency',
      currency: 'COP',
      maximumFractionDigits: 0,
    }).format(n);
  }

  function formatPct(num) {
    if (!Number.isFinite(num)) return '0.0%';
    return `${num.toFixed(1)}%`;
  }

  function computeMetrics(products) {
    const inputMult = 1 + state.sim.inputDeltaPct / 100;
    const priceMult = Math.max(0.05, 1 - state.sim.discountPct / 100);
    const volMult = Math.max(0.1, 1 + state.sim.volumeDeltaPct / 100);

    const enriched = products.map((p) => {
      const effectivePrice = p.price * priceMult;
      const simVolume = Math.max(1, Math.round(p.volume * volMult));
      const baseDirect = (p.material + p.packaging + p.logistics) * inputMult;
      const wasteCost = baseDirect * (p.wastePct / 100);
      const feeCost = effectivePrice * (p.feePct / 100);
      const variableUnitCost = baseDirect + wasteCost + feeCost;
      const revenue = effectivePrice * simVolume;

      return {
        ...p,
        effectivePrice,
        simVolume,
        variableUnitCost,
        feeCost,
        directWithWaste: baseDirect + wasteCost,
        revenue,
        fixedAllocated: 0,
        fixedUnitCost: 0,
        totalUnitCost: 0,
        netUnitProfit: 0,
        netMarginPct: 0,
        monthlyNetProfit: 0,
        recommendedPrice: 0,
        health: 'healthy',
      };
    });

    const totalVol = enriched.reduce((s, x) => s + x.simVolume, 0);
    const totalRev = enriched.reduce((s, x) => s + x.revenue, 0);
    const count = enriched.length || 1;
    const targetDecimal = Math.min(0.85, Math.max(0, state.sim.targetMargin / 100));

    return enriched.map((item) => {
      let fixedAllocated = 0;
      if (state.allocMode === 'revenue' && totalRev > 0) {
        fixedAllocated = state.fixedMonthly * (item.revenue / totalRev);
      } else if (state.allocMode === 'equal') {
        fixedAllocated = state.fixedMonthly / count;
      } else {
        fixedAllocated = totalVol > 0 ? state.fixedMonthly * (item.simVolume / totalVol) : 0;
      }

      const fixedUnitCost = fixedAllocated / item.simVolume;
      const totalUnitCost = item.variableUnitCost + fixedUnitCost;
      const netUnitProfit = item.effectivePrice - totalUnitCost;
      const netMarginPct = item.effectivePrice > 0 ? (netUnitProfit / item.effectivePrice) * 100 : -100;
      const monthlyNetProfit = netUnitProfit * item.simVolume;

      // Precio sugerido para lograr margen neto objetivo sobre precio final:
      // P - P*feeRate - (directWithWaste + waste + fixedUnitCost) = targetDecimal * P
      const nonFeeVarPlusFixed = item.directWithWaste + fixedUnitCost;
      const denom = 1 - item.feePct / 100 - targetDecimal;
      const recommendedPrice = denom > 0.05 ? nonFeeVarPlusFixed / denom : totalUnitCost * (1 + targetDecimal);

      let health = 'healthy';
      if (netUnitProfit < 0) {
        health = 'loss';
      } else if (netMarginPct < state.sim.targetMargin) {
        health = 'warning';
      }

      return {
        ...item,
        fixedAllocated,
        fixedUnitCost,
        totalUnitCost,
        netUnitProfit,
        netMarginPct,
        monthlyNetProfit,
        recommendedPrice,
        health,
      };
    });
  }

  function renderSummary(rows) {
    const count = rows.length;
    if (!count) {
      $('#kpiAvgMargin').textContent = '—';
      $('#kpiProductCount').textContent = 'Sin productos en catálogo';
      $('#kpiSimProfit').textContent = '—';
      $('#kpiBelowTarget').textContent = '0';
      $('#kpiNegative').textContent = '0';
      $('#segVarCost').style.width = '0%';
      $('#segFixedCost').style.width = '0%';
      $('#segProfit').style.width = '0%';
      $('#breakdownPriceLabel').textContent = 'Precio: —';
      return;
    }

    const avgMargin = rows.reduce((s, r) => s + r.netMarginPct, 0) / count;
    const totalProfit = rows.reduce((s, r) => s + r.monthlyNetProfit, 0);
    const belowTarget = rows.filter((r) => r.health === 'warning').length;
    const negative = rows.filter((r) => r.health === 'loss').length;

    $('#kpiAvgMargin').textContent = formatPct(avgMargin);
    $('#kpiProductCount').textContent = `${count} productos evaluados`;
    $('#kpiSimProfit').textContent = formatMoney(totalProfit);
    $('#kpiBelowTarget').textContent = String(belowTarget);
    $('#kpiNegative').textContent = String(negative);

    const activeRow = rows.find((r) => r.id === state.selectedId) || rows[0];
    if (activeRow && activeRow.effectivePrice > 0) {
      const p = activeRow.effectivePrice;
      const wVar = Math.max(0, Math.min(100, Math.round((activeRow.variableUnitCost / p) * 100)));
      const wFix = Math.max(0, Math.min(100 - wVar, Math.round((activeRow.fixedUnitCost / p) * 100)));
      const wProf = Math.max(0, 100 - wVar - wFix);
      $('#segVarCost').style.width = `${wVar}%`;
      $('#segFixedCost').style.width = `${wFix}%`;
      $('#segProfit').style.width = `${wProf}%`;
      $('#breakdownPriceLabel').textContent = `${activeRow.sku} · ${formatMoney(p)}`;
    }
  }

  function renderFilters(rows) {
    const chSel = $('#filterChannel');
    const prev = chSel.value;
    const channels = [...new Set(rows.map((r) => r.channel).filter(Boolean))];
    chSel.innerHTML =
      '<option value="">Canal: todos</option>' +
      channels.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    if (channels.includes(prev)) chSel.value = prev;
  }

  function getFilteredRows(rows) {
    const q = normalizeText($('#filterSearch').value.trim());
    const ch = $('#filterChannel').value;
    const health = $('#filterHealth').value;

    return rows.filter((r) => {
      if (ch && r.channel !== ch) return false;
      if (health && r.health !== health) return false;
      if (!q) return true;
      return normalizeText([r.name, r.sku, r.channel].join(' ')).includes(q);
    });
  }

  function healthBadge(health) {
    if (health === 'loss') return '<span class="badge-health health--loss">Pérdida</span>';
    if (health === 'warning') return '<span class="badge-health health--warning">Bajo meta</span>';
    return '<span class="badge-health health--healthy">Saludable</span>';
  }

  function renderTable(rows) {
    const filtered = getFilteredRows(rows);
    $('#catalogCounter').textContent = `${filtered.length} de ${rows.length} SKUs`;
    $('#emptyState').hidden = filtered.length > 0;

    $('#catalogBody').innerHTML = filtered
      .map(
        (r) => `
        <tr data-prod-id="${escapeHtml(r.id)}" class="${r.id === state.selectedId ? 'is-selected' : ''}">
          <td>
            <strong>${escapeHtml(r.name)}</strong><br>
            <span class="mono-tag">${escapeHtml(r.sku)} · ${r.simVolume} uds</span>
          </td>
          <td>${escapeHtml(r.channel)}</td>
          <td class="align-right">${formatMoney(r.effectivePrice)}</td>
          <td class="align-right">${formatMoney(r.totalUnitCost)}</td>
          <td class="align-right">
            <strong>${formatPct(r.netMarginPct)}</strong><br>
            <span class="mono-tag">${formatMoney(r.netUnitProfit)}</span>
          </td>
          <td>${healthBadge(r.health)}</td>
        </tr>
      `
      )
      .join('');

    $$('#catalogBody tr').forEach((tr) => {
      tr.addEventListener('click', () => {
        state.selectedId = tr.dataset.prodId;
        renderAll();
      });
    });
  }

  function renderDetail(rows) {
    const row = rows.find((r) => r.id === state.selectedId) || rows[0];
    if (!row) {
      $('#detailSku').textContent = 'SIN SELECCIÓN';
      $('#detailBody').innerHTML =
        '<p class="hint-text">Selecciona un producto de la tabla para ver su desglose unitario y precio objetivo.</p>';
      return;
    }

    state.selectedId = row.id;
    $('#detailSku').textContent = `${row.sku} · ${row.id}`;

    const diffPrice = row.recommendedPrice - row.effectivePrice;
    const recMsg =
      diffPrice > 50
        ? `Para alcanzar tu margen neto objetivo del ${state.sim.targetMargin}%, el precio sugerido es ${formatMoney(row.recommendedPrice)} (+${formatMoney(diffPrice)} sobre el precio actual).`
        : `Con el precio actual de ${formatMoney(row.effectivePrice)} ya cumple o supera la meta de margen neto del ${state.sim.targetMargin}%.`;

    $('#detailBody').innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
        <div>
          <strong style="font-size:15px;">${escapeHtml(row.name)}</strong>
          <span class="mono-tag" style="margin-left:8px;">${escapeHtml(row.channel)}</span>
        </div>
        ${healthBadge(row.health)}
      </div>

      <div class="cost-grid">
        <div class="cost-box"><small>Insumos + empaque + envío</small><strong>${formatMoney(row.directWithWaste)}</strong></div>
        <div class="cost-box"><small>Comisión (${row.feePct}%)</small><strong>${formatMoney(row.feeCost)}</strong></div>
        <div class="cost-box"><small>Costo fijo / ud</small><strong>${formatMoney(row.fixedUnitCost)}</strong></div>
        <div class="cost-box"><small>Utilidad mensual</small><strong>${formatMoney(row.monthlyNetProfit)}</strong></div>
      </div>

      <div class="rec-box">
        <strong>Recomendación de precio:</strong> ${escapeHtml(recMsg)}
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" class="btn btn--secondary btn--xs" id="btnEditSelected">Editar costos / SKU</button>
        <button type="button" class="btn btn--ghost btn--xs btn--danger" id="btnDeleteSelected">Eliminar SKU</button>
      </div>
    `;

    $('#btnEditSelected').addEventListener('click', () => openProductModal(row.id));
    $('#btnDeleteSelected').addEventListener('click', () => {
      state.products = state.products.filter((p) => p.id !== row.id);
      if (state.selectedId === row.id) state.selectedId = state.products[0]?.id ?? null;
      saveState();
      renderAll();
      showToast('Producto eliminado.');
    });
  }

  function syncSimInputs() {
    $('#simTargetMargin').value = state.sim.targetMargin;
    $('#simInputDelta').value = state.sim.inputDeltaPct;
    $('#simDiscount').value = state.sim.discountPct;
    $('#simVolumeDelta').value = state.sim.volumeDeltaPct;

    $('#simInputDeltaVal').textContent = `${state.sim.inputDeltaPct > 0 ? '+' : ''}${state.sim.inputDeltaPct}%`;
    $('#simDiscountVal').textContent = `-${state.sim.discountPct}%`;
    $('#simVolumeDeltaVal').textContent = `${state.sim.volumeDeltaPct > 0 ? '+' : ''}${state.sim.volumeDeltaPct}%`;

    $('#fixedMonthlyTotal').value = state.fixedMonthly;
    $('#fixedAllocMode').value = state.allocMode;
  }

  function renderAll() {
    syncSimInputs();
    const rows = computeMetrics(state.products);
    renderSummary(rows);
    renderFilters(rows);
    renderTable(rows);
    renderDetail(rows);
  }

  let editingId = null;

  function openProductModal(id = null) {
    editingId = id;
    const existing = state.products.find((p) => p.id === id);
    $('#prodModalTitle').textContent = existing ? `Editar ${existing.sku}` : 'Nuevo producto';
    $('#prodModalError').textContent = '';

    $('#pName').value = existing?.name || '';
    $('#pSku').value = existing?.sku || '';
    $('#pChannel').value = existing?.channel || 'Mostrador / Local';
    $('#pPrice').value = existing?.price ?? 18000;
    $('#pMaterial').value = existing?.material ?? 4000;
    $('#pPackaging').value = existing?.packaging ?? 900;
    $('#pLogistics').value = existing?.logistics ?? 1500;
    $('#pFeePct').value = existing?.feePct ?? 3.5;
    $('#pWastePct').value = existing?.wastePct ?? 3;
    $('#pVolume').value = existing?.volume ?? 250;

    $('#productModal').hidden = false;
  }

  function closeProductModal() {
    $('#productModal').hidden = true;
    editingId = null;
  }

  function saveProductFromModal() {
    const name = $('#pName').value.trim();
    const sku = $('#pSku').value.trim() || `SKU-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
    const price = Number($('#pPrice').value);
    const volume = Math.max(1, Math.floor(Number($('#pVolume').value) || 1));

    if (!name) {
      $('#prodModalError').textContent = 'Ingresa el nombre del producto.';
      return;
    }
    if (!Number.isFinite(price) || price <= 0) {
      $('#prodModalError').textContent = 'El precio unitario debe ser mayor que cero.';
      return;
    }

    const payload = {
      id: editingId || `PRD-${Date.now().toString(36).slice(-5).toUpperCase()}`,
      name,
      sku,
      channel: $('#pChannel').value,
      price,
      material: Math.max(0, Number($('#pMaterial').value) || 0),
      packaging: Math.max(0, Number($('#pPackaging').value) || 0),
      logistics: Math.max(0, Number($('#pLogistics').value) || 0),
      feePct: Math.max(0, Number($('#pFeePct').value) || 0),
      wastePct: Math.max(0, Number($('#pWastePct').value) || 0),
      volume,
    };

    if (editingId) {
      state.products = state.products.map((p) => (p.id === editingId ? payload : p));
      state.selectedId = payload.id;
    } else {
      state.products.push(payload);
      state.selectedId = payload.id;
    }

    saveState();
    renderAll();
    closeProductModal();
    showToast(editingId ? 'Producto actualizado.' : 'Producto agregado al catálogo.');
  }

  function loadSampleCatalog() {
    state.products = structuredClone(DEFAULT_PRODUCTS);
    state.selectedId = state.products[0]?.id ?? null;
    saveState();
    renderAll();
    showToast('Catálogo ejemplo cargado.');
  }

  function exportCsv() {
    const rows = computeMetrics(state.products);
    if (!rows.length) {
      showToast('No hay productos para exportar.');
      return;
    }

    const headers = [
      'sku',
      'producto',
      'canal',
      'precio_efectivo',
      'volumen_simulado',
      'costo_variable_u',
      'costo_fijo_u',
      'costo_total_u',
      'margen_neto_pct',
      'utilidad_mensual',
      'precio_sugerido',
    ];

    const esc = (v) => {
      const s = String(v ?? '');
      return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };

    const lines = [
      headers.join(','),
      ...rows.map((r) =>
        [
          r.sku,
          r.name,
          r.channel,
          Math.round(r.effectivePrice),
          r.simVolume,
          Math.round(r.variableUnitCost),
          Math.round(r.fixedUnitCost),
          Math.round(r.totalUnitCost),
          r.netMarginPct.toFixed(1),
          Math.round(r.monthlyNetProfit),
          Math.round(r.recommendedPrice),
        ]
          .map(esc)
          .join(',')
      ),
    ];

    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'marginlab-analisis.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function saveState() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          products: state.products,
          fixedMonthly: state.fixedMonthly,
          allocMode: state.allocMode,
          sim: state.sim,
        })
      );
    } catch {
      showToast('No se pudo guardar en localStorage.');
    }
  }

  function loadState() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (!raw) return;
      if (Array.isArray(raw.products)) state.products = raw.products;
      if (Number.isFinite(Number(raw.fixedMonthly))) state.fixedMonthly = Number(raw.fixedMonthly);
      if (raw.allocMode) state.allocMode = raw.allocMode;
      if (raw.sim) state.sim = { ...state.sim, ...raw.sim };
    } catch {
      // Ignorar datos inválidos
    }
  }

  function resetAll() {
    state.products = [];
    state.fixedMonthly = 2400000;
    state.allocMode = 'volume';
    state.sim = { targetMargin: 25, inputDeltaPct: 0, discountPct: 0, volumeDeltaPct: 0 };
    state.selectedId = null;
    localStorage.removeItem(STORAGE_KEY);
    renderAll();
    showToast('Simulador restablecido.');
  }

  function showToast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('snackbar--show');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => el.classList.remove('snackbar--show'), 2500);
  }

  function bindEvents() {
    $('#btnLoadSample').addEventListener('click', loadSampleCatalog);
    $('#btnNewProduct').addEventListener('click', () => openProductModal(null));
    $('#btnExportCsv').addEventListener('click', exportCsv);
    $('#btnReset').addEventListener('click', resetAll);

    $('#filterSearch').addEventListener('input', () => renderAll());
    $('#filterChannel').addEventListener('change', () => renderAll());
    $('#filterHealth').addEventListener('change', () => renderAll());

    $('#simTargetMargin').addEventListener('input', (e) => {
      state.sim.targetMargin = Math.max(0, Math.min(90, Number(e.target.value) || 0));
      renderAll();
    });

    $('#simInputDelta').addEventListener('input', (e) => {
      state.sim.inputDeltaPct = Number(e.target.value) || 0;
      renderAll();
    });

    $('#simDiscount').addEventListener('input', (e) => {
      state.sim.discountPct = Number(e.target.value) || 0;
      renderAll();
    });

    $('#simVolumeDelta').addEventListener('input', (e) => {
      state.sim.volumeDeltaPct = Number(e.target.value) || 0;
      renderAll();
    });

    $('#btnResetSim').addEventListener('click', () => {
      state.sim.inputDeltaPct = 0;
      state.sim.discountPct = 0;
      state.sim.volumeDeltaPct = 0;
      saveState();
      renderAll();
      showToast('Deslizadores en 0%.');
    });

    $('#btnApplyPriceToSelected').addEventListener('click', () => {
      const rows = computeMetrics(state.products);
      const target = rows.find((r) => r.id === state.selectedId) || rows[0];
      if (!target) return;
      const newPrice = Math.max(100, Math.round(target.recommendedPrice / 100) * 100);
      state.products = state.products.map((p) => (p.id === target.id ? { ...p, price: newPrice } : p));
      state.sim.discountPct = 0;
      saveState();
      renderAll();
      showToast(`Precio de ${target.sku} actualizado a ${formatMoney(newPrice)}.`);
    });

    $('#btnSaveFixed').addEventListener('click', () => {
      state.fixedMonthly = Math.max(0, Number($('#fixedMonthlyTotal').value) || 0);
      state.allocMode = $('#fixedAllocMode').value;
      saveState();
      renderAll();
      showToast('Costos fijos actualizados.');
    });

    $('#btnCloseProdModal').addEventListener('click', closeProductModal);
    $('#btnCancelProdModal').addEventListener('click', closeProductModal);
    $('#btnSaveProdModal').addEventListener('click', saveProductFromModal);
  }

  bindEvents();
  loadState();
  renderAll();
})();