(() => {
  'use strict';

  const PREVIEWS = {
    ledgerguard: [
      `
        <div class="mini-row"><span><strong>REF-101</strong> · $120.000</span><span class="mini-pill mini-pill--ok">Conciliado</span></div>
        <div class="mini-row"><span><strong>BATCH-01</strong> · Lote 2 liq.</span><span class="mini-pill mini-pill--ok">Agrupado</span></div>
        <div class="mini-row"><span><strong>REF-102</strong> · Comisión 5.0%</span><span class="mini-pill mini-pill--bad">Anómala</span></div>
      `,
      `
        <div style="display:flex;justify-content:space-between;font-size:11px;">
          <strong>Cobertura conciliada</strong><span class="mono-tag">78%</span>
        </div>
        <div class="mini-meter">
          <span style="width:78%;background:#175c47;"></span>
          <span style="width:12%;background:#d4881c;"></span>
          <span style="width:10%;background:#9e2d22;"></span>
        </div>
        <span class="mono-tag">Detecta duplicados y abonos sin origen</span>
      `,
    ],
    routedesk: [
      `
        <div class="mini-row"><span><strong>ORD-8142</strong> · No llegó hoy</span><span class="mini-pill mini-pill--bad">P1</span></div>
        <div class="mini-row"><span><strong>Sin orden</strong> · Envío retrasado</span><span class="mini-pill mini-pill--warn">Aclaración</span></div>
        <div class="mini-row"><span><strong>Horario sábado</strong> · Consulta</span><span class="mini-pill mini-pill--ok">P3 · General</span></div>
      `,
      `
        <div style="display:flex;justify-content:space-between;font-size:11px;">
          <strong>Autoridad de reglas</strong><span class="mono-tag">Activa</span>
        </div>
        <div class="mini-meter">
          <span style="width:55%;background:#175c47;"></span>
          <span style="width:28%;background:#d4881c;"></span>
          <span style="width:17%;background:#9e2d22;"></span>
        </div>
        <span class="mono-tag">Extrae monto/orden y redacta respuesta</span>
      `,
    ],
    marginlab: [
      `
        <div class="mini-row"><span><strong>CHR-06</strong> · Mostrador</span><span class="mini-pill mini-pill--ok">34.2% neto</span></div>
        <div class="mini-row"><span><strong>CMB-FAM</strong> · App 18% fee</span><span class="mini-pill mini-pill--warn">Bajo meta</span></div>
        <div class="mini-row"><span><strong>MNI-04</strong> · Envío + fee</span><span class="mini-pill mini-pill--bad">Pérdida</span></div>
      `,
      `
        <div style="display:flex;justify-content:space-between;font-size:11px;">
          <strong>Composición precio (CHR-06)</strong><span class="mono-tag">$18.000</span>
        </div>
        <div class="mini-meter">
          <span style="width:32%;background:#9e2d22;"></span>
          <span style="width:34%;background:#d4881c;"></span>
          <span style="width:34%;background:#175c47;"></span>
        </div>
        <span class="mono-tag">Simula costos, descuentos y precio meta</span>
      `,
    ],
  };

  const viewIndex = {
    ledgerguard: 0,
    routedesk: 0,
    marginlab: 0,
  };

  const PROJECT_MAP = {
    ledgerguard: {
      stages: ['VENTA', 'PASARELA', 'BANCO'],
      title: 'Cruzo los movimientos',
      description: 'Relaciono venta, pasarela y banco para encontrar diferencias y facilitar su revisión.',
    },
    routedesk: {
      stages: ['MENSAJE', 'REGLAS', 'BANDEJA'],
      title: 'Enruto cada solicitud',
      description: 'Clasifico el mensaje, aplico reglas claras y lo envío al equipo adecuado o pido contexto.',
    },
    marginlab: {
      stages: ['COSTOS', 'PRECIO', 'MARGEN'],
      title: 'Calculo el margen real',
      description: 'Combino costos, comisión y volumen para explorar precios que sostengan el margen.',
    },
  };

  function renderPreview(key) {
    const el = document.getElementById(`preview-${key}`);
    const list = PREVIEWS[key];
    if (!el || !list) return;
    el.innerHTML = list[viewIndex[key] % list.length];
  }

  function initPreviews() {
    Object.keys(PREVIEWS).forEach(renderPreview);

    document.querySelectorAll('[data-cycle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.cycle;
        viewIndex[key] = (viewIndex[key] + 1) % PREVIEWS[key].length;
        renderPreview(key);
      });
    });
  }

  function initRevealAnimations() {
    const els = [...document.querySelectorAll('.reveal')];
    if (!('IntersectionObserver' in window)) {
      els.forEach((el) => el.classList.add('is-visible'));
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: '0px 0px -30px 0px' }
    );

    els.forEach((el) => observer.observe(el));
  }

  function initProjectMap() {
    const map = document.querySelector('[data-project-map]');
    if (!map) return;

    const buttons = [...map.querySelectorAll('[data-map-choice]')];
    const stages = [...map.querySelectorAll('[data-map-stage]')];
    const title = map.querySelector('[data-map-title]');
    const description = map.querySelector('[data-map-description]');
    const flow = map.querySelector('[data-map-flow]');
    let animationTimer;

    buttons.forEach((button) => {
      button.addEventListener('click', () => {
        const key = button.dataset.mapChoice;
        const project = PROJECT_MAP[key];
        if (!project) return;

        map.dataset.mapState = key;
        buttons.forEach((choice) => {
          const selected = choice === button;
          choice.classList.toggle('is-active', selected);
          choice.setAttribute('aria-pressed', String(selected));
        });
        stages.forEach((stage, index) => {
          stage.textContent = project.stages[index] || '';
        });
        title.textContent = project.title;
        description.textContent = project.description;
        if (flow) {
          flow.classList.remove('is-changing');
          window.clearTimeout(animationTimer);
          window.requestAnimationFrame(() => {
            flow.classList.add('is-changing');
            animationTimer = window.setTimeout(() => flow.classList.remove('is-changing'), 700);
          });
        }
      });
    });
  }

  initPreviews();
  initRevealAnimations();
  initProjectMap();
})();
