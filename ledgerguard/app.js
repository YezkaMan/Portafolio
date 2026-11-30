(() => {
  'use strict';

  const STORAGE_KEY = 'ledgerguard_v2_state';

  const SOURCE_FIELDS = {
    pos: [
      { key: 'id', label: 'ID de venta' },
      { key: 'date', label: 'Fecha' },
      { key: 'gross', label: 'Monto bruto' },
      { key: 'channel', label: 'Canal' },
      { key: 'ref', label: 'Referencia' },
      { key: 'state', label: 'Estado' },
    ],
    gateway: [
      { key: 'id', label: 'ID liquidación' },
      { key: 'date', label: 'Fecha liquidación' },
      { key: 'gross', label: 'Monto bruto' },
      { key: 'fee', label: 'Comisión' },
      { key: 'net', label: 'Monto neto' },
      { key: 'ref', label: 'Referencia venta' },
    ],
    bank: [
      { key: 'id', label: 'ID movimiento' },
      { key: 'date', label: 'Fecha abono' },
      { key: 'amount', label: 'Monto abono' },
      { key: 'desc', label: 'Descripción' },
      { key: 'ref', label: 'Referencia banco' },
    ],
  };

  const FIELD_ALIASES = {
    id: ['id', 'tx_id', 'liq_id', 'mov_id', 'id_venta', 'id_liquidacion', 'id_movimiento'],
    date: ['fecha', 'date', 'fecha_liquidacion', 'fecha_abono', 'created_at'],
    gross: ['monto_bruto', 'gross', 'bruto', 'total', 'valor', 'amount'],
    fee: ['comision', 'comision_cobrada', 'fee', 'tarifa'],
    net: ['monto_neto', 'neto', 'net', 'liquidacion_neta'],
    amount: ['monto_abono', 'abono', 'monto', 'amount', 'valor'],
    channel: ['canal', 'channel', 'origen', 'medio'],
    ref: ['referencia', 'ref', 'ref_venta', 'referencia_banco', 'order_id'],
    state: ['estado', 'status', 'state'],
    desc: ['descripcion', 'detalle', 'concepto', 'description'],
  };

  const STATUS_META = {
    clean: { label: 'Conciliado', pillClass: 'tag-status--clean', critical: false },
    group: { label: 'Depósito agrupado', pillClass: 'tag-status--group', critical: false },
    pending: { label: 'Pendiente / Sin respaldo', pillClass: 'tag-status--pending', critical: false },
    fee: { label: 'Comisión anómala', pillClass: 'tag-status--fee', critical: true },
    duplicate: { label: 'Posible duplicado', pillClass: 'tag-status--duplicate', critical: true },
    orphan: { label: 'Abono sin origen', pillClass: 'tag-status--orphan', critical: true },
  };

  const state = {
    sources: { pos: [], gateway: [], bank: [] },
    mappings: { pos: {}, gateway: {}, bank: {} },
    notes: {},
    findings: [],
    selectedId: null,
    activeSource: 'pos',
  };

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => [...document.querySelectorAll(sel)];

  function normalizeKey(str) {
    return String(str ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_|_$/g, '');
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

  function formatDate(dateObj) {
    if (!(dateObj instanceof Date) || Number.isNaN(dateObj.getTime())) return '—';
    return new Intl.DateTimeFormat('es-CO', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(dateObj);
  }

  function parseNumber(val) {
    if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
    const cleaned = String(val ?? '').trim().replace(/\s+/g, '').replace(/[^0-9,.-]/g, '');
    if (!cleaned) return 0;

    const lastComma = cleaned.lastIndexOf(',');
    const lastDot = cleaned.lastIndexOf('.');
    let normalizedNum = cleaned;

    if (lastComma > -1 && lastDot > -1) {
      normalizedNum = lastComma > lastDot
        ? cleaned.replace(/\./g, '').replace(',', '.')
        : cleaned.replace(/,/g, '');
    } else if (lastComma > -1) {
      const decimals = cleaned.length - lastComma - 1;
      normalizedNum = decimals <= 2 ? cleaned.replace(',', '.') : cleaned.replace(/,/g, '');
    } else if ((cleaned.match(/\./g) || []).length > 1) {
      normalizedNum = cleaned.replace(/\./g, '');
    }

    const parsed = Number(normalizedNum);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  function parseDate(val) {
    if (!val) return null;
    const str = String(val).trim();
    const dmy = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
    if (dmy) {
      const a = Number(dmy[1]);
      const b = Number(dmy[2]);
      const year = Number(dmy[3]);
      const month = b > 12 ? a : b;
      const day = b > 12 ? b : a;
      return new Date(Date.UTC(year, month - 1, day));
    }
    const iso = new Date(str);
    if (Number.isNaN(iso.getTime())) return null;
    return new Date(Date.UTC(iso.getUTCFullYear(), iso.getUTCMonth(), iso.getUTCDate()));
  }

  function daysApart(d1, d2) {
    if (!d1 || !d2) return 9999;
    return Math.abs(Math.round((d1.getTime() - d2.getTime()) / 86400000));
  }

  function parseDelimitedText(rawText) {
    const text = String(rawText ?? '').trim();
    if (!text) throw new Error('El contenido está vacío.');

    const sampleLines = text.split(/\r?\n/).slice(0, 5);
    const delimiters = [',', ';', '\t', '|'];
    const delimiter = delimiters.sort((a, b) => {
      const countA = sampleLines.reduce((acc, l) => acc + (l.split(a).length - 1), 0);
      const countB = sampleLines.reduce((acc, l) => acc + (l.split(b).length - 1), 0);
      return countB - countA;
    })[0];

    const rows = [];
    let currentRow = [];
    let currentCell = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"' && text[i + 1] === '"') {
          currentCell += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          currentCell += ch;
        }
      } else if (ch === '"' && currentCell === '') {
        inQuotes = true;
      } else if (ch === delimiter) {
        currentRow.push(currentCell.trim());
        currentCell = '';
      } else if (ch === '\n') {
        currentRow.push(currentCell.replace(/\r$/, '').trim());
        if (currentRow.some((v) => v !== '')) rows.push(currentRow);
        currentRow = [];
        currentCell = '';
      } else {
        currentCell += ch;
      }
    }

    currentRow.push(currentCell.replace(/\r$/, '').trim());
    if (currentRow.some((v) => v !== '')) rows.push(currentRow);

    if (rows.length < 2) {
      throw new Error('Se requiere una fila de encabezados y al menos una fila de datos.');
    }

    const headers = rows.shift().map((h) => h.replace(/^\uFEFF/, '').trim());
    const records = rows.map((r) => {
      const obj = {};
      headers.forEach((h, idx) => {
        obj[h] = r[idx] ?? '';
      });
      return obj;
    });

    return { headers, records };
  }

  function extractField(record, source, fieldKey) {
    const explicitCol = state.mappings[source]?.[fieldKey];
    if (explicitCol && record[explicitCol] !== undefined) {
      return record[explicitCol];
    }
    const aliases = FIELD_ALIASES[fieldKey] || [];
    const matchKey = Object.keys(record).find((col) => aliases.includes(normalizeKey(col)));
    return matchKey ? record[matchKey] : '';
  }

  function normalizeRecord(source, raw) {
    const get = (k) => extractField(raw, source, k);
    const gross = parseNumber(get('gross'));
    const fee = parseNumber(get('fee'));
    const rawNet = parseNumber(get('net'));
    const net = rawNet > 0 || get('net') !== '' ? rawNet : Math.max(0, gross - fee);

    return {
      source,
      id: String(get('id') || `${source.toUpperCase()}-${Math.random().toString(36).slice(2, 7)}`).trim(),
      date: parseDate(get('date')),
      dateRaw: String(get('date') || '').trim(),
      gross,
      fee,
      net,
      amount: parseNumber(get('amount')),
      channel: String(get('channel') || '').trim(),
      ref: String(get('ref') || '').trim(),
      state: String(get('state') || '').trim(),
      desc: String(get('desc') || '').trim(),
    };
  }

  function getRulesConfig() {
    return {
      feeRate: Math.max(0, Number($('#ruleFeeRate').value) || 0) / 100,
      feeTol: Math.max(0, Number($('#ruleFeeTol').value) || 0) / 100,
      windowDays: Math.max(0, Math.floor(Number($('#ruleWindow').value) || 0)),
      amountTol: Math.max(0, Number($('#ruleAmountTol').value) || 0),
      detectDupes: $('#ruleDetectDupes').checked,
    };
  }

  function findSubsetSum(items, target, tol, maxSize = 5) {
    let found = null;
    let steps = 0;

    function backtrack(startIdx, size, currentList, currentSum) {
      if (found || ++steps > 15000) return;
      if (currentList.length === size) {
        if (Math.abs(currentSum - target) <= tol) {
          found = [...currentList];
        }
        return;
      }
      for (let i = startIdx; i < items.length; i++) {
        const nextSum = currentSum + items[i].amount;
        if (nextSum > target + tol) continue;
        currentList.push(items[i]);
        backtrack(i + 1, size, currentList, nextSum);
        currentList.pop();
        if (found) return;
      }
    }

    for (let size = 2; size <= Math.min(maxSize, items.length); size++) {
      backtrack(0, size, [], 0);
      if (found) return found;
    }
    return null;
  }

  function runAudit() {
    const rules = getRulesConfig();
    const allPos = state.sources.pos.map((r) => normalizeRecord('pos', r));
    const allGateway = state.sources.gateway.map((r) => normalizeRecord('gateway', r));
    const allBank = state.sources.bank.map((r) => normalizeRecord('bank', r));

    const validPos = allPos.filter((p) => !p.state || !/cancel|anul|rechaz|void/i.test(p.state));
    const usedGatewayIds = new Set();
    const usedBankIds = new Set();
    const duplicatePosIds = new Set();
    const findings = [];

    const addFinding = (payload) => {
      findings.push({
        id: `AUD-${String(findings.length + 1).padStart(3, '0')}`,
        ...payload,
      });
    };

    if (rules.detectDupes) {
      const seen = new Map();
      for (const sale of validPos) {
        if (!sale.ref) continue;
        const key = `${normalizeKey(sale.ref)}::${sale.gross}`;
        if (seen.has(key)) {
          const original = seen.get(key);
          duplicatePosIds.add(sale.id);
          addFinding({
            type: 'duplicate',
            date: sale.date,
            ref: sale.ref,
            channel: sale.channel,
            sale,
            gateways: [],
            banks: [],
            amount: sale.gross,
            reason: `La venta ${sale.id} repite referencia (${sale.ref}) y monto (${formatMoney(sale.gross)}) de ${original.id}. Se excluye del cruce para evitar doble conteo.`,
          });
        } else {
          seen.set(key, sale);
        }
      }
    }

    const activePos = validPos.filter((p) => !duplicatePosIds.has(p.id));

    for (const sale of activePos) {
      let gwMatches = allGateway.filter(
        (g) => !usedGatewayIds.has(g.id) && sale.ref && normalizeKey(g.ref) === normalizeKey(sale.ref)
      );

      if (gwMatches.length === 0) {
        gwMatches = allGateway.filter(
          (g) =>
            !usedGatewayIds.has(g.id) &&
            Math.abs(g.gross - sale.gross) <= rules.amountTol &&
            daysApart(g.date, sale.date) <= rules.windowDays
        );
      }

      if (gwMatches.length === 0) {
        addFinding({
          type: 'pending',
          date: sale.date,
          ref: sale.ref,
          channel: sale.channel,
          sale,
          gateways: [],
          banks: [],
          amount: sale.gross,
          reason: `No se encontró liquidación en pasarela con referencia coincidente o monto (${formatMoney(sale.gross)} ± ${formatMoney(rules.amountTol)}) dentro de ±${rules.windowDays} días.`,
        });
        continue;
      }

      const gw = gwMatches[0];
      usedGatewayIds.add(gw.id);

      const expectedFee = gw.gross * rules.feeRate;
      const feeDiff = Math.abs(gw.fee - expectedFee);
      const allowedFeeDiff = gw.gross * rules.feeTol;
      const hasFeeAnomaly = feeDiff > allowedFeeDiff;

      const netToMatch = gw.net > 0 ? gw.net : Math.max(0, gw.gross - gw.fee);

      const directBankMatches = allBank.filter(
        (b) =>
          !usedBankIds.has(b.id) &&
          Math.abs(b.amount - netToMatch) <= rules.amountTol &&
          daysApart(b.date, gw.date) <= rules.windowDays
      );

      if (directBankMatches.length === 1) {
        const bank = directBankMatches[0];
        usedBankIds.add(bank.id);

        const type = hasFeeAnomaly ? 'fee' : 'clean';
        const reason = hasFeeAnomaly
          ? `Comisión cobrada de ${formatMoney(gw.fee)} frente a ${formatMoney(expectedFee)} esperada (${(rules.feeRate * 100).toFixed(2)}%). Diferencia de ${formatMoney(feeDiff)} supera tolerancia.`
          : `Conciliado: venta ${sale.id}, liquidación ${gw.id} y abono ${bank.id} coinciden dentro de ventana (±${rules.windowDays} días) y tolerancia.`;

        addFinding({
          type,
          date: sale.date || gw.date || bank.date,
          ref: sale.ref || gw.ref || bank.ref,
          channel: sale.channel,
          sale,
          gateways: [gw],
          banks: [bank],
          amount: sale.gross,
          reason,
        });
        continue;
      }

      const singleLargeBank = allBank.find(
        (b) => !usedBankIds.has(b.id) && daysApart(b.date, gw.date) <= rules.windowDays && b.amount > netToMatch + rules.amountTol
      );

      if (singleLargeBank) {
        const otherGateways = allGateway.filter(
          (other) =>
            other.id !== gw.id &&
            !usedGatewayIds.has(other.id) &&
            daysApart(other.date, singleLargeBank.date) <= rules.windowDays
        );
        const pool = [
          { id: gw.id, amount: netToMatch, record: gw },
          ...otherGateways.map((o) => ({
            id: o.id,
            amount: o.net > 0 ? o.net : Math.max(0, o.gross - o.fee),
            record: o,
          })),
        ];
        const combo = findSubsetSum(pool, singleLargeBank.amount, rules.amountTol, 5);
        if (combo && combo.some((item) => item.id === gw.id)) {
          usedBankIds.add(singleLargeBank.id);
          const matchedGws = [];
          for (const item of combo) {
            usedGatewayIds.add(item.id);
            matchedGws.push(item.record);
          }
          addFinding({
            type: 'group',
            date: singleLargeBank.date || sale.date,
            ref: singleLargeBank.ref || sale.ref,
            channel: sale.channel,
            sale,
            gateways: matchedGws,
            banks: [singleLargeBank],
            amount: matchedGws.reduce((acc, item) => acc + item.gross, 0),
            reason: `Depósito agrupado: el abono ${singleLargeBank.id} (${formatMoney(singleLargeBank.amount)}) coincide con la suma neta de ${matchedGws.length} liquidaciones (${matchedGws.map((x) => x.id).join(', ')}) dentro de tolerancia.`,
          });
          continue;
        }
      }

      addFinding({
        type: hasFeeAnomaly ? 'fee' : 'pending',
        date: sale.date || gw.date,
        ref: sale.ref || gw.ref,
        channel: sale.channel,
        sale,
        gateways: [gw],
        banks: [],
        amount: sale.gross,
        reason: hasFeeAnomaly
          ? `Liquidación ${gw.id} vinculada con comisión anómala (${formatMoney(gw.fee)} vs ${formatMoney(expectedFee)} esperada), y aún sin abono bancario confirmado en ±${rules.windowDays} días.`
          : `Liquidación ${gw.id} encontrada, pero sin abono bancario compatible dentro de ±${rules.windowDays} días.`,
      });
    }

    for (const gw of allGateway) {
      if (usedGatewayIds.has(gw.id)) continue;
      addFinding({
        type: 'pending',
        date: gw.date,
        ref: gw.ref,
        channel: '',
        sale: null,
        gateways: [gw],
        banks: [],
        amount: gw.gross,
        reason: `Liquidación ${gw.id} en pasarela sin venta POS asociada. Verificar registro faltante o referencia distinta.`,
      });
    }

    for (const bank of allBank) {
      if (usedBankIds.has(bank.id)) continue;
      addFinding({
        type: 'orphan',
        date: bank.date,
        ref: bank.ref,
        channel: '',
        sale: null,
        gateways: [],
        banks: [bank],
        amount: bank.amount,
        reason: `Abono bancario ${bank.id} por ${formatMoney(bank.amount)} sin venta ni liquidación asociada en la ventana configurada.`,
      });
    }

    state.findings = findings;
    if (!findings.some((f) => f.id === state.selectedId)) {
      state.selectedId = findings[0]?.id ?? null;
    }

    $('#runStatusText').textContent = `Auditoría ejecutada: ${findings.length} hallazgos generados.`;
    saveState();
    renderAll();
  }

  function renderKpis() {
    const validPos = state.sources.pos
      .map((r) => normalizeRecord('pos', r))
      .filter((p) => !p.state || !/cancel|anul|rechaz|void/i.test(p.state));

    if (!state.findings.length && !validPos.length) {
      $('#kpiSalesTotal').textContent = '—';
      $('#kpiSalesCount').textContent = 'Esperando datos';
      $('#kpiMatchedTotal').textContent = '—';
      $('#kpiRiskTotal').textContent = '—';
      $('#kpiAlertsCount').textContent = '—';
      $('#barMatched').style.width = '0%';
      $('#barPending').style.width = '0%';
      $('#barAlerts').style.width = '0%';
      $('#ratioSummaryText').textContent = '0% conciliado';
      return;
    }

    const salesTotal = validPos.reduce((acc, p) => acc + p.gross, 0);
    const matchedTotal = state.findings
      .filter((f) => f.type === 'clean' || f.type === 'group')
      .reduce((acc, f) => acc + (f.sale ? f.sale.gross : f.amount), 0);
    const pendingTotal = state.findings
      .filter((f) => f.type === 'pending')
      .reduce((acc, f) => acc + f.amount, 0);
    const alertsTotal = state.findings
      .filter((f) => STATUS_META[f.type]?.critical)
      .reduce((acc, f) => acc + f.amount, 0);
    const riskTotal = state.findings
      .filter((f) => f.type === 'pending' || f.type === 'fee' || f.type === 'orphan')
      .reduce((acc, f) => acc + f.amount, 0);
    const alertsCount = state.findings.filter((f) => STATUS_META[f.type]?.critical).length;

    $('#kpiSalesTotal').textContent = formatMoney(salesTotal);
    $('#kpiSalesCount').textContent = `${validPos.length} ventas válidas en POS`;
    $('#kpiMatchedTotal').textContent = formatMoney(matchedTotal);
    $('#kpiRiskTotal').textContent = formatMoney(riskTotal);
    $('#kpiAlertsCount').textContent = String(alertsCount);

    const denom = Math.max(1, matchedTotal + pendingTotal + alertsTotal);
    const pOk = Math.round((matchedTotal / denom) * 100);
    const pWarn = Math.round((pendingTotal / denom) * 100);
    const pBad = Math.max(0, 100 - pOk - pWarn);

    $('#barMatched').style.width = `${pOk}%`;
    $('#barPending').style.width = `${pWarn}%`;
    $('#barAlerts').style.width = `${pBad}%`;
    $('#ratioSummaryText').textContent = `${pOk}% conciliado`;
  }

  function renderCounts() {
    $('#countPos').textContent = `${state.sources.pos.length} filas`;
    $('#countGateway').textContent = `${state.sources.gateway.length} filas`;
    $('#countBank').textContent = `${state.sources.bank.length} filas`;
  }

  function renderFilters() {
    const statusSel = $('#filterStatus');
    const channelSel = $('#filterChannel');
    const prevStatus = statusSel.value;
    const prevChannel = channelSel.value;

    const presentTypes = [...new Set(state.findings.map((f) => f.type))];
    const presentChannels = [...new Set(state.findings.map((f) => f.channel).filter(Boolean))];

    statusSel.innerHTML =
      '<option value="">Todos los estados</option>' +
      presentTypes
        .map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(STATUS_META[t]?.label || t)}</option>`)
        .join('');

    channelSel.innerHTML =
      '<option value="">Todos los canales</option>' +
      presentChannels.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');

    if (presentTypes.includes(prevStatus)) statusSel.value = prevStatus;
    if (presentChannels.includes(prevChannel)) channelSel.value = prevChannel;
  }

  function getFilteredFindings() {
    const query = normalizeKey($('#filterSearch').value);
    const statusFilter = $('#filterStatus').value;
    const channelFilter = $('#filterChannel').value;

    return state.findings.filter((item) => {
      if (statusFilter && item.type !== statusFilter) return false;
      if (channelFilter && item.channel !== channelFilter) return false;
      if (!query) return true;

      const haystack = normalizeKey([
        item.id,
        item.ref,
        item.channel,
        item.reason,
        item.sale?.id,
        ...item.gateways.map((g) => g.id),
        ...item.banks.map((b) => b.id),
      ].join(' '));

      return haystack.includes(query);
    });
  }

  function renderTable() {
    const filtered = getFilteredFindings();
    $('#resultsCounter').textContent = `${filtered.length} de ${state.findings.length} registros`;
    $('#emptyState').hidden = filtered.length > 0;

    $('#findingsBody').innerHTML = filtered
      .map((item) => {
        const meta = STATUS_META[item.type] || { label: item.type, pillClass: 'tag-status--pending' };
        const gatewayNet = item.gateways.length
          ? formatMoney(item.gateways.reduce((s, g) => s + g.net, 0))
          : '—';
        const bankSum = item.banks.length
          ? formatMoney(item.banks.reduce((s, b) => s + b.amount, 0))
          : '—';
        const refLabel = item.ref || item.sale?.id || item.gateways[0]?.id || item.banks[0]?.id || '—';

        return `
          <tr data-finding-id="${escapeHtml(item.id)}" class="${item.id === state.selectedId ? 'is-selected' : ''}">
            <td><span class="tag-status ${meta.pillClass}">${escapeHtml(meta.label)}</span></td>
            <td><strong>${escapeHtml(refLabel)}</strong><br><span class="mono-tag">${escapeHtml(item.id)}</span></td>
            <td>${escapeHtml(formatDate(item.date))}</td>
            <td class="align-right">${item.sale ? formatMoney(item.sale.gross) : '—'}</td>
            <td class="align-right">${gatewayNet}</td>
            <td class="align-right">${bankSum}</td>
            <td>${escapeHtml(item.reason)}</td>
          </tr>
        `;
      })
      .join('');

    $$('#findingsBody tr').forEach((tr) => {
      tr.addEventListener('click', () => {
        state.selectedId = tr.dataset.findingId;
        renderTable();
        renderDetail();
      });
    });
  }

  function renderDetail() {
    const item = state.findings.find((f) => f.id === state.selectedId);
    if (!item) {
      $('#detailBadge').textContent = 'SIN SELECCIÓN';
      $('#detailBody').innerHTML =
        '<p class="hint-text">Haz clic sobre cualquier fila para revisar el cruce entre POS, pasarela y extracto bancario, leer el criterio aplicado y guardar notas de seguimiento.</p>';
      return;
    }

    const meta = STATUS_META[item.type] || { label: item.type, pillClass: 'tag-status--pending' };
    $('#detailBadge').textContent = item.id;

    const posHtml = item.sale
      ? `
        <p><strong>ID:</strong> ${escapeHtml(item.sale.id)}</p>
        <p><strong>Fecha:</strong> ${escapeHtml(item.sale.dateRaw || formatDate(item.sale.date))}</p>
        <p><strong>Bruto:</strong> ${formatMoney(item.sale.gross)}</p>
        <p><strong>Canal:</strong> ${escapeHtml(item.sale.channel || '—')}</p>
        <p><strong>Referencia:</strong> ${escapeHtml(item.sale.ref || '—')}</p>
      `
      : '<p class="hint-text">Sin registro en POS.</p>';

    const gwHtml = item.gateways.length
      ? item.gateways
          .map(
            (g) => `
          <p><strong>ID:</strong> ${escapeHtml(g.id)} · <strong>Neto:</strong> ${formatMoney(g.net)}</p>
          <p><strong>Bruto:</strong> ${formatMoney(g.gross)} · <strong>Comisión:</strong> ${formatMoney(g.fee)}</p>
          <p><strong>Fecha:</strong> ${escapeHtml(g.dateRaw || formatDate(g.date))}</p>
        `
          )
          .join('<hr />')
      : '<p class="hint-text">Sin liquidación vinculada.</p>';

    const bankHtml = item.banks.length
      ? item.banks
          .map(
            (b) => `
          <p><strong>ID:</strong> ${escapeHtml(b.id)} · <strong>Abono:</strong> ${formatMoney(b.amount)}</p>
          <p><strong>Fecha:</strong> ${escapeHtml(b.dateRaw || formatDate(b.date))}</p>
          <p><strong>Desc:</strong> ${escapeHtml(b.desc || b.ref || '—')}</p>
        `
          )
          .join('<hr />')
      : '<p class="hint-text">Sin abono bancario vinculado.</p>';

    const savedNote = state.notes[item.id] || '';

    $('#detailBody').innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
        <div>
          <span class="tag-status ${meta.pillClass}">${escapeHtml(meta.label)}</span>
          <strong style="margin-left:8px;">Referencia: ${escapeHtml(item.ref || 'Sin referencia')}</strong>
        </div>
        <span class="mono-tag">Impacto: ${formatMoney(item.amount)}</span>
      </div>

      <div class="diag-banner">
        <strong>Regla / Diagnóstico:</strong> ${escapeHtml(item.reason)}
      </div>

      <div class="trace-cols">
        <div class="trace-col"><h3>Ventas / POS</h3>${posHtml}</div>
        <div class="trace-col"><h3>Pasarela / Datáfono</h3>${gwHtml}</div>
        <div class="trace-col"><h3>Extracto Bancario</h3>${bankHtml}</div>
      </div>

      <div class="input-group" style="margin-bottom:10px;">
        <label for="findingNoteInput">Nota de auditoría (se guarda localmente)</label>
        <textarea id="findingNoteInput" rows="2" placeholder="Anota hallazgos, soporte o seguimiento...">${escapeHtml(savedNote)}</textarea>
      </div>
      <button type="button" class="btn btn--xs btn--primary" id="btnSaveNote">Guardar nota</button>
    `;

    $('#btnSaveNote').addEventListener('click', () => {
      state.notes[item.id] = $('#findingNoteInput').value.trim();
      saveState();
      showToast('Nota guardada.');
    });
  }

  function renderAll() {
    renderCounts();
    renderKpis();
    renderFilters();
    renderTable();
    renderDetail();
  }

  function openImportModal(sourceKey) {
    state.activeSource = sourceKey;
    const labels = {
      pos: 'Importar Ventas / POS',
      gateway: 'Importar Pasarela / Datáfono',
      bank: 'Importar Extracto Bancario',
    };
    $('#modalTitle').textContent = labels[sourceKey] || 'Importar fuente';
    $('#fileInput').value = '';
    $('#pasteInput').value = '';
    $('#modalMessage').textContent = '';
    $('#mapContainer').innerHTML = '<p class="hint-text">Sube un archivo o pega contenido para detectar columnas.</p>';
    $('#importModal').hidden = false;
  }

  function closeImportModal() {
    $('#importModal').hidden = true;
  }

  function buildColumnMapper(headers, sourceKey) {
    const fields = SOURCE_FIELDS[sourceKey] || [];
    const currentMap = state.mappings[sourceKey] || {};

    $('#mapContainer').innerHTML = fields
      .map((f) => {
        const guessed =
          currentMap[f.key] && headers.includes(currentMap[f.key])
            ? currentMap[f.key]
            : headers.find((h) => (FIELD_ALIASES[f.key] || []).includes(normalizeKey(h))) || '';

        const options = [
          '<option value="">— Automático / No asignar —</option>',
          ...headers.map(
            (h) => `<option value="${escapeHtml(h)}" ${h === guessed ? 'selected' : ''}>${escapeHtml(h)}</option>`
          ),
        ].join('');

        return `
          <div class="input-group" style="margin-bottom:0;">
            <label>${escapeHtml(f.label)}</label>
            <select data-map-field="${escapeHtml(f.key)}">${options}</select>
          </div>
        `;
      })
      .join('');
  }

  function handleTextPreview() {
    try {
      const { headers, records } = parseDelimitedText($('#pasteInput').value);
      buildColumnMapper(headers, state.activeSource);
      $('#modalMessage').textContent = `${records.length} filas detectadas y ${headers.length} columnas.`;
    } catch (err) {
      $('#mapContainer').innerHTML = '';
      $('#modalMessage').textContent = err.message;
    }
  }

  function confirmImport() {
    try {
      const { records } = parseDelimitedText($('#pasteInput').value);
      const nextMap = {};
      $$('#mapContainer select[data-map-field]').forEach((sel) => {
        if (sel.value) nextMap[sel.dataset.mapField] = sel.value;
      });

      state.mappings[state.activeSource] = nextMap;
      state.sources[state.activeSource] = records;
      state.findings = [];
      state.selectedId = null;

      saveState();
      renderAll();
      closeImportModal();
      showToast(`Fuente actualizada (${records.length} filas). Ejecuta la auditoría.`);
    } catch (err) {
      $('#modalMessage').textContent = err.message;
    }
  }

  function loadDemoScenario() {
    state.sources = {
      pos: [
        { id: 'V-101', fecha: '2026-11-20', monto_bruto: '120000', canal: 'Web', referencia: 'REF-101', estado: 'aprobada' },
        { id: 'V-102', fecha: '2026-11-20', monto_bruto: '90000', canal: 'Tienda', referencia: 'REF-102', estado: 'aprobada' },
        { id: 'V-103', fecha: '2026-11-21', monto_bruto: '150000', canal: 'Web', referencia: 'REF-103', estado: 'aprobada' },
        { id: 'V-104', fecha: '2026-11-21', monto_bruto: '80000', canal: 'Web', referencia: 'REF-104', estado: 'aprobada' },
        { id: 'V-105', fecha: '2026-11-22', monto_bruto: '80000', canal: 'Web', referencia: 'REF-104', estado: 'aprobada' },
        { id: 'V-106', fecha: '2026-11-22', monto_bruto: '200000', canal: 'Tienda', referencia: 'REF-106', estado: 'aprobada' },
        { id: 'V-107', fecha: '2026-11-22', monto_bruto: '100000', canal: 'Tienda', referencia: 'REF-107', estado: 'aprobada' },
        { id: 'V-108', fecha: '2026-11-23', monto_bruto: '75000', canal: 'Marketplace', referencia: 'REF-108', estado: 'aprobada' },
      ],
      gateway: [
        { id: 'L-201', fecha_liquidacion: '2026-11-21', monto_bruto: '120000', comision: '3480', neto: '116520', ref: 'REF-101' },
        { id: 'L-202', fecha_liquidacion: '2026-11-21', monto_bruto: '90000', comision: '4500', neto: '85500', ref: 'REF-102' },
        { id: 'L-203', fecha_liquidacion: '2026-11-22', monto_bruto: '150000', comision: '4350', neto: '145650', ref: 'REF-103' },
        { id: 'L-204', fecha_liquidacion: '2026-11-22', monto_bruto: '80000', comision: '2320', neto: '77680', ref: 'REF-104' },
        { id: 'L-206', fecha_liquidacion: '2026-11-23', monto_bruto: '200000', comision: '5800', neto: '194200', ref: 'REF-106' },
        { id: 'L-207', fecha_liquidacion: '2026-11-23', monto_bruto: '100000', comision: '2900', neto: '97100', ref: 'REF-107' },
      ],
      bank: [
        { id: 'B-301', fecha_abono: '2026-11-22', monto_abono: '116520', descripcion: 'Liquidación REF-101', referencia: 'REF-101' },
        { id: 'B-302', fecha_abono: '2026-11-22', monto_abono: '85500', descripcion: 'Liquidación REF-102', referencia: 'REF-102' },
        { id: 'B-303', fecha_abono: '2026-11-23', monto_abono: '145650', descripcion: 'Liquidación REF-103', referencia: 'REF-103' },
        { id: 'B-304', fecha_abono: '2026-11-23', monto_abono: '77680', descripcion: 'Liquidación REF-104', referencia: 'REF-104' },
        { id: 'B-305', fecha_abono: '2026-11-24', monto_abono: '291300', descripcion: 'Lote L-206 + L-207', referencia: 'BATCH-01' },
        { id: 'B-306', fecha_abono: '2026-11-24', monto_abono: '45000', descripcion: 'Abono sin referencia clara', referencia: 'SIN-REF' },
      ],
    };

    state.mappings = { pos: {}, gateway: {}, bank: {} };
    state.notes = {};
    showToast('Escenario de prueba cargado.');
    runAudit();
  }

  function exportFindingsCsv() {
    if (!state.findings.length) {
      showToast('No hay hallazgos para exportar.');
      return;
    }

    const headers = ['id', 'estado', 'referencia', 'canal', 'fecha', 'monto', 'diagnostico', 'nota'];
    const csvEscape = (v) => {
      const s = String(v ?? '');
      return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };

    const lines = [
      headers.join(','),
      ...state.findings.map((f) =>
        [
          f.id,
          STATUS_META[f.type]?.label || f.type,
          f.ref,
          f.channel,
          formatDate(f.date),
          f.amount,
          f.reason,
          state.notes[f.id] || '',
        ]
          .map(csvEscape)
          .join(',')
      ),
    ];

    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'ledgerguard-hallazgos.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function saveState() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          sources: state.sources,
          mappings: state.mappings,
          notes: state.notes,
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
      if (raw.sources) state.sources = raw.sources;
      if (raw.mappings) state.mappings = raw.mappings;
      if (raw.notes) state.notes = raw.notes;
    } catch {
      // Ignorar datos corruptos en almacenamiento local
    }
  }

  function clearAll() {
    state.sources = { pos: [], gateway: [], bank: [] };
    state.mappings = { pos: {}, gateway: {}, bank: {} };
    state.notes = {};
    state.findings = [];
    state.selectedId = null;
    localStorage.removeItem(STORAGE_KEY);
    $('#runStatusText').textContent = 'Listo para auditar. Carga el escenario o importa archivos.';
    renderAll();
    showToast('Datos limpiados.');
  }

  function showToast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('snackbar--show');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => el.classList.remove('snackbar--show'), 2500);
  }

  function bindEvents() {
    $('#btnLoadDemo').addEventListener('click', loadDemoScenario);
    $('#btnRunAudit').addEventListener('click', runAudit);
    $('#btnExportCsv').addEventListener('click', exportFindingsCsv);
    $('#btnClearAll').addEventListener('click', clearAll);

    $$('[data-open-source]').forEach((btn) => {
      btn.addEventListener('click', () => openImportModal(btn.dataset.openSource));
    });

    $$('[data-clear-source]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const src = btn.dataset.clearSource;
        state.sources[src] = [];
        state.findings = [];
        saveState();
        renderAll();
        showToast(`Fuente ${src.toUpperCase()} vaciada.`);
      });
    });

    $('#filterSearch').addEventListener('input', renderTable);
    $('#filterStatus').addEventListener('change', renderTable);
    $('#filterChannel').addEventListener('change', renderTable);

    $('#btnCloseModal').addEventListener('click', closeImportModal);
    $('#btnCancelModal').addEventListener('click', closeImportModal);
    $('#btnConfirmImport').addEventListener('click', confirmImport);
    $('#pasteInput').addEventListener('input', handleTextPreview);

    $('#fileInput').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const text = await file.text();
      $('#pasteInput').value = text;
      handleTextPreview();
    });
  }

  bindEvents();
  loadState();
  renderAll();
  if (state.sources.pos.length || state.sources.gateway.length || state.sources.bank.length) {
    runAudit();
  }
})();