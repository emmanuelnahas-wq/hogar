/**
 * HOGAR — Módulo Gastos y Pagos (js/modules/gastos.js)
 */
(function () {
  'use strict';

  var U = window.HogarUtils;
  var SYNC = window.HogarSync;
  var UI = window.HogarUI;

  var getState = null;
  var onDataChanged = null;
  var currentMonth = U.getTodayISO().slice(0, 7); // YYYY-MM
  var activeFilter = 'todos';
  var pendingGastoFile = null;

  function getGastos() {
    var st = getState ? getState() : null;
    return (st && st.gastos && st.gastos.gastos) || [];
  }

  function getUserLabel(email) {
    var st = getState ? getState() : null;
    var users = (st && st.usuarios) || [];
    var f = users.find(function (u) { return String(u.email || '').toLowerCase() === String(email || '').toLowerCase(); });
    return f ? (f.apodo || f.nombre || email) : (email || '-');
  }

  function getGastoMonth(g) {
    return String(g.fecha_vencimiento || g.fecha_pago || '').slice(0, 7);
  }

  function getUpcomingPayments() {
    var today = U.getTodayISO();
    return getGastos().filter(function (g) {
      if (g.estado !== 'pendiente' || !g.fecha_vencimiento) return false;
      var d = U.daysUntil(g.fecha_vencimiento);
      return d !== null && d <= 7;
    }).sort(function (a, b) {
      return String(a.fecha_vencimiento).localeCompare(String(b.fecha_vencimiento));
    }).map(function (g) {
      var d = U.daysUntil(g.fecha_vencimiento);
      return {
        date: String(g.fecha_vencimiento || '').slice(0, 10),
        level: d < 0 ? 'danger' : 'warn',
        title: g.concepto + ' (' + U.formatCurrency(g.monto, g.moneda) + ')',
        detail: d < 0 ? 'Vencido (' + U.formatDateEs(g.fecha_vencimiento) + ')' : (d === 0 ? 'Vence hoy' : 'Vence en ' + d + 'd'),
        overdue: g.fecha_vencimiento < today
      };
    });
  }

  function getRecentMovements(daysBack) {
    var days = daysBack || 7;
    var today = U.getTodayISO();
    var agoObj = U.fromISO(today);
    agoObj.setDate(agoObj.getDate() - days);
    var weekAgo = U.toISO(agoObj);
    var aheadObj = U.fromISO(today);
    aheadObj.setDate(aheadObj.getDate() + 7);
    var weekAhead = U.toISO(aheadObj);

    var sorted = getGastos().slice().sort(function (a, b) {
      var da = String(a.fecha_pago || a.fecha_vencimiento || String(a.actualizado_en || '').slice(0, 10) || '');
      var db = String(b.fecha_pago || b.fecha_vencimiento || String(b.actualizado_en || '').slice(0, 10) || '');
      if (db !== da) return db.localeCompare(da);
      return String(b.actualizado_en || '').localeCompare(String(a.actualizado_en || ''));
    });

    var inRange = sorted.filter(function (g) {
      var d = String(g.fecha_pago || g.fecha_vencimiento || String(g.actualizado_en || '').slice(0, 10) || '').slice(0, 10);
      return d && d >= weekAgo && d <= weekAhead;
    });
    return inRange.length ? inRange.slice(0, 50) : sorted.slice(0, 10);
  }

  function render() {
    var dObj = U.fromISO(currentMonth + '-01');
    U.byId('gastosMonthLabel').textContent = dObj.toLocaleDateString('es-AR', { month: 'long', year: 'numeric' });

    var monthItems = getGastos().filter(function (g) {
      var m = getGastoMonth(g);
      return !m || m === currentMonth;
    });

    var totalMes = 0, totalPag = 0, totalPend = 0;
    var byCat = {};
    var byUser = {};

    monthItems.forEach(function (g) {
      var monto = Number(g.monto) || 0;
      var isIngreso = g.tipo === 'Ingreso';
      if (isIngreso) return;
      // Para el KPI rápido sumamos montos ARS (o general)
      totalMes += monto;
      if (g.estado === 'pagado') totalPag += monto;
      else totalPend += monto;
      var cat = g.categoria || 'Hogar';
      byCat[cat] = (byCat[cat] || 0) + monto;
      if (g.estado === 'pagado') {
        var ul = getUserLabel(g.pagado_por);
        byUser[ul] = (byUser[ul] || 0) + monto;
      }
    });

    U.byId('gastosStatsGrid').innerHTML =
      '<div class="stat-card"><div class="stat-value" style="font-size:1.05rem">' + U.formatCurrency(totalMes, 'ARS') + '</div><div class="stat-label">Total mes</div></div>' +
      '<div class="stat-card"><div class="stat-value" style="font-size:1.05rem;color:var(--success)">' + U.formatCurrency(totalPag, 'ARS') + '</div><div class="stat-label">Pagado</div></div>' +
      '<div class="stat-card"><div class="stat-value" style="font-size:1.05rem;color:var(--warning)">' + U.formatCurrency(totalPend, 'ARS') + '</div><div class="stat-label">Pendiente</div></div>';

    // Desglose por categoría
    var catKeys = Object.keys(byCat).sort(function (a, b) { return byCat[b] - byCat[a]; });
    U.byId('gastosBreakdownBox').innerHTML = catKeys.length
      ? catKeys.map(function (c) {
          var pct = totalMes > 0 ? Math.round((byCat[c] / totalMes) * 100) : 0;
          return (
            '<div class="breakdown-row">' +
              '<div class="breakdown-head"><span>' + U.escapeHtml(c) + '</span><span>' + U.formatCurrency(byCat[c], 'ARS') + ' (' + pct + '%)</span></div>' +
              '<div class="breakdown-bar-bg"><div class="breakdown-bar-fill" style="width:' + pct + '%"></div></div>' +
            '</div>'
          );
        }).join('')
      : '<div class="text-muted">Sin gastos registrados en este mes.</div>';

    var filtered = monthItems.filter(function (g) {
      if (activeFilter === 'vencimientos') return g.tipo === 'Vencimiento';
      if (activeFilter === 'gastos') return g.tipo === 'Gasto';
      if (activeFilter === 'ingresos') return g.tipo === 'Ingreso';
      if (activeFilter === 'pendientes') return g.estado === 'pendiente';
      return true;
    }).sort(function (a, b) {
      var da = a.fecha_vencimiento || a.fecha_pago || '';
      var db = b.fecha_vencimiento || b.fecha_pago || '';
      return String(db).localeCompare(String(da));
    });

    var grid = U.byId('gastosListGrid');
    if (!filtered.length) {
      grid.innerHTML = '<div class="card empty-state">No hay registros para este filtro.</div>';
      return;
    }

    grid.innerHTML = filtered.map(function (g) {
      var isPaid = g.estado === 'pagado';
      var isIngreso = g.tipo === 'Ingreso';
      var d = !isPaid && !isIngreso && g.fecha_vencimiento ? U.daysUntil(g.fecha_vencimiento) : null;
      var overdue = d !== null && d < 0;
      return (
        '<div class="card">' +
          '<div class="card-header" style="margin-bottom:0.35rem">' +
            '<div><div style="font-weight:800">' + U.escapeHtml(g.concepto) + '</div>' +
            '<div class="text-muted">' + U.escapeHtml(g.categoria || 'Hogar') +
              (g.fecha_vencimiento ? (isIngreso ? ' · ' : ' · Vence ') + U.formatDateEs(g.fecha_vencimiento) : '') +
              (isPaid && g.fecha_pago && !isIngreso ? ' · Pagado ' + U.formatDateEs(g.fecha_pago) : '') +
            '</div></div>' +
            '<div style="text-align:right">' +
              '<div style="font-weight:900;font-size:1.05rem;' + (isIngreso ? 'color:var(--success)' : '') + '">' + (isIngreso ? '+ ' : '') + U.formatCurrency(g.monto, g.moneda) + '</div>' +
              (isIngreso
                ? '<span class="badge badge-teal">Ingreso</span>'
                : '<span class="badge ' + (isPaid ? 'badge-taken' : overdue ? 'badge-skipped' : 'badge-warning') + '">' + (isPaid ? 'Pagado' : overdue ? 'Vencido' : 'Pendiente') + '</span>') +
            '</div>' +
          '</div>' +
          (isPaid ? '<div class="text-muted" style="font-size:0.8rem;margin-bottom:0.55rem">Pagó: ' + U.escapeHtml(getUserLabel(g.pagado_por)) + '</div>' : '') +
          '<div class="flex-wrap-gap">' +
            '<button type="button" class="btn btn-sm ' + (isPaid ? 'btn-outline' : 'btn-success-soft') + '" data-gasto-action="toggle" data-id="' + U.escapeHtml(g.id) + '" data-state="' + (isPaid ? 'pendiente' : 'pagado') + '">' + (isPaid ? 'Marcar pendiente' : '✓ Marcar pagado') + '</button>' +
            (g.recurrente ? '<button type="button" class="btn btn-sm btn-primary-soft" data-gasto-action="repeat-next" data-id="' + U.escapeHtml(g.id) + '">Repetir mes prox.</button>' : '') +
            (g.archivo_id ? '<button type="button" class="btn btn-sm btn-outline" data-gasto-action="view-file" data-file-id="' + U.escapeHtml(g.archivo_id) + '" data-file-name="' + U.escapeHtml(g.archivo_nombre || g.concepto) + '">📎</button>' : '') +
            '<button type="button" class="btn btn-sm btn-outline" data-gasto-action="edit" data-id="' + U.escapeHtml(g.id) + '">Editar</button>' +
            '<button type="button" class="btn btn-sm btn-danger-soft" data-gasto-action="delete" data-id="' + U.escapeHtml(g.id) + '">Eliminar</button>' +
          '</div>' +
        '</div>'
      );
    }).join('');
  }

  function openGastoModal(id) {
    pendingGastoFile = null;
    U.byId('gastoForm').reset();
    U.byId('gasFileHint').textContent = 'Opcional: factura o comprobante (foto o PDF).';
    if (id) {
      var g = getGastos().find(function (x) { return x.id === id; });
      if (!g) return;
      U.byId('gastoModalTitle').textContent = 'Editar Gasto / Pago';
      U.byId('gasId').value = g.id;
      U.byId('gasTipo').value = g.tipo || 'Gasto';
      U.byId('gasConcepto').value = g.concepto;
      U.byId('gasCategoria').value = g.categoria || 'Hogar';
      U.byId('gasMonto').value = g.monto;
      U.byId('gasMoneda').value = g.moneda || 'ARS';
      U.byId('gasFechaVenc').value = g.fecha_vencimiento || '';
      U.byId('gasEstado').value = g.estado || 'pagado';
      U.byId('gasRecurrente').checked = Boolean(g.recurrente);
      U.byId('gasNotas').value = g.notas || '';
    } else {
      U.byId('gastoModalTitle').textContent = 'Nuevo Gasto / Pago';
      U.byId('gasId').value = '';
      U.byId('gasFechaVenc').value = U.getTodayISO();
      U.byId('gasEstado').value = 'pagado';
    }
    UI.openModal('gastoModal');
  }

  function bindEvents() {
    U.byId('btnGastosPrevMonth').addEventListener('click', function () {
      var d = U.fromISO(currentMonth + '-01');
      d.setMonth(d.getMonth() - 1);
      currentMonth = U.toISO(d).slice(0, 7);
      render();
    });
    U.byId('btnGastosNextMonth').addEventListener('click', function () {
      var d = U.fromISO(currentMonth + '-01');
      d.setMonth(d.getMonth() + 1);
      currentMonth = U.toISO(d).slice(0, 7);
      render();
    });
    U.byId('gastosFilter').addEventListener('change', function (e) { activeFilter = e.target.value; render(); });
    U.byId('btnGastosAdd').addEventListener('click', function () { openGastoModal(); });

    U.byId('gasFileInput').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) { pendingGastoFile = null; return; }
      U.prepareFileForUpload(f, 1600, 0.8).then(function (p) {
        pendingGastoFile = p;
        U.byId('gasFileHint').textContent = 'Listo: ' + p.name;
      }).catch(function (err) { UI.showToast(err.message); });
    });

    U.byId('gastoForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var idVal = U.byId('gasId').value;
      var isNew = !idVal;
      var hasFile = Boolean(pendingGastoFile);
      var payload = {
        id: isNew ? U.uid('gas') : idVal,
        _isNew: isNew,
        tipo: U.byId('gasTipo').value,
        concepto: U.byId('gasConcepto').value.trim(),
        categoria: U.byId('gasCategoria').value,
        monto: Number(U.byId('gasMonto').value) || 0,
        moneda: U.byId('gasMoneda').value,
        fecha_vencimiento: U.byId('gasFechaVenc').value,
        estado: U.byId('gasEstado').value,
        recurrente: U.byId('gasRecurrente').checked,
        notas: U.byId('gasNotas').value.trim(),
        archivo: pendingGastoFile || null
      };
      if (hasFile) {
        SYNC.mutate('gastos_save', payload, { immediate: true }).then(function () {
          pendingGastoFile = null;
          UI.closeModal('gastoModal');
          UI.showToast(isNew ? 'Gasto guardado' : 'Actualizado');
        }).catch(function (err) { UI.showToast(err.message); });
      } else {
        UI.closeModal('gastoModal');
        SYNC.mutate('gastos_save', payload);
        UI.showToast(isNew ? 'Gasto guardado' : 'Actualizado');
      }
    });

    document.body.addEventListener('click', function (e) {
      var target = e.target.closest('[data-gasto-action]');
      if (!target) return;
      var act = target.dataset.gastoAction;
      var id = target.dataset.id;

      if (act === 'toggle') {
        SYNC.mutate('gastos_toggleEstado', { id: id, estado: target.dataset.state });
        UI.showToast(target.dataset.state === 'pagado' ? 'Marcado como pagado' : 'Marcado como pendiente');
      } else if (act === 'repeat-next') {
        var g = getGastos().find(function (x) { return x.id === id; });
        if (!g) return;
        var base = U.fromISO(g.fecha_vencimiento || U.getTodayISO());
        base.setMonth(base.getMonth() + 1);
        SYNC.mutate('gastos_save', {
          id: U.uid('gas'), _isNew: true,
          tipo: 'Vencimiento', concepto: g.concepto, categoria: g.categoria,
          monto: g.monto, moneda: g.moneda, fecha_vencimiento: U.toISO(base),
          estado: 'pendiente', recurrente: true, notas: g.notas
        });
        UI.showToast('Duplicado para el mes siguiente');
      } else if (act === 'view-file') {
        UI.openFilePreviewModal(target.dataset.fileId, target.dataset.fileName);
      } else if (act === 'edit') {
        openGastoModal(id);
      } else if (act === 'delete') {
        UI.openConfirm('Eliminar registro', '<p>¿Eliminar este gasto/pago?</p>', 'Eliminar', function () {
          SYNC.mutate('gastos_delete', { id: id });
          UI.showToast('Eliminado');
        });
      }
    });
  }

  function init(opts) {
    getState = opts.getState;
    onDataChanged = opts.onDataChanged;
    bindEvents();
  }

  window.GastosModule = {
    init: init,
    render: render,
    openGastoModal: openGastoModal,
    getUpcomingPayments: getUpcomingPayments,
    getRecentMovements: getRecentMovements
  };
})();
