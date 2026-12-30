/**
 * HOGAR — Módulo Gastos y Pagos 2.0 (js/modules/gastos.js)
 * Cuentas con moneda, tarjetas multimoneda (ARS/USD) con cuotas y pago consolidado,
 * transferencias entre cajas con tipo de cambio, categorías dinámicas y chip-pickers táctiles.
 */
(function () {
  'use strict';

  var U = window.HogarUtils;
  var SYNC = window.HogarSync;
  var UI = window.HogarUI;

  var getState = null;
  var onDataChanged = null;
  var currentMonth = U.getTodayISO().slice(0, 7); // YYYY-MM
  var activeSubTab = 'movimientos'; // movimientos | cuentas | resumen
  var activeFilter = 'todos';
  var activeAccountFilter = '';
  var pendingGastoFile = null;
  var pendingPtFile = null;
  var fxLastEdited = 'tc'; // 'tc' | 'dest'
  var returnToGastoModalAfterCuenta = false;

  var ACCOUNT_ICONS = {
    efectivo: '💵',
    banco: '🏦',
    billetera: '📱',
    tarjeta: '💳'
  };

  var ACCOUNT_LABELS = {
    efectivo: 'Efectivo',
    banco: 'Banco / Débito',
    billetera: 'Billetera',
    tarjeta: 'Tarjeta de crédito'
  };

  var FALLBACK_CATS = [
    { id: 'gcat_hogar', nombre: 'Hogar', tipo: 'egreso', icono: '🏠' },
    { id: 'gcat_servicios', nombre: 'Servicios', tipo: 'egreso', icono: '💡' },
    { id: 'gcat_comida', nombre: 'Comida', tipo: 'egreso', icono: '🛒' },
    { id: 'gcat_vehiculo', nombre: 'Vehículo', tipo: 'egreso', icono: '🚗' },
    { id: 'gcat_salud', nombre: 'Salud', tipo: 'egreso', icono: '❤️' },
    { id: 'gcat_impuestos', nombre: 'Impuestos', tipo: 'egreso', icono: '🏛️' },
    { id: 'gcat_financieros', nombre: 'Financieros', tipo: 'egreso', icono: '💳' },
    { id: 'gcat_otros', nombre: 'Otros', tipo: 'ambos', icono: '📦' },
    { id: 'gcat_sueldo', nombre: 'Sueldo', tipo: 'ingreso', icono: '💼' },
    { id: 'gcat_otros_ing', nombre: 'Otros Ingresos', tipo: 'ingreso', icono: '📈' }
  ];

  function getGastos() {
    var st = getState ? getState() : null;
    return (st && st.gastos && st.gastos.gastos) || [];
  }

  function getCuentas() {
    var st = getState ? getState() : null;
    return (st && st.gastos && st.gastos.cuentas) || [];
  }

  function getCajas() {
    return getCuentas().filter(function (c) { return String(c.tipo || '').toLowerCase() !== 'tarjeta'; });
  }

  function getTarjetas() {
    return getCuentas().filter(function (c) { return String(c.tipo || '').toLowerCase() === 'tarjeta'; });
  }

  function getCuentaById(id) {
    if (!id) return null;
    return getCuentas().find(function (c) { return c.id === id; }) || null;
  }

  function isTarjetaCuenta(id) {
    var c = getCuentaById(id);
    return Boolean(c && String(c.tipo || '').toLowerCase() === 'tarjeta');
  }

  function getCategorias() {
    var st = getState ? getState() : null;
    var cats = (st && st.gastos && st.gastos.categorias) || [];
    return cats.length ? cats : FALLBACK_CATS;
  }

  function getActiveUsers() {
    var st = getState ? getState() : null;
    return ((st && st.usuarios) || []).filter(function (u) { return u.email && u.activo !== false; });
  }

  function getMyEmail() {
    var st = getState ? getState() : null;
    return (st && st.user && st.user.email) ? String(st.user.email).trim().toLowerCase() : '';
  }

  function getUserLabel(email) {
    var st = getState ? getState() : null;
    var users = (st && st.usuarios) || [];
    var target = String(email || '').trim().toLowerCase();
    var f = users.find(function (u) { return String(u.email || '').trim().toLowerCase() === target; });
    return f ? (f.apodo || f.nombre || email) : (email || '-');
  }

  function getGastoDate(g) {
    return String(g.fecha_vencimiento || g.fecha_pago || String(g.actualizado_en || '').slice(0, 10) || '').slice(0, 10);
  }

  function getGastoMonth(g) {
    return getGastoDate(g).slice(0, 7);
  }

  function round2(n) {
    return Math.round((Number(n) || 0) * 100) / 100;
  }

  function addMonthsClamp(isoDate, monthsToAdd) {
    var base = U.fromISO(isoDate || U.getTodayISO());
    var targetDay = base.getDate();
    var y = base.getFullYear();
    var m = base.getMonth() + monthsToAdd;
    var d = new Date(y, m, 1);
    var lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(targetDay, lastDay));
    return U.toISO(d);
  }

  function getNextDueDateForDay(dayOfMonth) {
    var dom = Math.max(1, Math.min(31, Number(dayOfMonth) || 1));
    var now = new Date();
    var y = now.getFullYear();
    var m = now.getMonth();
    var todayISO = U.getTodayISO();
    for (var offset = 0; offset <= 1; offset++) {
      var last = new Date(y, m + offset + 1, 0).getDate();
      var candidate = U.toISO(new Date(y, m + offset, Math.min(dom, last)));
      if (candidate >= todayISO) return candidate;
    }
    return todayISO;
  }

  /* =========================================
     LÓGICA CONTABLE (SALDOS, TARJETAS, ANÁLISIS)
     ========================================= */
  function computeAccountBalance(cuenta) {
    if (!cuenta) return 0;
    var id = cuenta.id;
    var bal = Number(cuenta.saldo_inicial) || 0;
    getGastos().forEach(function (g) {
      var monto = Number(g.monto) || 0;
      var tipo = String(g.tipo || 'Gasto');
      if (tipo === 'Ingreso' && g.estado === 'pagado' && g.cuenta_id === id) {
        bal += monto;
      } else if ((tipo === 'Gasto' || tipo === 'Vencimiento') && g.estado === 'pagado' && g.cuenta_id === id) {
        bal -= monto;
      } else if (tipo === 'PagoTarjeta' && g.cuenta_id === id) {
        bal -= monto;
      } else if (tipo === 'Transferencia') {
        if (g.cuenta_id === id) bal -= monto;
        if (g.cuenta_destino_id === id) {
          bal += (Number(g.monto_destino) > 0 ? Number(g.monto_destino) : monto);
        }
      }
    });
    return round2(bal);
  }

  function computeCardPending(tarjetaId) {
    var items = getGastos().filter(function (g) {
      var tipo = String(g.tipo || 'Gasto');
      return g.cuenta_id === tarjetaId && g.estado !== 'pagado' && (tipo === 'Gasto' || tipo === 'Vencimiento');
    }).sort(function (a, b) {
      return String(getGastoDate(a)).localeCompare(String(getGastoDate(b)));
    });

    var byCurrency = { ARS: 0, USD: 0 };
    items.forEach(function (g) {
      var cur = String(g.moneda || 'ARS').toUpperCase();
      if (byCurrency[cur] === undefined) byCurrency[cur] = 0;
      byCurrency[cur] = round2(byCurrency[cur] + (Number(g.monto) || 0));
    });
    return { items: items, byCurrency: byCurrency, count: items.length };
  }

  function computeMonthAnalysis(monthYM) {
    var monthItems = getGastos().filter(function (g) {
      var m = getGastoMonth(g);
      return !m || m === monthYM;
    });

    var res = {
      monthItems: monthItems,
      ingresos: { ARS: 0, USD: 0 },
      egresos: { ARS: 0, USD: 0 },
      pendiente: { ARS: 0, USD: 0 },
      balance: { ARS: 0, USD: 0 },
      byCat: { ARS: {}, USD: {} },
      byUser: { ARS: {}, USD: {} },
      byAccount: { ARS: {}, USD: {} }
    };

    monthItems.forEach(function (g) {
      var tipo = String(g.tipo || 'Gasto');
      // Regla anti-doble conteo: Transferencia y PagoTarjeta NO son ni ingreso ni egreso
      if (tipo === 'Transferencia' || tipo === 'PagoTarjeta') return;
      var cur = String(g.moneda || 'ARS').toUpperCase() === 'USD' ? 'USD' : 'ARS';
      var monto = Number(g.monto) || 0;

      if (tipo === 'Ingreso') {
        res.ingresos[cur] = round2(res.ingresos[cur] + monto);
        return;
      }

      res.egresos[cur] = round2(res.egresos[cur] + monto);
      if (g.estado !== 'pagado') {
        res.pendiente[cur] = round2(res.pendiente[cur] + monto);
      }

      var cat = g.categoria || 'Otros';
      res.byCat[cur][cat] = round2((res.byCat[cur][cat] || 0) + monto);

      var uLabel = getUserLabel(g.pagado_por || g.creado_por);
      res.byUser[cur][uLabel] = round2((res.byUser[cur][uLabel] || 0) + monto);

      var cta = getCuentaById(g.cuenta_id);
      var ctaName = cta ? (ACCOUNT_ICONS[cta.tipo] || '💼') + ' ' + cta.nombre : 'Sin cuenta';
      res.byAccount[cur][ctaName] = round2((res.byAccount[cur][ctaName] || 0) + monto);
    });

    res.balance.ARS = round2(res.ingresos.ARS - res.egresos.ARS);
    res.balance.USD = round2(res.ingresos.USD - res.egresos.USD);
    return res;
  }

  function getActiveCurrencies(analysis) {
    var list = ['ARS'];
    if (analysis.ingresos.USD > 0 || analysis.egresos.USD > 0) list.push('USD');
    return list;
  }

  /* =========================================
     INTEGRACIÓN CON VISTA "HOY"
     ========================================= */
  function getUpcomingPayments() {
    var today = U.getTodayISO();
    var alerts = [];

    getGastos().forEach(function (g) {
      var tipo = String(g.tipo || 'Gasto');
      if (tipo === 'Transferencia' || tipo === 'PagoTarjeta' || tipo === 'Ingreso') return;
      if (g.estado !== 'pendiente' || !g.fecha_vencimiento) return;
      if (g.cuenta_id && isTarjetaCuenta(g.cuenta_id)) return;
      var d = U.daysUntil(g.fecha_vencimiento);
      if (d === null || d > 7) return;
      alerts.push({
        date: String(g.fecha_vencimiento || '').slice(0, 10),
        level: d < 0 ? 'danger' : 'warn',
        title: g.concepto + ' (' + U.formatCurrency(g.monto, g.moneda) + ')',
        detail: d < 0 ? 'Vencido (' + U.formatDateEs(g.fecha_vencimiento) + ')' : (d === 0 ? 'Vence hoy' : 'Vence en ' + d + 'd'),
        overdue: g.fecha_vencimiento < today
      });
    });

    // Vencimiento consolidado de cada tarjeta con saldo pendiente
    getTarjetas().forEach(function (card) {
      if (!card.dia_vencimiento) return;
      var pend = computeCardPending(card.id);
      if (pend.count === 0) return;
      var dueISO = getNextDueDateForDay(card.dia_vencimiento);
      var d = U.daysUntil(dueISO);
      if (d === null || d > 7) return;
      var parts = [];
      if (pend.byCurrency.ARS > 0) parts.push(U.formatCurrency(pend.byCurrency.ARS, 'ARS'));
      if (pend.byCurrency.USD > 0) parts.push(U.formatCurrency(pend.byCurrency.USD, 'USD'));
      alerts.push({
        date: dueISO,
        level: d <= 2 ? 'danger' : 'warn',
        title: 'Tarjeta ' + card.nombre + (parts.length ? ' (' + parts.join(' + ') + ')' : ''),
        detail: d === 0 ? 'Vence hoy' : 'Vence en ' + d + 'd',
        overdue: false
      });
    });

    return alerts.sort(function (a, b) {
      return String(a.date).localeCompare(String(b.date));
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

  /* =========================================
     HELPERS DE CHIP-PICKERS
     ========================================= */
  function setChipActive(containerId, value) {
    var box = U.byId(containerId);
    if (!box) return;
    box.querySelectorAll('.chip-btn').forEach(function (btn) {
      if (btn.classList.contains('chip-btn-add')) return;
      btn.classList.toggle('active', String(btn.dataset.val) === String(value));
    });
  }

  function renderUserChips(containerId, hiddenInputId, selectedEmail) {
    var box = U.byId(containerId);
    var hid = U.byId(hiddenInputId);
    if (!box || !hid) return;
    var users = getActiveUsers();
    var target = String(selectedEmail || getMyEmail() || (users[0] && users[0].email) || '').toLowerCase();
    hid.value = target;
    box.innerHTML = users.map(function (u) {
      var em = String(u.email).toLowerCase();
      var lbl = u.apodo || (u.nombre || em).split(' ')[0];
      return '<button type="button" class="chip-btn ' + (em === target ? 'active' : '') + '" data-val="' + U.escapeHtml(em) + '">' + U.escapeHtml(lbl) + '</button>';
    }).join('') || '<span class="text-muted">Sin usuarios</span>';
  }

  function renderAccountChips(containerId, hiddenInputId, selectedId, opts) {
    opts = opts || {};
    var box = U.byId(containerId);
    var hid = U.byId(hiddenInputId);
    if (!box || !hid) return;
    var list = opts.onlyCajas ? getCajas() : getCuentas();
    if (opts.excludeId) {
      list = list.filter(function (c) { return c.id !== opts.excludeId; });
    }
    var val = selectedId || '';
    if (val && !list.some(function (c) { return c.id === val; })) {
      val = list[0] ? list[0].id : '';
    }
    if (!val && list.length && !opts.allowEmpty) {
      val = list[0].id;
    }
    hid.value = val;

    var html = list.map(function (c) {
      var icon = ACCOUNT_ICONS[c.tipo] || '💼';
      var extra = c.tipo === 'tarjeta' ? ' · multi' : (' · ' + (c.moneda || 'ARS'));
      if (opts.showBalance && c.tipo !== 'tarjeta') {
        extra = ' · ' + U.formatCurrency(computeAccountBalance(c), c.moneda || 'ARS');
      }
      return '<button type="button" class="chip-btn ' + (c.id === val ? 'active' : '') + '" data-val="' + U.escapeHtml(c.id) + '">' +
        icon + ' ' + U.escapeHtml(c.nombre) + '<span style="opacity:0.78;font-size:0.72rem">' + U.escapeHtml(extra) + '</span></button>';
    }).join('');

    if (opts.showAddBtn) {
      html += '<button type="button" class="chip-btn chip-btn-add" data-gas-inline="new-cuenta">+ Nueva</button>';
    }
    box.innerHTML = html || '<span class="text-muted">Sin cuentas creadas.</span>';
  }

  function renderCategoryChips(selectedCat, tipoMov) {
    var box = U.byId('gasCategoriaChips');
    var hid = U.byId('gasCategoria');
    if (!box || !hid) return;
    var isIng = tipoMov === 'Ingreso';
    var cats = getCategorias().filter(function (c) {
      var ct = String(c.tipo || 'egreso').toLowerCase();
      if (ct === 'ambos') return true;
      return isIng ? ct === 'ingreso' : ct === 'egreso';
    });
    if (!cats.length) cats = getCategorias();

    var val = selectedCat || '';
    if (!val || !cats.some(function (c) { return String(c.nombre).toLowerCase() === String(val).toLowerCase(); })) {
      // Si se editó una categoría custom que existe en otra lista o histórica, mantenerla visible
      if (selectedCat && getCategorias().some(function (c) { return c.nombre === selectedCat; })) {
        val = selectedCat;
      } else {
        val = cats[0] ? cats[0].nombre : 'Otros';
      }
    }
    hid.value = val;

    var html = cats.map(function (c) {
      return '<button type="button" class="chip-btn ' + (String(c.nombre).toLowerCase() === String(val).toLowerCase() ? 'active' : '') + '" data-val="' + U.escapeHtml(c.nombre) + '">' +
        (c.icono ? U.escapeHtml(c.icono) + ' ' : '') + U.escapeHtml(c.nombre) + '</button>';
    }).join('');
    html += '<button type="button" class="chip-btn chip-btn-add" data-gas-inline="new-cat">+ Nueva</button>';
    box.innerHTML = html;
  }

  /* =========================================
     RENDERIZADO PRINCIPAL (3 SUB-PESTAÑAS)
     ========================================= */
  function renderBreakdownBars(containerId, mapByCurr, currencies) {
    var box = U.byId(containerId);
    if (!box) return;
    var htmlParts = [];
    currencies.forEach(function (cur) {
      var map = mapByCurr[cur] || {};
      var keys = Object.keys(map).sort(function (a, b) { return map[b] - map[a]; });
      if (!keys.length) return;
      var total = keys.reduce(function (acc, k) { return acc + (Number(map[k]) || 0); }, 0);
      if (currencies.length > 1) {
        htmlParts.push('<div class="gastos-curr-title">' + cur + '</div>');
      }
      keys.forEach(function (k) {
        var pct = total > 0 ? Math.round((map[k] / total) * 100) : 0;
        htmlParts.push(
          '<div class="breakdown-row">' +
            '<div class="breakdown-head"><span>' + U.escapeHtml(k) + '</span><span>' + U.formatCurrency(map[k], cur) + ' (' + pct + '%)</span></div>' +
            '<div class="breakdown-bar-bg"><div class="breakdown-bar-fill" style="width:' + pct + '%"></div></div>' +
          '</div>'
        );
      });
    });
    box.innerHTML = htmlParts.join('') || '<div class="text-muted">Sin egresos en este mes.</div>';
  }

  function renderAccountFilterOptions() {
    var sel = U.byId('gastosAccountFilter');
    if (!sel) return;
    var cuentas = getCuentas();
    var html = '<option value="">Todas las cuentas</option>';
    cuentas.forEach(function (c) {
      html += '<option value="' + U.escapeHtml(c.id) + '">' + (ACCOUNT_ICONS[c.tipo] || '💼') + ' ' + U.escapeHtml(c.nombre) + '</option>';
    });
    sel.innerHTML = html;
    sel.value = activeAccountFilter;
  }

  function renderMovimientos(analysis) {
    var currencies = getActiveCurrencies(analysis);
    U.byId('gastosQuickStrip').innerHTML = currencies.map(function (cur) {
      var ing = analysis.ingresos[cur] || 0;
      var egr = analysis.egresos[cur] || 0;
      var bal = analysis.balance[cur] || 0;
      return (
        (currencies.length > 1 ? '<div class="gastos-curr-title" style="margin-bottom:0">' + cur + '</div>' : '') +
        '<div class="gastos-kpi-row">' +
          '<div class="gastos-kpi-pill"><div class="kpi-lbl">Ingresos</div><div class="kpi-val" style="color:var(--success)">' + U.formatCurrency(ing, cur) + '</div></div>' +
          '<div class="gastos-kpi-pill"><div class="kpi-lbl">Egresos</div><div class="kpi-val" style="color:var(--danger)">' + U.formatCurrency(egr, cur) + '</div></div>' +
          '<div class="gastos-kpi-pill"><div class="kpi-lbl">Balance</div><div class="kpi-val" style="color:' + (bal >= 0 ? 'var(--primary)' : 'var(--danger)') + '">' + U.formatCurrency(bal, cur) + '</div></div>' +
        '</div>'
      );
    }).join('');

    renderAccountFilterOptions();

    var filtered = analysis.monthItems.filter(function (g) {
      if (activeAccountFilter) {
        if (g.cuenta_id !== activeAccountFilter && g.cuenta_destino_id !== activeAccountFilter) return false;
      }
      var tipo = String(g.tipo || 'Gasto');
      if (activeFilter === 'vencimientos') return tipo === 'Vencimiento';
      if (activeFilter === 'gastos') return tipo === 'Gasto';
      if (activeFilter === 'ingresos') return tipo === 'Ingreso';
      if (activeFilter === 'tarjeta') return g.cuenta_id && isTarjetaCuenta(g.cuenta_id) && tipo !== 'PagoTarjeta';
      if (activeFilter === 'transferencias') return tipo === 'Transferencia';
      if (activeFilter === 'pagos_tarjeta') return tipo === 'PagoTarjeta';
      if (activeFilter === 'pendientes') return g.estado !== 'pagado' && tipo !== 'Transferencia' && tipo !== 'PagoTarjeta';
      return true;
    }).sort(function (a, b) {
      var da = getGastoDate(a);
      var db = getGastoDate(b);
      if (db !== da) return db.localeCompare(da);
      return String(b.actualizado_en || '').localeCompare(String(a.actualizado_en || ''));
    });

    var grid = U.byId('gastosListGrid');
    if (!filtered.length) {
      grid.innerHTML = '<div class="card empty-state">No hay movimientos para este filtro.</div>';
      return;
    }

    grid.innerHTML = filtered.map(function (g) {
      var tipo = String(g.tipo || 'Gasto');
      var isPaid = g.estado === 'pagado';
      var isIngreso = tipo === 'Ingreso';
      var isTransf = tipo === 'Transferencia';
      var isPagoTc = tipo === 'PagoTarjeta';
      var onCard = Boolean(g.cuenta_id && isTarjetaCuenta(g.cuenta_id) && !isPagoTc);
      var d = !isPaid && !isIngreso && !isTransf && !isPagoTc && !onCard && g.fecha_vencimiento ? U.daysUntil(g.fecha_vencimiento) : null;
      var overdue = d !== null && d < 0;

      var cta = getCuentaById(g.cuenta_id);
      var ctaDest = getCuentaById(g.cuenta_destino_id);
      var fechaStr = getGastoDate(g) ? U.formatDateEs(getGastoDate(g)) : '';
      var metaParts = [];
      if (isTransf) {
        metaParts.push((cta ? cta.nombre : '?') + ' → ' + (ctaDest ? ctaDest.nombre : '?'));
        if (g.tipo_cambio > 0) metaParts.push('TC ' + g.tipo_cambio);
      } else if (isPagoTc) {
        metaParts.push((cta ? cta.nombre : '?') + ' → ' + (ctaDest ? ctaDest.nombre : 'Tarjeta'));
      } else {
        metaParts.push(g.categoria || 'Otros');
        if (cta) metaParts.push((ACCOUNT_ICONS[cta.tipo] || '') + ' ' + cta.nombre);
      }
      if (fechaStr) metaParts.push(fechaStr);
      if (g.pagado_por && !isTransf) metaParts.push(getUserLabel(g.pagado_por));

      var amountHtml = '';
      if (isIngreso) {
        amountHtml = '<div class="gasto-amount income">+ ' + U.formatCurrency(g.monto, g.moneda) + '</div>';
      } else if (isTransf) {
        var destTxt = (cta && ctaDest && cta.moneda !== ctaDest.moneda && g.monto_destino > 0)
          ? ' → ' + U.formatCurrency(g.monto_destino, ctaDest.moneda)
          : '';
        amountHtml = '<div class="gasto-amount transfer">⇄ ' + U.formatCurrency(g.monto, g.moneda) + destTxt + '</div>';
      } else if (isPagoTc) {
        amountHtml = '<div class="gasto-amount cardpay">💳 ' + U.formatCurrency(g.monto, g.moneda) + '</div>';
      } else {
        amountHtml = '<div class="gasto-amount">− ' + U.formatCurrency(g.monto, g.moneda) + '</div>';
      }

      var badges = [];
      if (isTransf) {
        badges.push('<span class="badge badge-teal">Transferencia</span>');
      } else if (isPagoTc) {
        badges.push('<span class="badge badge-purple">Pago tarjeta</span>');
      } else if (isIngreso) {
        badges.push('<span class="badge ' + (isPaid ? 'badge-taken' : 'badge-warning') + '">' + (isPaid ? 'Cobrado' : 'Pendiente') + '</span>');
      } else if (onCard && !isPaid) {
        badges.push('<span class="badge badge-purple">En resumen</span>');
      } else {
        badges.push('<span class="badge ' + (isPaid ? 'badge-taken' : overdue ? 'badge-skipped' : 'badge-warning') + '">' + (isPaid ? 'Pagado' : overdue ? 'Vencido' : 'Pendiente') + '</span>');
      }
      if (g.cuotas_total > 1) {
        badges.push('<span class="badge badge-pending">Cuota ' + g.cuota_actual + '/' + g.cuotas_total + '</span>');
      }
      if (String(g.notas || '').indexOf('[cargo-resumen]') !== -1) {
        badges.push('<span class="badge badge-warning">Cargo resumen</span>');
      }

      var typeCls = isIngreso ? 'tipo-ingreso' : isTransf ? 'tipo-transferencia' : isPagoTc ? 'tipo-pagotarjeta' : (tipo === 'Vencimiento' ? 'tipo-vencimiento' : '');
      var canToggle = !isTransf && !isPagoTc && !(onCard && g.tarjeta_pago_id);
      var canEdit = !isPagoTc;

      return (
        '<div class="gasto-card-compact ' + typeCls + (overdue ? ' is-overdue' : '') + '">' +
          '<div class="gasto-row-top">' +
            '<div class="gasto-row-main">' +
              '<div class="gasto-title">' + U.escapeHtml(g.concepto) + '</div>' +
              '<div class="gasto-meta">' + U.escapeHtml(metaParts.join(' · ')) + '</div>' +
            '</div>' +
            '<div class="gasto-row-right">' + amountHtml + '</div>' +
          '</div>' +
          '<div class="gasto-row-bottom">' +
            '<div class="gasto-badges">' + badges.join('') + '</div>' +
            '<div class="gasto-actions">' +
              (canToggle ? '<button type="button" class="gasto-icon-btn ' + (isPaid ? '' : 'success') + '" data-gasto-action="toggle" data-id="' + U.escapeHtml(g.id) + '" data-state="' + (isPaid ? 'pendiente' : 'pagado') + '" title="' + (isPaid ? 'Marcar pendiente' : 'Marcar pagado') + '">' + (isPaid ? '↩' : '✓') + '</button>' : '') +
              (g.recurrente ? '<button type="button" class="gasto-icon-btn" data-gasto-action="repeat-next" data-id="' + U.escapeHtml(g.id) + '" title="Repetir mes próximo">🔁</button>' : '') +
              (g.archivo_id ? '<button type="button" class="gasto-icon-btn" data-gasto-action="view-file" data-file-id="' + U.escapeHtml(g.archivo_id) + '" data-file-name="' + U.escapeHtml(g.archivo_nombre || g.concepto) + '" title="Ver comprobante">📎</button>' : '') +
              (canEdit ? '<button type="button" class="gasto-icon-btn" data-gasto-action="edit" data-id="' + U.escapeHtml(g.id) + '" title="Editar">✏️</button>' : '') +
              '<button type="button" class="gasto-icon-btn danger" data-gasto-action="delete" data-id="' + U.escapeHtml(g.id) + '" title="Eliminar">×</button>' +
            '</div>' +
          '</div>' +
        '</div>'
      );
    }).join('');
  }

  function renderCuentasYTablas() {
    var cajas = getCajas();
    var tarjetas = getTarjetas();

    var totals = { ARS: 0, USD: 0 };
    var cajasHtml = cajas.map(function (c) {
      var bal = computeAccountBalance(c);
      var cur = String(c.moneda || 'ARS').toUpperCase() === 'USD' ? 'USD' : 'ARS';
      totals[cur] = round2(totals[cur] + bal);
      return (
        '<div class="cuenta-card" style="border-left-color:' + U.escapeHtml(c.color || '#0284c7') + '">' +
          '<div class="cuenta-head">' +
            '<div>' +
              '<div class="cuenta-name">' + (ACCOUNT_ICONS[c.tipo] || '💼') + ' ' + U.escapeHtml(c.nombre) + '</div>' +
              '<div class="cuenta-type">' + U.escapeHtml(ACCOUNT_LABELS[c.tipo] || c.tipo) + ' · ' + cur + '</div>' +
            '</div>' +
            '<div class="cuenta-balance ' + (bal < 0 ? 'negative' : bal > 0 ? 'positive' : '') + '">' + U.formatCurrency(bal, cur) + '</div>' +
          '</div>' +
          '<div class="cuenta-actions">' +
            '<button type="button" class="btn btn-xs btn-primary-soft" data-gasto-action="quick-transf" data-id="' + U.escapeHtml(c.id) + '">⇄ Transferir</button>' +
            '<button type="button" class="btn btn-xs btn-outline" data-gasto-action="filter-cta" data-id="' + U.escapeHtml(c.id) + '">Ver mov.</button>' +
            '<button type="button" class="btn btn-xs btn-outline" data-gasto-action="edit-cta" data-id="' + U.escapeHtml(c.id) + '">✏️</button>' +
            '<button type="button" class="btn btn-xs btn-danger-soft" data-gasto-action="delete-cta" data-id="' + U.escapeHtml(c.id) + '">×</button>' +
          '</div>' +
        '</div>'
      );
    }).join('');

    var totalCardsHtml = '<div class="stat-card"><div class="stat-value" style="font-size:1.05rem">' + U.formatCurrency(totals.ARS, 'ARS') + '</div><div class="stat-label">Total en cajas ARS</div></div>';
    if (totals.USD !== 0 || cajas.some(function (c) { return String(c.moneda || '').toUpperCase() === 'USD'; })) {
      totalCardsHtml += '<div class="stat-card"><div class="stat-value" style="font-size:1.05rem">' + U.formatCurrency(totals.USD, 'USD') + '</div><div class="stat-label">Total en cajas USD</div></div>';
    }
    var pendingArs = 0, pendingUsd = 0;
    tarjetas.forEach(function (t) {
      var p = computeCardPending(t.id);
      pendingArs = round2(pendingArs + p.byCurrency.ARS);
      pendingUsd = round2(pendingUsd + p.byCurrency.USD);
    });
    totalCardsHtml += '<div class="stat-card"><div class="stat-value" style="font-size:1.05rem;color:var(--purple)">' +
      U.formatCurrency(pendingArs, 'ARS') + (pendingUsd > 0 ? '<div style="font-size:0.78rem">' + U.formatCurrency(pendingUsd, 'USD') + '</div>' : '') +
      '</div><div class="stat-label">Pendiente tarjetas</div></div>';

    U.byId('gastosCuentasTotals').innerHTML = totalCardsHtml;
    U.byId('gastosCuentasGrid').innerHTML = cajasHtml || '<div class="card empty-state">Agregá tus cajas (Efectivo, Banco, Billetera) con "+ Cuenta".</div>';

    var tarjetasHtml = tarjetas.map(function (t) {
      var pend = computeCardPending(t.id);
      var metaParts = ['Multimoneda (ARS/USD)'];
      if (t.dia_cierre) metaParts.push('Cierre día ' + t.dia_cierre);
      if (t.dia_vencimiento) metaParts.push('Vence día ' + t.dia_vencimiento);
      return (
        '<div class="tarjeta-card" style="border-left-color:' + U.escapeHtml(t.color || '#7c3aed') + '">' +
          '<div class="cuenta-head">' +
            '<div>' +
              '<div class="cuenta-name">💳 ' + U.escapeHtml(t.nombre) + '</div>' +
              '<div class="cuenta-type">' + U.escapeHtml(metaParts.join(' · ')) + '</div>' +
            '</div>' +
            '<div class="tarjeta-pending-box">' +
              '<div class="cuenta-balance" style="color:' + (pend.count > 0 ? 'var(--purple)' : 'var(--success)') + '">' + U.formatCurrency(pend.byCurrency.ARS, 'ARS') + '</div>' +
              (pend.byCurrency.USD > 0 ? '<div style="font-size:0.82rem;font-weight:800;color:var(--purple)">' + U.formatCurrency(pend.byCurrency.USD, 'USD') + '</div>' : '') +
              '<div class="text-muted" style="font-size:0.72rem">' + pend.count + ' consumo' + (pend.count === 1 ? '' : 's') + ' pend.</div>' +
            '</div>' +
          '</div>' +
          '<div class="cuenta-actions">' +
            '<button type="button" class="btn btn-xs btn-primary" data-gasto-action="pay-card" data-id="' + U.escapeHtml(t.id) + '" ' + (pend.count === 0 ? 'disabled' : '') + '>💳 Pagar tarjeta</button>' +
            '<button type="button" class="btn btn-xs btn-primary-soft" data-gasto-action="add-card-gasto" data-id="' + U.escapeHtml(t.id) + '">+ Consumo</button>' +
            '<button type="button" class="btn btn-xs btn-outline" data-gasto-action="filter-cta" data-id="' + U.escapeHtml(t.id) + '">Ver</button>' +
            '<button type="button" class="btn btn-xs btn-outline" data-gasto-action="edit-cta" data-id="' + U.escapeHtml(t.id) + '">✏️</button>' +
            '<button type="button" class="btn btn-xs btn-danger-soft" data-gasto-action="delete-cta" data-id="' + U.escapeHtml(t.id) + '">×</button>' +
          '</div>' +
        '</div>'
      );
    }).join('');

    U.byId('gastosTarjetasGrid').innerHTML = tarjetasHtml || '<div class="card empty-state">Todavía no cargaste tarjetas de crédito. Usá "+ Tarjeta".</div>';
  }

  function renderResumen(analysis) {
    var currencies = getActiveCurrencies(analysis);
    U.byId('gastosStatsGrid').innerHTML = currencies.map(function (cur) {
      var ing = analysis.ingresos[cur] || 0;
      var egr = analysis.egresos[cur] || 0;
      var pend = analysis.pendiente[cur] || 0;
      var bal = analysis.balance[cur] || 0;
      return (
        '<div>' +
          (currencies.length > 1 ? '<div class="gastos-curr-title">' + cur + '</div>' : '') +
          '<div class="stats-grid">' +
            '<div class="stat-card"><div class="stat-value" style="font-size:1rem;color:var(--success)">' + U.formatCurrency(ing, cur) + '</div><div class="stat-label">Ingresos</div></div>' +
            '<div class="stat-card"><div class="stat-value" style="font-size:1rem;color:var(--danger)">' + U.formatCurrency(egr, cur) + '</div><div class="stat-label">Egresos</div></div>' +
            '<div class="stat-card"><div class="stat-value" style="font-size:1rem;color:' + (bal >= 0 ? 'var(--primary)' : 'var(--danger)') + '">' + U.formatCurrency(bal, cur) + '</div><div class="stat-label">Balance</div></div>' +
            '<div class="stat-card"><div class="stat-value" style="font-size:1rem;color:var(--warning)">' + U.formatCurrency(pend, cur) + '</div><div class="stat-label">Pendiente</div></div>' +
          '</div>' +
        '</div>'
      );
    }).join('');

    renderBreakdownBars('gastosBreakdownBox', analysis.byCat, currencies);
    renderBreakdownBars('gastosByUserBox', analysis.byUser, currencies);
    renderBreakdownBars('gastosByAccountBox', analysis.byAccount, currencies);

    var cats = getCategorias();
    U.byId('gastosCategoriasManageBox').innerHTML = '<div class="cat-manage-list">' +
      cats.map(function (c) {
        return '<span class="cat-manage-chip">' + (c.icono ? U.escapeHtml(c.icono) + ' ' : '') + U.escapeHtml(c.nombre) +
          '<button type="button" data-gasto-action="delete-cat" data-id="' + U.escapeHtml(c.id) + '" title="Quitar categoría">&times;</button></span>';
      }).join('') +
      '</div>';
  }

  function render() {
    var dObj = U.fromISO(currentMonth + '-01');
    U.byId('gastosMonthLabel').textContent = dObj.toLocaleDateString('es-AR', { month: 'long', year: 'numeric' });

    document.querySelectorAll('[data-gastos-tab]').forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.gastosTab === activeSubTab);
    });
    U.byId('gastosMonthBar').classList.toggle('hidden', activeSubTab === 'cuentas');
    U.byId('gastos-panel-movimientos').classList.toggle('hidden', activeSubTab !== 'movimientos');
    U.byId('gastos-panel-cuentas').classList.toggle('hidden', activeSubTab !== 'cuentas');
    U.byId('gastos-panel-resumen').classList.toggle('hidden', activeSubTab !== 'resumen');

    var analysis = computeMonthAnalysis(currentMonth);
    if (activeSubTab === 'movimientos') renderMovimientos(analysis);
    else if (activeSubTab === 'cuentas') renderCuentasYTablas();
    else renderResumen(analysis);
  }

  /* =========================================
     MODAL: MOVIMIENTO (GASTO / VENC / ING / TRANSF)
     ========================================= */
  function updateCuotasPreview() {
    var tipo = U.byId('gasTipo').value;
    var ctaId = U.byId('gasCuentaId').value;
    var isNew = !U.byId('gasId').value;
    var showCuotas = isNew && tipo === 'Gasto' && isTarjetaCuenta(ctaId);
    U.byId('gasCuotasWrap').classList.toggle('hidden', !showCuotas);
    if (!showCuotas) return;

    var rawCuotas = U.byId('gasCuotas').value;
    var n = rawCuotas === 'custom' ? Math.max(2, Number(U.byId('gasCuotasCustom').value) || 2) : Math.max(1, Number(rawCuotas) || 1);
    U.byId('gasCuotasCustom').classList.toggle('hidden', rawCuotas !== 'custom');
    U.byId('gasCuotasExtraWrap').classList.toggle('hidden', n <= 1 && rawCuotas !== 'custom');

    var prev = U.byId('gasCuotasPreview');
    if (n <= 1) {
      prev.classList.add('hidden');
      U.byId('gasMontoLabel').textContent = 'Monto *';
      return;
    }
    var monto = Number(U.byId('gasMonto').value) || 0;
    var modo = U.byId('gasCuotasModo').value || 'total';
    var moneda = U.byId('gasMoneda').value || 'ARS';
    var valCuota = modo === 'total' ? round2(monto / n) : round2(monto);
    var total = modo === 'total' ? round2(monto) : round2(monto * n);
    U.byId('gasMontoLabel').textContent = modo === 'total' ? 'Monto total *' : 'Valor por cuota *';
    prev.textContent = n + ' cuotas de ' + U.formatCurrency(valCuota, moneda) + ' (Total: ' + U.formatCurrency(total, moneda) + ')';
    prev.classList.remove('hidden');
  }

  function updateTransferFx(source) {
    var tipo = U.byId('gasTipo').value;
    var fxWrap = U.byId('gasFxWrap');
    if (tipo !== 'Transferencia') {
      fxWrap.classList.add('hidden');
      return;
    }
    var srcCta = getCuentaById(U.byId('gasCuentaId').value);
    var dstCta = getCuentaById(U.byId('gasCuentaDestinoId').value);
    if (!srcCta || !dstCta || srcCta.moneda === dstCta.moneda) {
      fxWrap.classList.add('hidden');
      return;
    }
    fxWrap.classList.remove('hidden');
    var srcCur = srcCta.moneda || 'ARS';
    var dstCur = dstCta.moneda || 'ARS';
    U.byId('gasMontoDestinoLabel').textContent = 'Monto destino (' + dstCur + ')';

    var monto = Number(U.byId('gasMonto').value) || 0;
    var tc = Number(U.byId('gasTipoCambio').value) || 0;
    var dest = Number(U.byId('gasMontoDestino').value) || 0;
    if (source === 'tc' || source === 'monto') {
      if (source === 'tc') fxLastEdited = 'tc';
      if (tc > 0 && monto > 0 && fxLastEdited === 'tc') {
        dest = srcCur === 'USD' && dstCur === 'ARS' ? round2(monto * tc) : round2(monto / tc);
        U.byId('gasMontoDestino').value = dest;
      } else if (dest > 0 && monto > 0 && fxLastEdited === 'dest') {
        tc = srcCur === 'USD' && dstCur === 'ARS' ? round2(dest / monto) : round2(monto / dest);
        U.byId('gasTipoCambio').value = tc;
      }
    } else if (source === 'dest') {
      fxLastEdited = 'dest';
      if (dest > 0 && monto > 0) {
        tc = srcCur === 'USD' && dstCur === 'ARS' ? round2(dest / monto) : round2(monto / dest);
        U.byId('gasTipoCambio').value = tc;
      }
    }
    U.byId('gasFxHint').textContent = 'Convertir de ' + srcCur + ' a ' + dstCur + ' usando tipo de cambio 1 USD = ARS.';
  }

  function syncGastoModalUI() {
    var tipo = U.byId('gasTipo').value || 'Gasto';
    var isTransf = tipo === 'Transferencia';
    var isIngreso = tipo === 'Ingreso';
    var cta = getCuentaById(U.byId('gasCuentaId').value);
    var onCard = Boolean(cta && String(cta.tipo || '').toLowerCase() === 'tarjeta');

    setChipActive('gasTipoChips', tipo);
    U.byId('gasCuentaLabel').textContent = isTransf ? 'Cuenta origen' : (isIngreso ? 'Cuenta donde ingresa' : 'Cuenta / Tarjeta');
    U.byId('gasCuentaDestinoWrap').classList.toggle('hidden', !isTransf);
    U.byId('gasCategoriaWrap').classList.toggle('hidden', isTransf);
    U.byId('gasRecurrenteWrap').classList.toggle('hidden', isTransf || onCard);
    U.byId('gasEstadoWrap').classList.toggle('hidden', isTransf);
    U.byId('gasPagadoPorLabel').textContent = isIngreso ? 'Quién recibió / cargó' : (isTransf ? 'Quién realizó la transferencia' : 'Quién realizó el pago');
    U.byId('gasFechaLabel').textContent = tipo === 'Vencimiento' ? 'Fecha vencimiento' : 'Fecha';
    U.byId('gasConcepto').required = !isTransf;
    U.byId('gasConceptoLabel').textContent = isTransf ? 'Concepto (opcional)' : 'Concepto *';
    U.byId('gasConcepto').placeholder = isTransf ? 'Auto: Transferencia Origen → Destino' : 'Ej: Luz, Supermercado, Seguro auto';

    if (isTransf) {
      renderAccountChips('gasCuentaDestinoChips', 'gasCuentaDestinoId', U.byId('gasCuentaDestinoId').value, {
        onlyCajas: true, excludeId: U.byId('gasCuentaId').value, showBalance: true
      });
    }

    // Moneda: fija por cuenta si es caja; selector táctil si es tarjeta o sin cuenta
    var showMoneda = !cta || onCard;
    if (cta && !onCard) {
      U.byId('gasMoneda').value = cta.moneda || 'ARS';
    }
    U.byId('gasMonedaWrap').classList.toggle('hidden', !showMoneda);
    setChipActive('gasMonedaChips', U.byId('gasMoneda').value || 'ARS');

    // Estado: en tarjeta siempre pendiente hasta pagar el resumen
    var estChips = U.byId('gasEstadoChips');
    var cardHint = U.byId('gasCardPendingHint');
    if (onCard && !U.byId('gasId').value) {
      U.byId('gasEstado').value = 'pendiente';
      estChips.classList.add('hidden');
      cardHint.classList.remove('hidden');
    } else if (onCard && U.byId('gasEstado').value !== 'pagado') {
      estChips.classList.add('hidden');
      cardHint.classList.remove('hidden');
    } else {
      estChips.classList.remove('hidden');
      cardHint.classList.add('hidden');
      var btns = estChips.querySelectorAll('.chip-btn');
      if (btns[0]) btns[0].textContent = isIngreso ? '✓ Cobrado' : '✓ Pagado';
      setChipActive('gasEstadoChips', U.byId('gasEstado').value || 'pagado');
    }

    if (!isTransf) {
      renderCategoryChips(U.byId('gasCategoria').value, tipo);
    }
    updateCuotasPreview();
    updateTransferFx('monto');
  }

  function openGastoModal(id, preset) {
    preset = preset || {};
    pendingGastoFile = null;
    U.byId('gastoForm').reset();
    U.byId('gasFileHint').textContent = 'Opcional: factura o comprobante (foto o PDF).';
    U.byId('gasNewCatBar').classList.add('hidden');
    U.byId('gasNewCatInput').value = '';
    U.byId('gasCuotas').value = '1';
    U.byId('gasCuotasModo').value = 'total';
    setChipActive('gasCuotasChips', '1');
    setChipActive('gasCuotasModoChips', 'total');
    U.byId('gasTipoCambio').value = '';
    U.byId('gasMontoDestino').value = '';
    fxLastEdited = 'tc';

    if (id) {
      var g = getGastos().find(function (x) { return x.id === id; });
      if (!g) return;
      U.byId('gastoModalTitle').textContent = 'Editar Movimiento';
      U.byId('gasId').value = g.id;
      U.byId('gasTipo').value = g.tipo || 'Gasto';
      U.byId('gasConcepto').value = g.concepto || '';
      U.byId('gasCategoria').value = g.categoria || 'Hogar';
      U.byId('gasMonto').value = g.monto;
      U.byId('gasMoneda').value = g.moneda || 'ARS';
      U.byId('gasFechaVenc').value = g.fecha_vencimiento || g.fecha_pago || U.getTodayISO();
      U.byId('gasEstado').value = g.estado || 'pagado';
      U.byId('gasRecurrente').checked = Boolean(g.recurrente);
      U.byId('gasNotas').value = g.notas || '';
      U.byId('gasTipoCambio').value = g.tipo_cambio > 0 ? g.tipo_cambio : '';
      U.byId('gasMontoDestino').value = g.monto_destino > 0 ? g.monto_destino : '';
      renderAccountChips('gasCuentaChips', 'gasCuentaId', g.cuenta_id, {
        onlyCajas: g.tipo === 'Transferencia', showAddBtn: true, allowEmpty: true
      });
      U.byId('gasCuentaDestinoId').value = g.cuenta_destino_id || '';
      renderUserChips('gasPagadoPorChips', 'gasPagadoPor', g.pagado_por || getMyEmail());
    } else {
      U.byId('gastoModalTitle').textContent = 'Nuevo Movimiento';
      U.byId('gasId').value = '';
      var initTipo = preset.tipo || 'Gasto';
      U.byId('gasTipo').value = initTipo;
      U.byId('gasFechaVenc').value = U.getTodayISO();
      U.byId('gasEstado').value = initTipo === 'Vencimiento' ? 'pendiente' : 'pagado';
      U.byId('gasMoneda').value = 'ARS';
      U.byId('gasCategoria').value = initTipo === 'Ingreso' ? 'Sueldo' : 'Hogar';
      var defaultCta = preset.cuenta_id || (getCajas()[0] ? getCajas()[0].id : (getCuentas()[0] ? getCuentas()[0].id : ''));
      renderAccountChips('gasCuentaChips', 'gasCuentaId', defaultCta, {
        onlyCajas: initTipo === 'Transferencia', showAddBtn: true, allowEmpty: false
      });
      U.byId('gasCuentaDestinoId').value = preset.cuenta_destino_id || '';
      renderUserChips('gasPagadoPorChips', 'gasPagadoPor', getMyEmail());
    }
    syncGastoModalUI();
    UI.openModal('gastoModal');
  }

  /* =========================================
     MODAL: CUENTA / TARJETA
     ========================================= */
  function syncCuentaModalUI() {
    var tipo = U.byId('ctaTipo').value || 'efectivo';
    var isCard = tipo === 'tarjeta';
    setChipActive('ctaTipoChips', tipo);
    setChipActive('ctaMonedaChips', U.byId('ctaMoneda').value || 'ARS');
    U.byId('ctaMonedaWrap').classList.toggle('hidden', isCard);
    U.byId('ctaSaldoWrap').classList.toggle('hidden', isCard);
    U.byId('ctaCierreWrap').classList.toggle('hidden', !isCard);
    U.byId('ctaVencWrap').classList.toggle('hidden', !isCard);
    U.byId('ctaColorChips').querySelectorAll('.color-swatch').forEach(function (sw) {
      sw.classList.toggle('active', sw.dataset.val === U.byId('ctaColor').value);
    });
  }

  function openCuentaModal(id, defaultTipo) {
    U.byId('cuentaForm').reset();
    if (id) {
      var c = getCuentaById(id);
      if (!c) return;
      U.byId('cuentaModalTitle').textContent = c.tipo === 'tarjeta' ? 'Editar Tarjeta' : 'Editar Cuenta';
      U.byId('ctaId').value = c.id;
      U.byId('ctaTipo').value = c.tipo || 'efectivo';
      U.byId('ctaNombre').value = c.nombre || '';
      U.byId('ctaMoneda').value = c.moneda || 'ARS';
      U.byId('ctaSaldoInicial').value = Number(c.saldo_inicial) || 0;
      U.byId('ctaDiaCierre').value = c.dia_cierre || '';
      U.byId('ctaDiaVenc').value = c.dia_vencimiento || '';
      U.byId('ctaColor').value = c.color || '#0284c7';
      U.byId('ctaNotas').value = c.notas || '';
    } else {
      var t = defaultTipo || 'efectivo';
      U.byId('cuentaModalTitle').textContent = t === 'tarjeta' ? 'Nueva Tarjeta' : 'Nueva Cuenta';
      U.byId('ctaId').value = '';
      U.byId('ctaTipo').value = t;
      U.byId('ctaMoneda').value = 'ARS';
      U.byId('ctaSaldoInicial').value = '0';
      U.byId('ctaColor').value = t === 'tarjeta' ? '#7c3aed' : '#0284c7';
    }
    syncCuentaModalUI();
    UI.openModal('cuentaModal');
  }

  /* =========================================
     MODAL: PAGAR TARJETA
     ========================================= */
  function recalcPagarTarjetaTotals() {
    var checks = U.byId('ptItemsList').querySelectorAll('input[type="checkbox"]:checked');
    var sumArs = 0, sumUsd = 0;
    checks.forEach(function (chk) {
      var m = Number(chk.dataset.monto) || 0;
      if (String(chk.dataset.moneda || 'ARS').toUpperCase() === 'USD') sumUsd = round2(sumUsd + m);
      else sumArs = round2(sumArs + m);
    });

    var subParts = [];
    if (sumArs > 0 || (sumArs === 0 && sumUsd === 0)) subParts.push(U.formatCurrency(sumArs, 'ARS'));
    if (sumUsd > 0) subParts.push(U.formatCurrency(sumUsd, 'USD'));
    U.byId('ptSubtotalBox').textContent = 'Consumos seleccionados (' + checks.length + '): ' + subParts.join(' + ');

    var payCta = getCuentaById(U.byId('ptCuentaPagoId').value);
    var payCur = (payCta && payCta.moneda) ? String(payCta.moneda).toUpperCase() : 'ARS';
    var needsFx = (payCur === 'ARS' && sumUsd > 0) || (payCur === 'USD' && sumArs > 0);
    U.byId('ptFxWrap').classList.toggle('hidden', !needsFx);

    var tc = Number(U.byId('ptTipoCambio').value) || 0;
    var converted = 0;
    if (payCur === 'ARS') {
      converted = sumArs + (sumUsd > 0 && tc > 0 ? round2(sumUsd * tc) : 0);
      U.byId('ptFxPreview').textContent = sumUsd > 0
        ? (tc > 0 ? U.formatCurrency(sumUsd, 'USD') + ' × ' + tc + ' = ' + U.formatCurrency(sumUsd * tc, 'ARS') : 'Ingresá el tipo de cambio para sumar los consumos en USD.')
        : '';
    } else {
      converted = sumUsd + (sumArs > 0 && tc > 0 ? round2(sumArs / tc) : 0);
      U.byId('ptFxPreview').textContent = sumArs > 0
        ? (tc > 0 ? U.formatCurrency(sumArs, 'ARS') + ' ÷ ' + tc + ' = ' + U.formatCurrency(sumArs / tc, 'USD') : 'Ingresá el tipo de cambio para convertir los consumos en ARS.')
        : '';
    }

    var imp = Number(U.byId('ptImpuestos').value) || 0;
    var int = Number(U.byId('ptIntereses').value) || 0;
    var total = round2(converted + imp + int);
    U.byId('ptGrandTotalBox').textContent = U.formatCurrency(total, payCur);
    return { total: total, payCur: payCur, tc: tc, imp: imp, int: int, needsFx: needsFx };
  }

  function openPagarTarjetaModal(tarjetaId) {
    var card = getCuentaById(tarjetaId);
    if (!card) return;
    var cajas = getCajas();
    if (!cajas.length) {
      UI.showToast('Primero creá una cuenta (Banco, Efectivo o Billetera) para pagar la tarjeta.');
      return;
    }
    var pend = computeCardPending(tarjetaId);
    if (!pend.items.length) {
      UI.showToast('Esta tarjeta no tiene consumos pendientes.');
      return;
    }

    pendingPtFile = null;
    U.byId('pagarTarjetaForm').reset();
    U.byId('ptTarjetaId').value = tarjetaId;
    U.byId('ptModalTitle').textContent = 'Pagar ' + card.nombre;
    U.byId('ptFechaPago').value = U.getTodayISO();
    U.byId('ptImpuestos').value = '0';
    U.byId('ptIntereses').value = '0';
    U.byId('ptFileHint').textContent = 'Opcional: comprobante del pago.';

    var listHtml = pend.items.map(function (it) {
      var m = getGastoMonth(it);
      var checked = !m || m <= currentMonth;
      var cuotaTxt = it.cuotas_total > 1 ? ' (' + it.cuota_actual + '/' + it.cuotas_total + ')' : '';
      return (
        '<label class="pt-item-row">' +
          '<input type="checkbox" value="' + U.escapeHtml(it.id) + '" data-monto="' + (Number(it.monto) || 0) + '" data-moneda="' + U.escapeHtml(it.moneda || 'ARS') + '" data-month="' + U.escapeHtml(m) + '" ' + (checked ? 'checked' : '') + ' />' +
          '<div class="pt-item-main">' +
            '<div style="font-weight:700">' + U.escapeHtml(it.concepto + cuotaTxt) + '</div>' +
            '<div class="text-muted" style="font-size:0.72rem">' + U.escapeHtml(U.formatDateEs(getGastoDate(it)) + ' · ' + (it.categoria || 'Otros')) + '</div>' +
          '</div>' +
          '<div class="pt-item-amt">' + U.formatCurrency(it.monto, it.moneda || 'ARS') + '</div>' +
        '</label>'
      );
    }).join('');
    U.byId('ptItemsList').innerHTML = listHtml;

    renderAccountChips('ptCuentaPagoChips', 'ptCuentaPagoId', cajas[0].id, { onlyCajas: true, showBalance: true });
    renderUserChips('ptPagadoPorChips', 'ptPagadoPor', getMyEmail());
    recalcPagarTarjetaTotals();
    UI.openModal('pagarTarjetaModal');
  }

  /* =========================================
     CREACIÓN RÁPIDA DE CATEGORÍAS
     ========================================= */
  function saveNewCategoria(inputEl, barEl, selectInGastoModal) {
    var nombre = String(inputEl.value || '').trim();
    if (!nombre) { UI.showToast('Escribí un nombre de categoría.'); return; }
    var tipo = selectInGastoModal && U.byId('gasTipo').value === 'Ingreso' ? 'ingreso' : 'egreso';
    var exists = getCategorias().find(function (c) { return String(c.nombre || '').toLowerCase() === nombre.toLowerCase(); });
    if (exists) {
      if (selectInGastoModal) {
        U.byId('gasCategoria').value = exists.nombre;
        renderCategoryChips(exists.nombre, U.byId('gasTipo').value);
      }
      inputEl.value = '';
      barEl.classList.add('hidden');
      UI.showToast('Categoría ya existente seleccionada.');
      return;
    }
    var payload = {
      id: U.uid('gcat'),
      nombre: nombre,
      tipo: tipo,
      icono: tipo === 'ingreso' ? '💰' : '🏷️',
      orden: 15
    };
    SYNC.mutate('gastos_saveCategoria', payload);
    inputEl.value = '';
    barEl.classList.add('hidden');
    if (selectInGastoModal) {
      U.byId('gasCategoria').value = nombre;
      renderCategoryChips(nombre, U.byId('gasTipo').value);
    }
    UI.showToast('Categoría "' + nombre + '" agregada');
  }

  /* =========================================
     EVENTOS
     ========================================= */
  function bindChipGroup(containerId, hiddenInputId, onSelect) {
    U.byId(containerId).addEventListener('click', function (e) {
      var btn = e.target.closest('.chip-btn');
      if (!btn || btn.classList.contains('chip-btn-add')) return;
      U.byId(hiddenInputId).value = btn.dataset.val;
      setChipActive(containerId, btn.dataset.val);
      if (onSelect) onSelect(btn.dataset.val);
    });
  }

  function bindEvents() {
    // Sub-pestañas
    document.querySelectorAll('[data-gastos-tab]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        activeSubTab = btn.dataset.gastosTab;
        render();
      });
    });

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
    U.byId('gastosAccountFilter').addEventListener('change', function (e) { activeAccountFilter = e.target.value; render(); });
    U.byId('btnGastosAdd').addEventListener('click', function () { openGastoModal(); });
    U.byId('btnAddCuenta').addEventListener('click', function () { returnToGastoModalAfterCuenta = false; openCuentaModal(null, 'efectivo'); });
    U.byId('btnAddTarjeta').addEventListener('click', function () { returnToGastoModalAfterCuenta = false; openCuentaModal(null, 'tarjeta'); });

    // Chips en modal Movimiento
    bindChipGroup('gasTipoChips', 'gasTipo', function (newTipo) {
      var ctaId = U.byId('gasCuentaId').value;
      renderAccountChips('gasCuentaChips', 'gasCuentaId', ctaId, {
        onlyCajas: newTipo === 'Transferencia', showAddBtn: true, allowEmpty: false
      });
      if (!U.byId('gasId').value) {
        U.byId('gasEstado').value = newTipo === 'Vencimiento' ? 'pendiente' : 'pagado';
      }
      syncGastoModalUI();
    });
    bindChipGroup('gasCuentaChips', 'gasCuentaId', function () { syncGastoModalUI(); });
    bindChipGroup('gasCuentaDestinoChips', 'gasCuentaDestinoId', function () { updateTransferFx('monto'); });
    bindChipGroup('gasMonedaChips', 'gasMoneda', function () { updateCuotasPreview(); });
    bindChipGroup('gasCuotasChips', 'gasCuotas', function () { updateCuotasPreview(); });
    bindChipGroup('gasCuotasModoChips', 'gasCuotasModo', function () { updateCuotasPreview(); });
    bindChipGroup('gasCategoriaChips', 'gasCategoria');
    bindChipGroup('gasPagadoPorChips', 'gasPagadoPor');
    bindChipGroup('gasEstadoChips', 'gasEstado');

    // Botones "+ Nueva" inline dentro de gasCuentaChips y gasCategoriaChips
    U.byId('gasCuentaChips').addEventListener('click', function (e) {
      if (e.target.closest('[data-gas-inline="new-cuenta"]')) {
        returnToGastoModalAfterCuenta = true;
        openCuentaModal(null, 'efectivo');
      }
    });
    U.byId('gasCategoriaChips').addEventListener('click', function (e) {
      if (e.target.closest('[data-gas-inline="new-cat"]')) {
        var bar = U.byId('gasNewCatBar');
        bar.classList.toggle('hidden');
        if (!bar.classList.contains('hidden')) U.byId('gasNewCatInput').focus();
      }
    });
    U.byId('btnGasNewCatSave').addEventListener('click', function () {
      saveNewCategoria(U.byId('gasNewCatInput'), U.byId('gasNewCatBar'), true);
    });
    U.byId('btnResumenAddCatToggle').addEventListener('click', function () {
      var bar = U.byId('resumenNewCatBar');
      bar.classList.toggle('hidden');
      if (!bar.classList.contains('hidden')) U.byId('resumenNewCatInput').focus();
    });
    U.byId('btnResumenNewCatSave').addEventListener('click', function () {
      saveNewCategoria(U.byId('resumenNewCatInput'), U.byId('resumenNewCatBar'), false);
    });

    U.byId('gasMonto').addEventListener('input', function () {
      updateCuotasPreview();
      updateTransferFx('monto');
    });
    U.byId('gasCuotasCustom').addEventListener('input', updateCuotasPreview);
    U.byId('gasTipoCambio').addEventListener('input', function () { updateTransferFx('tc'); });
    U.byId('gasMontoDestino').addEventListener('input', function () { updateTransferFx('dest'); });

    U.byId('gasFileInput').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) { pendingGastoFile = null; return; }
      U.prepareFileForUpload(f, 1600, 0.8).then(function (p) {
        pendingGastoFile = p;
        U.byId('gasFileHint').textContent = 'Listo: ' + p.name;
      }).catch(function (err) { UI.showToast(err.message); });
    });

    // Submit Movimiento
    U.byId('gastoForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var idVal = U.byId('gasId').value;
      var isNew = !idVal;
      var tipo = U.byId('gasTipo').value || 'Gasto';
      var cuentaId = U.byId('gasCuentaId').value;
      var cta = getCuentaById(cuentaId);
      var onCard = Boolean(cta && String(cta.tipo || '').toLowerCase() === 'tarjeta');
      var montoInput = Number(U.byId('gasMonto').value) || 0;
      if (montoInput <= 0) { UI.showToast('Ingresá un monto mayor a 0.'); return; }

      var fecha = U.byId('gasFechaVenc').value || U.getTodayISO();
      var pagadoPor = U.byId('gasPagadoPor').value || getMyEmail();
      var moneda = cta && !onCard ? (cta.moneda || 'ARS') : (U.byId('gasMoneda').value || 'ARS');
      var notas = U.byId('gasNotas').value.trim();

      if (tipo === 'Transferencia') {
        var destId = U.byId('gasCuentaDestinoId').value;
        var dstCta = getCuentaById(destId);
        if (!cuentaId || !destId || cuentaId === destId) {
          UI.showToast('Elegí una cuenta origen y una cuenta destino distintas.');
          return;
        }
        var diffCur = cta && dstCta && cta.moneda !== dstCta.moneda;
        var tc = diffCur ? (Number(U.byId('gasTipoCambio').value) || 0) : 0;
        var montoDest = diffCur ? (Number(U.byId('gasMontoDestino').value) || 0) : montoInput;
        if (diffCur && montoDest <= 0) {
          UI.showToast('Ingresá el tipo de cambio o el monto destino.');
          return;
        }
        var autoConcepto = U.byId('gasConcepto').value.trim() || ('Transferencia ' + (cta ? cta.nombre : '') + ' → ' + (dstCta ? dstCta.nombre : ''));
        var tPayload = {
          id: isNew ? U.uid('gas') : idVal,
          _isNew: isNew,
          tipo: 'Transferencia',
          concepto: autoConcepto,
          categoria: 'Transferencia',
          monto: montoInput,
          moneda: moneda,
          fecha_vencimiento: fecha,
          fecha_pago: fecha,
          pagado_por: pagadoPor,
          estado: 'pagado',
          recurrente: false,
          notas: notas,
          cuenta_id: cuentaId,
          cuenta_destino_id: destId,
          monto_destino: montoDest,
          tipo_cambio: tc,
          archivo: pendingGastoFile || null
        };
        UI.closeModal('gastoModal');
        SYNC.mutate('gastos_save', tPayload, pendingGastoFile ? { immediate: true } : undefined);
        pendingGastoFile = null;
        UI.showToast(isNew ? 'Transferencia registrada' : 'Actualizada');
        return;
      }

      var concepto = U.byId('gasConcepto').value.trim();
      if (!concepto) { UI.showToast('El concepto es obligatorio.'); return; }
      var categoria = U.byId('gasCategoria').value || 'Otros';

      // Compra en cuotas con tarjeta (solo al crear nuevo)
      var rawCuotas = U.byId('gasCuotas').value;
      var numCuotas = rawCuotas === 'custom' ? Math.max(2, Number(U.byId('gasCuotasCustom').value) || 2) : Math.max(1, Number(rawCuotas) || 1);
      if (isNew && tipo === 'Gasto' && onCard && numCuotas > 1) {
        var modo = U.byId('gasCuotasModo').value || 'total';
        var valCuota = modo === 'total' ? round2(montoInput / numCuotas) : round2(montoInput);
        var grupoId = U.uid('cuo');
        var items = [];
        for (var i = 0; i < numCuotas; i++) {
          items.push({
            id: U.uid('gas'),
            tipo: 'Gasto',
            concepto: concepto,
            categoria: categoria,
            monto: valCuota,
            moneda: moneda,
            fecha_vencimiento: addMonthsClamp(fecha, i),
            fecha_pago: '',
            pagado_por: pagadoPor,
            estado: 'pendiente',
            cuenta_id: cuentaId,
            cuota_actual: i + 1,
            cuotas_total: numCuotas,
            grupo_cuotas_id: grupoId,
            notas: notas
          });
        }
        var cPayload = {
          id: items[0].id,
          _isNew: true,
          concepto: concepto,
          categoria: categoria,
          moneda: moneda,
          cuenta_id: cuentaId,
          pagado_por: pagadoPor,
          notas: notas,
          grupo_cuotas_id: grupoId,
          cuotas_items: items,
          archivo: pendingGastoFile || null
        };
        UI.closeModal('gastoModal');
        SYNC.mutate('gastos_save', cPayload, pendingGastoFile ? { immediate: true } : undefined);
        pendingGastoFile = null;
        UI.showToast(numCuotas + ' cuotas generadas');
        return;
      }

      var hasFile = Boolean(pendingGastoFile);
      var payload = {
        id: isNew ? U.uid('gas') : idVal,
        _isNew: isNew,
        tipo: tipo,
        concepto: concepto,
        categoria: categoria,
        monto: montoInput,
        moneda: moneda,
        fecha_vencimiento: fecha,
        estado: (onCard && isNew) ? 'pendiente' : (U.byId('gasEstado').value || 'pagado'),
        pagado_por: pagadoPor,
        cuenta_id: cuentaId,
        recurrente: onCard ? false : U.byId('gasRecurrente').checked,
        notas: notas,
        archivo: pendingGastoFile || null
      };
      if (hasFile) {
        SYNC.mutate('gastos_save', payload, { immediate: true }).then(function () {
          pendingGastoFile = null;
          UI.closeModal('gastoModal');
          UI.showToast(isNew ? 'Movimiento guardado' : 'Actualizado');
        }).catch(function (err) { UI.showToast(err.message); });
      } else {
        UI.closeModal('gastoModal');
        SYNC.mutate('gastos_save', payload);
        UI.showToast(isNew ? 'Movimiento guardado' : 'Actualizado');
      }
    });

    // Modal Cuenta / Tarjeta
    bindChipGroup('ctaTipoChips', 'ctaTipo', syncCuentaModalUI);
    bindChipGroup('ctaMonedaChips', 'ctaMoneda');
    U.byId('ctaColorChips').addEventListener('click', function (e) {
      var sw = e.target.closest('.color-swatch');
      if (!sw) return;
      U.byId('ctaColor').value = sw.dataset.val;
      syncCuentaModalUI();
    });
    U.byId('cuentaForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var idVal = U.byId('ctaId').value;
      var isNew = !idVal;
      var tipo = U.byId('ctaTipo').value || 'efectivo';
      var isCard = tipo === 'tarjeta';
      var payload = {
        id: isNew ? U.uid(isCard ? 'tc' : 'cta') : idVal,
        _isNew: isNew,
        nombre: U.byId('ctaNombre').value.trim(),
        tipo: tipo,
        moneda: isCard ? 'ARS' : (U.byId('ctaMoneda').value || 'ARS'),
        saldo_inicial: isCard ? 0 : (Number(U.byId('ctaSaldoInicial').value) || 0),
        dia_cierre: isCard ? (Number(U.byId('ctaDiaCierre').value) || 0) : 0,
        dia_vencimiento: isCard ? (Number(U.byId('ctaDiaVenc').value) || 0) : 0,
        color: U.byId('ctaColor').value || '#0284c7',
        notas: U.byId('ctaNotas').value.trim()
      };
      if (!payload.nombre) { UI.showToast('Escribí un nombre.'); return; }
      SYNC.mutate('gastos_saveCuenta', payload);
      UI.closeModal('cuentaModal');
      UI.showToast(isNew ? (isCard ? 'Tarjeta creada' : 'Cuenta creada') : 'Actualizado');
      if (returnToGastoModalAfterCuenta) {
        returnToGastoModalAfterCuenta = false;
        renderAccountChips('gasCuentaChips', 'gasCuentaId', payload.id, {
          onlyCajas: U.byId('gasTipo').value === 'Transferencia', showAddBtn: true, allowEmpty: false
        });
        syncGastoModalUI();
      }
    });

    // Modal Pagar Tarjeta
    U.byId('btnPtSelMes').addEventListener('click', function () {
      U.byId('ptItemsList').querySelectorAll('input[type="checkbox"]').forEach(function (chk) {
        chk.checked = !chk.dataset.month || chk.dataset.month <= currentMonth;
      });
      recalcPagarTarjetaTotals();
    });
    U.byId('btnPtSelTodos').addEventListener('click', function () {
      U.byId('ptItemsList').querySelectorAll('input[type="checkbox"]').forEach(function (chk) { chk.checked = true; });
      recalcPagarTarjetaTotals();
    });
    U.byId('btnPtSelNinguno').addEventListener('click', function () {
      U.byId('ptItemsList').querySelectorAll('input[type="checkbox"]').forEach(function (chk) { chk.checked = false; });
      recalcPagarTarjetaTotals();
    });
    U.byId('ptItemsList').addEventListener('change', recalcPagarTarjetaTotals);
    bindChipGroup('ptCuentaPagoChips', 'ptCuentaPagoId', recalcPagarTarjetaTotals);
    bindChipGroup('ptPagadoPorChips', 'ptPagadoPor');
    U.byId('ptTipoCambio').addEventListener('input', recalcPagarTarjetaTotals);
    U.byId('ptImpuestos').addEventListener('input', recalcPagarTarjetaTotals);
    U.byId('ptIntereses').addEventListener('input', recalcPagarTarjetaTotals);
    U.byId('ptFileInput').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) { pendingPtFile = null; return; }
      U.prepareFileForUpload(f, 1600, 0.8).then(function (p) {
        pendingPtFile = p;
        U.byId('ptFileHint').textContent = 'Listo: ' + p.name;
      }).catch(function (err) { UI.showToast(err.message); });
    });
    U.byId('pagarTarjetaForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var calc = recalcPagarTarjetaTotals();
      var checks = U.byId('ptItemsList').querySelectorAll('input[type="checkbox"]:checked');
      var itemIds = [];
      checks.forEach(function (chk) { itemIds.push(chk.value); });
      if (!itemIds.length && calc.imp <= 0 && calc.int <= 0) {
        UI.showToast('Seleccioná al menos un consumo o cargá impuestos/intereses.');
        return;
      }
      if (calc.needsFx && calc.tc <= 0) {
        UI.showToast('Ingresá el tipo de cambio para convertir entre monedas.');
        return;
      }
      if (calc.total <= 0) {
        UI.showToast('El total a debitar debe ser mayor a 0.');
        return;
      }
      var payload = {
        id: U.uid('pgtc'),
        tarjeta_id: U.byId('ptTarjetaId').value,
        cuenta_pago_id: U.byId('ptCuentaPagoId').value,
        item_ids: itemIds,
        monto_total: calc.total,
        moneda: calc.payCur,
        tipo_cambio: calc.tc,
        impuestos: calc.imp,
        intereses: calc.int,
        impuestos_id: calc.imp > 0 ? U.uid('gas') : '',
        intereses_id: calc.int > 0 ? U.uid('gas') : '',
        fecha_pago: U.byId('ptFechaPago').value || U.getTodayISO(),
        pagado_por: U.byId('ptPagadoPor').value || getMyEmail(),
        notas: U.byId('ptNotas').value.trim(),
        archivo: pendingPtFile || null
      };
      UI.closeModal('pagarTarjetaModal');
      SYNC.mutate('gastos_pagarTarjeta', payload, { immediate: true });
      pendingPtFile = null;
      UI.showToast('Pago de tarjeta registrado');
    });

    // Acciones delegadas
    document.body.addEventListener('click', function (e) {
      var target = e.target.closest('[data-gasto-action]');
      if (!target) return;
      var act = target.dataset.gastoAction;
      var id = target.dataset.id;

      if (act === 'toggle') {
        var gToggle = getGastos().find(function (x) { return x.id === id; });
        SYNC.mutate('gastos_toggleEstado', {
          id: id,
          estado: target.dataset.state,
          pagado_por: (gToggle && gToggle.pagado_por) || getMyEmail()
        });
        UI.showToast(target.dataset.state === 'pagado' ? 'Marcado como pagado' : 'Marcado como pendiente');
      } else if (act === 'repeat-next') {
        var g = getGastos().find(function (x) { return x.id === id; });
        if (!g) return;
        SYNC.mutate('gastos_save', {
          id: U.uid('gas'), _isNew: true,
          tipo: 'Vencimiento', concepto: g.concepto, categoria: g.categoria,
          monto: g.monto, moneda: g.moneda, fecha_vencimiento: addMonthsClamp(g.fecha_vencimiento || U.getTodayISO(), 1),
          estado: 'pendiente', recurrente: true, notas: g.notas,
          cuenta_id: g.cuenta_id || '', pagado_por: g.pagado_por || getMyEmail()
        });
        UI.showToast('Duplicado para el mes siguiente');
      } else if (act === 'view-file') {
        UI.openFilePreviewModal(target.dataset.fileId, target.dataset.fileName);
      } else if (act === 'edit') {
        openGastoModal(id);
      } else if (act === 'delete') {
        var gDel = getGastos().find(function (x) { return x.id === id; });
        if (!gDel) return;
        if (gDel.tipo === 'PagoTarjeta') {
          UI.openConfirm('Eliminar pago de tarjeta', '<p>Al eliminar este pago, los consumos incluidos volverán a quedar <strong>pendientes</strong> en la tarjeta y se quitarán los impuestos/intereses generados por este resumen.</p>', 'Eliminar', function () {
            SYNC.mutate('gastos_delete', { id: id });
            UI.showToast('Pago eliminado y consumos revertidos');
          });
        } else if (gDel.grupo_cuotas_id && gDel.cuotas_total > 1) {
          UI.openConfirm(
            'Eliminar compra en cuotas',
            '<p>Este movimiento pertenece a un plan de <strong>' + gDel.cuotas_total + ' cuotas</strong>.</p><p class="text-muted">¿Querés eliminar solo esta cuota o también las cuotas pendientes del mismo plan?</p>',
            'Eliminar solo esta',
            function () {
              SYNC.mutate('gastos_delete', { id: id });
              UI.showToast('Cuota eliminada');
            }
          );
        } else {
          UI.openConfirm('Eliminar registro', '<p>¿Eliminar este movimiento?</p>', 'Eliminar', function () {
            SYNC.mutate('gastos_delete', { id: id });
            UI.showToast('Eliminado');
          });
        }
      } else if (act === 'edit-cta') {
        returnToGastoModalAfterCuenta = false;
        openCuentaModal(id);
      } else if (act === 'delete-cta') {
        UI.openConfirm('Eliminar cuenta / tarjeta', '<p>¿Eliminar esta cuenta de la lista? Los movimientos históricos se conservan.</p>', 'Eliminar', function () {
          SYNC.mutate('gastos_deleteCuenta', { id: id });
          UI.showToast('Cuenta eliminada');
        });
      } else if (act === 'pay-card') {
        openPagarTarjetaModal(id);
      } else if (act === 'add-card-gasto') {
        openGastoModal(null, { tipo: 'Gasto', cuenta_id: id });
      } else if (act === 'quick-transf') {
        openGastoModal(null, { tipo: 'Transferencia', cuenta_id: id });
      } else if (act === 'filter-cta') {
        activeAccountFilter = id;
        activeSubTab = 'movimientos';
        render();
      } else if (act === 'delete-cat') {
        UI.openConfirm('Quitar categoría', '<p>¿Quitar esta categoría de los botones? Los gastos ya guardados con ella no se borran.</p>', 'Quitar', function () {
          SYNC.mutate('gastos_deleteCategoria', { id: id });
          UI.showToast('Categoría quitada');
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
    openCuentaModal: openCuentaModal,
    openPagarTarjetaModal: openPagarTarjetaModal,
    getUpcomingPayments: getUpcomingPayments,
    getRecentMovements: getRecentMovements,
    computeAccountBalance: computeAccountBalance,
    computeCardPending: computeCardPending,
    computeMonthAnalysis: computeMonthAnalysis
  };
})();
