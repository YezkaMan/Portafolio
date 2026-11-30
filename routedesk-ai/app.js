(() => {
  'use strict';

  const STORAGE_KEY = 'routedesk_v2_state';

  const DEFAULT_RULES = [
    {
      id: 'missingRef',
      name: 'Exigir referencia de pedido',
      desc: 'Si es reclamo o envío demorado sin número de orden, pasa a aclaración.',
      enabled: true,
    },
    {
      id: 'urgent',
      name: 'Escalar urgencia explícita a P1',
      desc: 'Detecta palabras críticas (urgente, hoy, no llegó, bloqueo, legal).',
      enabled: true,
    },
    {
      id: 'vip',
      name: 'Prioridad por alto valor',
      desc: 'Montos iguales o superiores al umbral se escalan a P1.',
      enabled: true,
    },
    {
      id: 'contradiction',
      name: 'Detectar señales contradictorias',
      desc: 'Intenciones incompatibles en un mismo mensaje van a revisión.',
      enabled: true,
    },
    {
      id: 'lowConfidence',
      name: 'Umbral mínimo de confianza',
      desc: 'Clasificaciones ambiguas o con baja confianza no se automatizan.',
      enabled: true,
    },
  ];

  const QUEUE_OPTIONS = [
    'Atención general',
    'Incidentes prioritarios',
    'Atención prioritaria · Alto valor',
    'Logística y envíos',
    'Experiencia de cliente',
    'Devoluciones',
    'Facturación',
    'Requiere aclaración',
    'Revisión humana',
  ];

  const state = {
    tickets: [],
    rules: structuredClone(DEFAULT_RULES),
    config: { vipAmount: 500000, minConfidence: 55 },
    selectedId: null,
    modalMode: 'single',
    apiExtractions: {},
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
    if (num === null || num === undefined || !Number.isFinite(Number(num))) return 'No detectado';
    return new Intl.NumberFormat('es-CO', {
      style: 'currency',
      currency: 'COP',
      maximumFractionDigits: 0,
    }).format(Number(num));
  }

  function generateTicketId() {
    const stamp = Date.now().toString(36).slice(-4).toUpperCase();
    const rand = Math.random().toString(36).slice(2, 5).toUpperCase();
    return `TK-${stamp}${rand}`;
  }

  function parseMonetaryAmount(text) {
    const match = text.match(/(?:\$|cop\s*)\s?([\d.,]+)|([\d.,]+)\s?(?:cop|pesos)/i);
    if (!match) return null;
    const raw = (match[1] || match[2] || '').trim();
    if (!raw) return null;

    const lastComma = raw.lastIndexOf(',');
    const lastDot = raw.lastIndexOf('.');
    let cleaned = raw;

    if (lastComma > -1 && lastDot > -1) {
      cleaned = lastComma > lastDot ? raw.replace(/\./g, '').replace(',', '.') : raw.replace(/,/g, '');
    } else if (lastComma > -1) {
      const dec = raw.length - lastComma - 1;
      cleaned = dec <= 2 ? raw.replace(',', '.') : raw.replace(/,/g, '');
    } else if ((raw.match(/\./g) || []).length > 1) {
      cleaned = raw.replace(/\./g, '');
    } else if (lastDot > -1 && raw.length - lastDot - 1 === 3) {
      cleaned = raw.replace(/\./g, '');
    }

    const num = Number(cleaned);
    return Number.isFinite(num) && num > 0 ? num : null;
  }

  function extractSignalsLocally(ticket) {
    const fullText = `${ticket.subject || ''} ${ticket.message || ''}`;
    const norm = normalizeText(fullText);
    const detectedIntents = [];

    if (/\b(reclam\w*|quej\w*|danad\w*|defectuos\w*|cobro indebido|mal estado)\b/.test(norm)) {
      detectedIntents.push('reclamo');
    }
    if (/\b(no lleg\w*|no ha llegad\w*|demor\w*|retras\w*|envio|entreg\w*|despach\w*)\b/.test(norm)) {
      detectedIntents.push('envio_demorado');
    }
    if (/\b(devol\w*|reembols\w*|retorn\w*|cambio de talla|cambi\w*)\b/.test(norm)) {
      detectedIntents.push('devolucion');
    }
    if (/\b(factur\w*|nit|rut|impuest\w*)\b/.test(norm)) {
      detectedIntents.push('facturacion');
    }
    if (/\b(consult\w*|horari\w*|quisiera saber|informacion|como puedo)\b/.test(norm)) {
      detectedIntents.push('consulta');
    }

    const contradiction =
      detectedIntents.includes('reclamo') && detectedIntents.includes('devolucion');
    const intention = detectedIntents[0] || 'ambiguo';

    const orderMatch =
      fullText.match(/\b(?:ORD|PED|REF)(?:[-\s]+[A-Z0-9]{3,12}|\d{3,12})\b|#[A-Z0-9]{3,12}\b/i) ||
      fullText.match(/\b\d{5,12}\b/);
    const orderRef = orderMatch ? orderMatch[0].toUpperCase().replace(/\s+/g, '') : null;

    const amount = parseMonetaryAmount(fullText);
    const urgent = /\b(urgente|hoy|no llego|no ha llegado|bloquead|legal|demanda|cierre)\b/.test(norm);

    let confidence = intention === 'ambiguo' ? 40 : contradiction ? 48 : 76 + detectedIntents.length * 5;
    if (orderRef) confidence += 6;
    if (/\b(pedido|orden|compra)\b/.test(norm) && !orderRef) confidence = Math.min(confidence, 64);
    confidence = Math.min(97, confidence);

    return {
      intention,
      orderRef,
      amount,
      urgent,
      confidence,
      contradiction,
    };
  }

  function evaluateBusinessRules(ticket, signals) {
    const isRuleEnabled = (id) => state.rules.find((r) => r.id === id)?.enabled !== false;
    const reasons = [];
    let priority = 'P3';
    let queue = 'Atención general';
    let status = 'Enrutado';
    let needsClarification = false;

    const missingOrderOnDeliveryOrClaim =
      !signals.orderRef && ['reclamo', 'envio_demorado'].includes(signals.intention);

    if (isRuleEnabled('urgent') && signals.urgent) {
      priority = 'P1';
      queue = 'Incidentes prioritarios';
      reasons.push('Urgencia crítica detectada en el texto (ej. hoy, no llegó, bloqueo o cierre).');
    }

    if (isRuleEnabled('vip') && signals.amount !== null && signals.amount >= state.config.vipAmount) {
      priority = 'P1';
      queue = 'Atención prioritaria · Alto valor';
      reasons.push(
        `Monto identificado (${formatMoney(signals.amount)}) iguala o supera el umbral VIP (${formatMoney(state.config.vipAmount)}).`
      );
    }

    if (isRuleEnabled('missingRef') && missingOrderOnDeliveryOrClaim) {
      needsClarification = true;
      priority = 'Aclaración';
      queue = 'Requiere aclaración';
      status = 'Requiere aclaración';
      reasons.push(
        'Falta referencia de pedido en una solicitud de reclamo o envío; se solicita el dato antes de escalar.'
      );
    }

    if (isRuleEnabled('contradiction') && signals.contradiction) {
      needsClarification = true;
      priority = 'Aclaración';
      queue = 'Revisión humana';
      status = 'Requiere aclaración';
      reasons.push('Señales contradictorias detectadas (reclamo y devolución simultáneos).');
    }

    if (
      isRuleEnabled('lowConfidence') &&
      (signals.confidence < state.config.minConfidence || signals.intention === 'ambiguo')
    ) {
      needsClarification = true;
      priority = 'Aclaración';
      queue = 'Revisión humana';
      status = 'Requiere aclaración';
      reasons.push(
        `Confianza (${signals.confidence}%) inferior al mínimo (${state.config.minConfidence}%) o intención ambigua.`
      );
    }

    if (!needsClarification && priority !== 'P1') {
      const queueByIntent = {
        envio_demorado: 'Logística y envíos',
        reclamo: 'Experiencia de cliente',
        devolucion: 'Devoluciones',
        facturacion: 'Facturación',
        consulta: 'Atención general',
      };
      queue = queueByIntent[signals.intention] || 'Revisión humana';
      if (signals.intention === 'envio_demorado' || signals.intention === 'reclamo') {
        priority = 'P2';
      }
    }

    if (reasons.length === 0) {
      reasons.push(
        `Clasificado como "${signals.intention}" (${signals.confidence}% confianza) y asignado a ${queue}.`
      );
    }

    return { priority, queue, status, reasons };
  }

  function processTicket(rawTicket) {
    const signals = state.apiExtractions[rawTicket.id] || extractSignalsLocally(rawTicket);
    const decision = evaluateBusinessRules(rawTicket, signals);

    return {
      ...rawTicket,
      signals,
      priority: rawTicket.manualPriority || decision.priority,
      queue: rawTicket.manualQueue || decision.queue,
      status: rawTicket.manualStatus || decision.status,
      reasons: decision.reasons,
    };
  }

  function createTicket(input) {
    const base = {
      id: input.id || generateTicketId(),
      channel: input.channel || 'Web',
      sender: input.sender || 'Remitente no identificado',
      subject: input.subject || '(Sin asunto)',
      message: input.message || '',
      createdAt: input.createdAt || new Date().toISOString(),
      manualPriority: '',
      manualQueue: '',
      manualStatus: '',
      replyDraft: '',
    };
    const processed = processTicket(base);
    state.tickets.unshift(processed);
    return processed;
  }

  function reprocessAllTickets() {
    state.tickets = state.tickets.map((t) => processTicket(t));
    saveState();
    renderAll();
  }

  function buildReplyDraft(ticket) {
    const firstName = (ticket.sender || '').split(/[ @]/)[0] || 'Hola';
    const ref = ticket.signals?.orderRef;

    if (ticket.priority === 'Aclaración' || ticket.status === 'Requiere aclaración') {
      return `Hola ${firstName}, gracias por escribirnos. Para revisar tu solicitud con precisión, ¿podrías compartirnos el número de pedido o referencia de compra y confirmar el detalle de lo ocurrido?\n\nEn cuanto lo recibamos, lo gestionaremos de inmediato.\n\nSaludos,\nEquipo de Soporte`;
    }

    if (ticket.signals?.intention === 'envio_demorado' || ticket.signals?.intention === 'reclamo') {
      return `Hola ${firstName}, lamentamos el inconveniente${ref ? ` con el pedido ${ref}` : ''}. Ya escalamos tu caso al equipo de ${ticket.queue.toLowerCase()} con prioridad ${ticket.priority} para darte una actualización concreta hoy mismo.\n\nGracias por tu paciencia,\nEquipo de Soporte`;
    }

    if (ticket.signals?.intention === 'facturacion') {
      return `Hola ${firstName}, recibimos tu solicitud de facturación${ref ? ` asociada a ${ref}` : ''}. El área de Facturación ya está verificando los datos para enviarte el soporte correspondiente.\n\nSaludos,\nEquipo de Soporte`;
    }

    return `Hola ${firstName}, recibimos tu mensaje y lo asignamos al equipo de ${ticket.queue}. Te responderemos con la información solicitada a la brevedad.\n\nSaludos,\nEquipo de Soporte`;
  }

  function priorityBadgeClass(prio) {
    if (prio === 'P1') return 'prio--p1';
    if (prio === 'P2') return 'prio--p2';
    if (prio === 'P3') return 'prio--p3';
    return 'prio--clarify';
  }

  function statusBadgeClass(status) {
    if (status === 'Resuelto') return 'state--resolved';
    if (status === 'Requiere aclaración') return 'state--clarify';
    return 'state--routed';
  }

  function renderSummary() {
    const total = state.tickets.length;
    const p1Count = state.tickets.filter((t) => t.priority === 'P1').length;
    const clarifyCount = state.tickets.filter(
      (t) => t.priority === 'Aclaración' || t.status === 'Requiere aclaración'
    ).length;
    const doneCount = state.tickets.filter(
      (t) => t.status === 'Enrutado' || t.status === 'Resuelto'
    ).length;

    $('#kpiTotal').textContent = String(total);
    $('#kpiP1').textContent = String(p1Count);
    $('#kpiClarify').textContent = String(clarifyCount);
    $('#kpiDone').textContent = String(doneCount);

    if (!total) {
      $('#barRouted').style.width = '0%';
      $('#barClarify').style.width = '0%';
      $('#barCritical').style.width = '0%';
      $('#ratioText').textContent = '0% enrutadas limpias';
      return;
    }

    const pClarify = Math.round((clarifyCount / total) * 100);
    const pCrit = Math.round((p1Count / total) * 100);
    const pOk = Math.max(0, 100 - pClarify - pCrit);

    $('#barRouted').style.width = `${pOk}%`;
    $('#barClarify').style.width = `${pClarify}%`;
    $('#barCritical').style.width = `${pCrit}%`;
    $('#ratioText').textContent = `${pOk}% enrutadas estándar`;
  }

  function renderRules() {
    $('#rulesContainer').innerHTML = state.rules
      .map(
        (r) => `
        <label class="rule-card">
          <div>
            <strong>${escapeHtml(r.name)}</strong>
            <small>${escapeHtml(r.desc)}</small>
          </div>
          <input type="checkbox" data-rule-toggle="${escapeHtml(r.id)}" ${r.enabled ? 'checked' : ''} />
        </label>
      `
      )
      .join('');

    $('#cfgVipAmount').value = state.config.vipAmount;
    $('#cfgMinConfidence').value = state.config.minConfidence;
  }

  function renderFilters() {
    const queueSel = $('#filterQueue');
    const statusSel = $('#filterStatus');
    const prevQ = queueSel.value;
    const prevS = statusSel.value;

    const queues = [...new Set(state.tickets.map((t) => t.queue))];
    const statuses = [...new Set(state.tickets.map((t) => t.status))];

    queueSel.innerHTML =
      '<option value="">Cola: todas</option>' +
      queues.map((q) => `<option value="${escapeHtml(q)}">${escapeHtml(q)}</option>`).join('');
    statusSel.innerHTML =
      '<option value="">Estado: todos</option>' +
      statuses.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');

    if (queues.includes(prevQ)) queueSel.value = prevQ;
    if (statuses.includes(prevS)) statusSel.value = prevS;
  }

  function getFilteredTickets() {
    const query = normalizeText($('#filterSearch').value.trim());
    const prio = $('#filterPriority').value;
    const queue = $('#filterQueue').value;
    const status = $('#filterStatus').value;

    return state.tickets.filter((t) => {
      if (prio && t.priority !== prio) return false;
      if (queue && t.queue !== queue) return false;
      if (status && t.status !== status) return false;
      if (!query) return true;

      const haystack = normalizeText(
        [t.id, t.sender, t.subject, t.message, t.queue, t.signals?.orderRef].join(' ')
      );
      return haystack.includes(query);
    });
  }

  function renderTable() {
    const filtered = getFilteredTickets();
    $('#queueCounter').textContent = `${filtered.length} de ${state.tickets.length} tickets`;
    $('#emptyState').hidden = filtered.length > 0;

    $('#ticketsBody').innerHTML = filtered
      .map(
        (t) => `
        <tr data-ticket-id="${escapeHtml(t.id)}" class="${t.id === state.selectedId ? 'is-selected' : ''}">
          <td><span class="pill-prio ${priorityBadgeClass(t.priority)}">${escapeHtml(t.priority)}</span></td>
          <td>
            <strong>${escapeHtml(t.sender)}</strong>
            <span class="mono-tag"> · ${escapeHtml(t.channel)}</span>
            <div>${escapeHtml(t.subject)}</div>
          </td>
          <td><span class="mono-tag">${escapeHtml(t.signals?.intention || '—')}</span></td>
          <td>${escapeHtml(t.queue)}</td>
          <td><span class="pill-state ${statusBadgeClass(t.status)}">${escapeHtml(t.status)}</span></td>
          <td class="align-right">${t.signals?.confidence ?? 0}%</td>
        </tr>
      `
      )
      .join('');

    $$('#ticketsBody tr').forEach((row) => {
      row.addEventListener('click', () => {
        state.selectedId = row.dataset.ticketId;
        renderTable();
        renderDetail();
      });
    });
  }

  function renderDetail() {
    const ticket = state.tickets.find((t) => t.id === state.selectedId);
    if (!ticket) {
      $('#detailBadge').textContent = 'SIN SELECCIÓN';
      $('#detailBody').innerHTML =
        '<p class="hint-text">Selecciona una solicitud en la tabla para inspeccionar su trazabilidad y preparar una respuesta.</p>';
      return;
    }

    const sig = ticket.signals || {};
    $('#detailBadge').textContent = ticket.id;

    $('#detailBody').innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
        <div>
          <span class="pill-prio ${priorityBadgeClass(ticket.priority)}">${escapeHtml(ticket.priority)}</span>
          <strong style="margin-left:8px;">${escapeHtml(ticket.subject)}</strong>
        </div>
        <span class="mono-tag">${escapeHtml(ticket.sender)} · ${escapeHtml(ticket.channel)}</span>
      </div>

      <div class="msg-box">${escapeHtml(ticket.message)}</div>

      <div class="signals-grid">
        <div class="signal-item"><small>Intención</small><strong>${escapeHtml(sig.intention || '—')}</strong></div>
        <div class="signal-item"><small>Referencia</small><strong>${escapeHtml(sig.orderRef || 'No detectada')}</strong></div>
        <div class="signal-item"><small>Monto</small><strong>${formatMoney(sig.amount)}</strong></div>
        <div class="signal-item"><small>Confianza</small><strong>${sig.confidence ?? 0}%</strong></div>
      </div>

      <div class="trace-box">
        <strong>Criterio aplicado:</strong>
        ${ticket.reasons.map((r, i) => `<p>${i + 1}. ${escapeHtml(r)}</p>`).join('')}
      </div>

      <div class="two-col" style="margin-top:12px;">
        <div class="input-group">
          <label for="editQueue">Reasignar cola</label>
          <select id="editQueue" class="control">
            ${QUEUE_OPTIONS.map(
              (q) => `<option value="${escapeHtml(q)}" ${ticket.queue === q ? 'selected' : ''}>${escapeHtml(q)}</option>`
            ).join('')}
          </select>
        </div>
        <div class="input-group">
          <label for="editStatus">Estado operativo</label>
          <select id="editStatus" class="control">
            ${['Enrutado', 'Requiere aclaración', 'En progreso', 'Resuelto']
              .map((s) => `<option value="${s}" ${ticket.status === s ? 'selected' : ''}>${s}</option>`)
              .join('')}
          </select>
        </div>
      </div>

      <div class="input-group">
        <label for="replyDraftBox">Borrador de respuesta</label>
        <textarea id="replyDraftBox" rows="4">${escapeHtml(ticket.replyDraft || '')}</textarea>
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" class="btn btn--secondary btn--xs" id="btnGenDraft">Generar borrador</button>
        <button type="button" class="btn btn--ghost btn--xs" id="btnCopyDraft">Copiar texto</button>
        <button type="button" class="btn btn--primary btn--xs" id="btnSaveTicket">Guardar cambios</button>
      </div>
    `;

    $('#btnGenDraft').addEventListener('click', () => {
      $('#replyDraftBox').value = buildReplyDraft(ticket);
    });

    $('#btnCopyDraft').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText($('#replyDraftBox').value);
        showToast('Respuesta copiada al portapapeles.');
      } catch {
        showToast('Selecciona y copia el texto manualmente.');
      }
    });

    $('#btnSaveTicket').addEventListener('click', () => {
      const idx = state.tickets.findIndex((t) => t.id === ticket.id);
      if (idx === -1) return;
      state.tickets[idx] = {
        ...ticket,
        queue: $('#editQueue').value,
        manualQueue: $('#editQueue').value,
        status: $('#editStatus').value,
        manualStatus: $('#editStatus').value,
        replyDraft: $('#replyDraftBox').value,
      };
      saveState();
      renderAll();
      showToast('Cambios guardados.');
    });
  }

  function renderAll() {
    renderSummary();
    renderRules();
    renderFilters();
    renderTable();
    renderDetail();
  }

  function loadRealisticScenario() {
    state.tickets = [];
    state.apiExtractions = {};

    const sampleCases = [
      {
        channel: 'Email',
        sender: 'Ana Pérez',
        subject: 'Pedido ORD-8142 no llegó — lo necesito hoy',
        message: 'Hola, mi pedido ORD-8142 no llegó y lo necesito para un evento hoy. Urge respuesta.',
      },
      {
        channel: 'WhatsApp',
        sender: 'Mateo R.',
        subject: 'Ayuda con entrega',
        message: 'Mi pedido no ha llegado y no encuentro el número de orden, ¿me pueden revisar?',
      },
      {
        channel: 'Marketplace',
        sender: 'Compras Norte SAS',
        subject: 'Facturación urgente COP 2.450.000',
        message: 'Necesito factura por COP 2.450.000 de la orden ORD-99201, es urgente para cierre de mes.',
      },
      {
        channel: 'Web',
        sender: 'Lucía Gómez',
        subject: 'Producto dañado / devolución',
        message: 'Quiero presentar un reclamo porque llegó dañado y también solicitar devolución del dinero.',
      },
      {
        channel: 'Email',
        sender: 'Carlos Mendoza',
        subject: 'Consulta de horario',
        message: 'Hola, quisiera saber cuál es el horario de atención del punto físico el sábado.',
      },
      {
        channel: 'Web',
        sender: 'Usuario sin datos',
        subject: '(Sin asunto)',
        message: 'Esto no sirve, lo de ayer quedó mal.',
      },
    ];

    sampleCases.forEach((item) => createTicket(item));
    state.selectedId = state.tickets[0]?.id ?? null;
    saveState();
    renderAll();
    showToast('Escenario operativo cargado.');
  }

  function openModal(mode) {
    state.modalMode = mode;
    $('#singleModeForm').hidden = mode !== 'single';
    $('#batchModeForm').hidden = mode !== 'batch';
    $('#modalTitle').textContent = mode === 'single' ? 'Nueva solicitud' : 'Importar lote de solicitudes';
    $('#modalSubtitle').textContent =
      mode === 'single'
        ? 'Ingresa los datos del mensaje para extraer señales y asignar ruta.'
        : 'Pega bloques, CSV o JSON para procesar múltiples solicitudes.';
    $('#modalFeedback').textContent = '';
    $('#ticketModal').hidden = false;
  }

  function closeModal() {
    $('#ticketModal').hidden = true;
  }

  function parseBatchText(raw, format) {
    const text = raw.trim();
    if (!text) throw new Error('Ingresa o carga contenido antes de procesar.');

    if (format === 'json') {
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed) ? parsed : parsed.tickets || [];
      if (!Array.isArray(list) || !list.length) throw new Error('El JSON debe contener un arreglo válido.');
      return list.map((x) => ({
        channel: x.channel || x.canal || 'Web',
        sender: x.sender || x.remitente || 'Remitente',
        subject: x.subject || x.asunto || '(Sin asunto)',
        message: x.message || x.mensaje || '',
      }));
    }

    if (format === 'csv') {
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      if (lines.length < 2) throw new Error('El CSV requiere encabezados y al menos una fila.');
      lines.shift();
      return lines.map((line) => {
        const [channel, sender, subject, ...rest] = line.split(',');
        return {
          channel: (channel || 'Web').trim(),
          sender: (sender || 'Remitente').trim(),
          subject: (subject || '(Sin asunto)').trim(),
          message: rest.join(',').trim(),
        };
      });
    }

    return text
      .split(/\n\s*---+\s*\n/)
      .map((block) => {
        const obj = { channel: 'Web', sender: 'Remitente', subject: '(Sin asunto)', message: '' };
        block.split(/\r?\n/).forEach((line) => {
          const m = line.match(/^(canal|remitente|asunto|mensaje)\s*:\s*(.*)$/i);
          if (m) {
            const key = m[1].toLowerCase();
            if (key === 'canal') obj.channel = m[2].trim();
            if (key === 'remitente') obj.sender = m[2].trim();
            if (key === 'asunto') obj.subject = m[2].trim();
            if (key === 'mensaje') obj.message = m[2].trim();
          } else {
            obj.message += (obj.message ? '\n' : '') + line;
          }
        });
        return obj;
      })
      .filter((x) => x.message.trim());
  }

  function handleModalSubmit() {
    try {
      if (state.modalMode === 'single') {
        const message = $('#inMessage').value.trim();
        if (!message) throw new Error('Escribe el mensaje del cliente.');
        const created = createTicket({
          channel: $('#inChannel').value,
          sender: $('#inSender').value.trim() || 'Remitente',
          subject: $('#inSubject').value.trim() || '(Sin asunto)',
          message,
        });
        state.selectedId = created.id;
        $('#inSender').value = '';
        $('#inSubject').value = '';
        $('#inMessage').value = '';
        saveState();
        renderAll();
        closeModal();
        showToast('Solicitud analizada y agregada.');
        return;
      }

      const items = parseBatchText($('#batchInput').value, $('#batchFormat').value);
      if (!items.length) throw new Error('No se encontraron solicitudes válidas.');
      items.forEach((item) => createTicket(item));
      state.selectedId = state.tickets[0]?.id ?? null;
      saveState();
      renderAll();
      closeModal();
      showToast(`${items.length} solicitudes procesadas.`);
    } catch (err) {
      $('#modalFeedback').textContent = err.message;
    }
  }

  async function analyzeSelectedWithApi() {
    const ticket = state.tickets.find((t) => t.id === state.selectedId);
    const provider = $('#apiProvider').value;
    const apiKey = $('#apiKey').value.trim();
    const model = $('#apiModel').value.trim();

    if (!ticket) {
      $('#apiStatusText').textContent = 'Selecciona un ticket primero.';
      return;
    }
    if (!apiKey) {
      $('#apiStatusText').textContent = 'Ingresa una API Key para ejecutar la extracción.';
      return;
    }

    try {
      $('#apiStatusText').textContent = 'Consultando modelo...';
      const prompt = `Extrae del siguiente ticket y devuelve SOLO JSON válido con las claves: intention (reclamo|envio_demorado|devolucion|facturacion|consulta|ambiguo), orderRef (string|null), amount (number|null), urgent (boolean), confidence (0-100), contradiction (boolean). Texto: ${ticket.subject}\n${ticket.message}`;

      let parsed = null;
      if (provider === 'gemini') {
        const targetModel = model || 'gemini-2.0-flash';
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(targetModel)}:generateContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ parts: [{ text: prompt }] }],
              generationConfig: { responseMimeType: 'application/json' },
            }),
          }
        );
        const data = await res.json();
        if (!res.ok) throw new Error(data.error?.message || 'Error en API Gemini');
        parsed = JSON.parse(data.candidates?.[0]?.content?.parts?.[0]?.text || '{}');
      } else {
        const res = await fetch('https://api.openai.com/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model: model || 'gpt-4o-mini',
            temperature: 0,
            response_format: { type: 'json_object' },
            messages: [{ role: 'user', content: prompt }],
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error?.message || 'Error en API OpenAI');
        parsed = JSON.parse(data.choices?.[0]?.message?.content || '{}');
      }

      state.apiExtractions[ticket.id] = {
        intention: parsed.intention || 'ambiguo',
        orderRef: parsed.orderRef || null,
        amount: Number.isFinite(Number(parsed.amount)) ? Number(parsed.amount) : null,
        urgent: Boolean(parsed.urgent),
        confidence: Math.max(0, Math.min(100, Number(parsed.confidence) || 50)),
        contradiction: Boolean(parsed.contradiction),
      };

      reprocessAllTickets();
      $('#apiStatusText').textContent = 'Extracción API aplicada; reglas locales recalculadas.';
      showToast('Ticket actualizado con extracción API.');
    } catch (err) {
      $('#apiStatusText').textContent = `Error: ${err.message}. Motor local activo.`;
    }
  }

  function exportTicketsCsv() {
    if (!state.tickets.length) {
      showToast('No hay tickets para exportar.');
      return;
    }

    const headers = ['id', 'prioridad', 'canal', 'remitente', 'asunto', 'intencion', 'cola', 'estado', 'confianza'];
    const escCsv = (v) => {
      const s = String(v ?? '');
      return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };

    const rows = [
      headers.join(','),
      ...state.tickets.map((t) =>
        [
          t.id,
          t.priority,
          t.channel,
          t.sender,
          t.subject,
          t.signals?.intention || '',
          t.queue,
          t.status,
          t.signals?.confidence ?? 0,
        ]
          .map(escCsv)
          .join(',')
      ),
    ];

    const blob = new Blob(['\uFEFF' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'routedesk-cola.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function saveState() {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          tickets: state.tickets,
          rules: state.rules,
          config: state.config,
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
      if (Array.isArray(raw.tickets)) state.tickets = raw.tickets;
      if (Array.isArray(raw.rules)) state.rules = raw.rules;
      if (raw.config) state.config = raw.config;
    } catch {
      // Ignorar datos inválidos
    }
  }

  function resetAll() {
    state.tickets = [];
    state.rules = structuredClone(DEFAULT_RULES);
    state.config = { vipAmount: 500000, minConfidence: 55 };
    state.selectedId = null;
    state.apiExtractions = {};
    localStorage.removeItem(STORAGE_KEY);
    renderAll();
    showToast('Bandeja y reglas restablecidas.');
  }

  function showToast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.add('snackbar--show');
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => el.classList.remove('snackbar--show'), 2500);
  }

  function bindEvents() {
    $('#btnLoadScenario').addEventListener('click', loadRealisticScenario);
    $('#btnOpenSingle').addEventListener('click', () => openModal('single'));
    $('#btnOpenBatch').addEventListener('click', () => openModal('batch'));
    $('#btnExportCsv').addEventListener('click', exportTicketsCsv);
    $('#btnResetAll').addEventListener('click', resetAll);

    $('#filterSearch').addEventListener('input', renderTable);
    $('#filterPriority').addEventListener('change', renderTable);
    $('#filterQueue').addEventListener('change', renderTable);
    $('#filterStatus').addEventListener('change', renderTable);

    $('#btnApplyRules').addEventListener('click', () => {
      $$('[data-rule-toggle]').forEach((cb) => {
        const rule = state.rules.find((r) => r.id === cb.dataset.ruleToggle);
        if (rule) rule.enabled = cb.checked;
      });
      state.config.vipAmount = Math.max(0, Number($('#cfgVipAmount').value) || 0);
      state.config.minConfidence = Math.max(0, Math.min(100, Number($('#cfgMinConfidence').value) || 0));
      reprocessAllTickets();
      showToast('Reglas actualizadas y aplicadas.');
    });

    $('#apiProvider').addEventListener('change', () => {
      const isLocal = $('#apiProvider').value === 'local';
      $('#apiConfigBox').hidden = isLocal;
      $('#apiStatusText').textContent = isLocal
        ? 'Motor local activo.'
        : 'Modo API listo para analizar el ticket seleccionado.';
    });

    $('#btnRunApiSelected').addEventListener('click', analyzeSelectedWithApi);

    $('#btnCloseModal').addEventListener('click', closeModal);
    $('#btnCancelModal').addEventListener('click', closeModal);
    $('#btnSubmitModal').addEventListener('click', handleModalSubmit);

    $('#batchFile').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      $('#batchInput').value = await file.text();
    });
  }

  bindEvents();
  loadState();
  renderAll();
})();
