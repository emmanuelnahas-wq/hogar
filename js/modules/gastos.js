/**
 * HOGAR — Módulo Gastos y Pagos 2.0 (js/modules/gastos.js v2.16)
 * - Tipo en 1 línea (4 botones)
 * - Cuenta desplegable con memoria de última usada y "+ Nueva cuenta / tarjeta..."
 * - Moneda inline junto a Monto (fija para cajas, alternable ARS/USD para tarjetas)
 * - Jerarquía Categoría (máx. 5 botones) → Concepto (desplegable + auto-guardado)
 * - Cuentas con moneda, tarjetas multimoneda con cuotas, pago consolidado y transferencias FX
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
  var activePrestamosFilter = 'todos';
  var pendingGastoFile = null;
  var pendingPtFile = null;
  var fxLastEdited = 'tc'; // 'tc' | 'dest'
  var returnTargetAfterCuenta = ''; // '' | 'origin' | 'dest'
  var lastValidOriginCuentaId = '';
  var lastValidDestCuentaId = '';
  var currentEstadoTerceroId = '';

  var TERCERO_ICONS = {
    bancario: '🏦',
    plan_ahorro: '🚗',
    personal: '🤝'
  };

  var TERCERO_LABELS = {
    bancario: 'Crédito bancario',
    plan_ahorro: 'Plan de ahorro',
    personal: 'Familiar / Amigo'
  };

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

  var MAIN_CATS_EGRESO = [
    { nombre: 'Hogar', icono: '🏠' },
    { nombre: 'Comida', icono: '🛒' },
    { nombre: 'Vehículo', icono: '🚗' },
    { nombre: 'Salud', icono: '❤️' },
    { nombre: 'Otros', icono: '📦' }
  ];

  var MAIN_CATS_INGRESO = [
    { nombre: 'Sueldo', icono: '💼' },
    { nombre: 'Honorarios', icono: '🧾' },
    { nombre: 'Otros', icono: '📈' }
  ];

  var FALLBACK_CONCEPTOS = {
    egreso: {
      Hogar: ['Luz', 'Gas', 'Agua', 'Internet / TV', 'Alquiler / Expensas', 'Mantenimiento', 'Limpieza', 'Artículos hogar'],
      Comida: ['Supermercado', 'Verdulería', 'Carnicería', 'Panadería', 'Almacén', 'Delivery / Salidas'],
      'Vehículo': ['Combustible', 'Seguro auto', 'VTV / Patente', 'Service / Taller', 'Estacionamiento / Peaje', 'Transporte'],
      Salud: ['Farmacia', 'Obra social', 'Consulta médica', 'Estudios médicos'],
      Otros: ['Impuestos tarjeta', 'Intereses tarjeta', 'Impuestos', 'Educación', 'Ropa', 'Ocio', 'Regalos', 'Varios']
    },
    ingreso: {
      Sueldo: ['Sueldo mensual', 'Aguinaldo', 'Bono'],
      Honorarios: ['Honorarios', 'Cobro servicio / proyecto'],
      Otros: ['Reintegro', 'Venta', 'Otro ingreso']
    }
  };

  function normalizeMainCategory(rawCat, tipoMov) {
    var c = String(rawCat || '').trim();
    var low = c.toLowerCase();
    var isIng = String(tipoMov || '') === 'Ingreso';
    if (isIng) {
      if (low === 'sueldo') return 'Sueldo';
      if (low === 'honorarios') return 'Honorarios';
      return 'Otros';
    }
    if (low === 'hogar' || low === 'servicios') return 'Hogar';
    if (low === 'comida' || low === 'comida / súper' || low === 'supermercado') return 'Comida';
    if (low === 'vehículo' || low === 'vehiculo' || low === 'auto') return 'Vehículo';
    if (low === 'salud') return 'Salud';
    return 'Otros';
  }

  function getMainCats(tipoMov) {
    return String(tipoMov || '') === 'Ingreso' ? MAIN_CATS_INGRESO : MAIN_CATS_EGRESO;
  }

  function getCatIcon(catName, tipoMov) {
    var list = getMainCats(tipoMov);
    var found = list.find(function (c) { return c.nombre === catName; });
    return found ? found.icono : '📦';
  }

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

  function getStoredConceptosRows() {
    var st = getState ? getState() : null;
    var rows = (st && st.gastos && st.gastos.categorias) || [];
    return rows.filter(function (r) { return String(r.categoria_padre || '').trim() !== ''; });
  }

  function getConceptosForCategory(catName, tipoMov) {
    var isIng = String(tipoMov || '') === 'Ingreso';
    var flowKey = isIng ? 'ingreso' : 'egreso';
    var normCat = normalizeMainCategory(catName, tipoMov);
    var seen = {};
    var out = [];

    function pushName(name) {
      var clean = String(name || '').trim();
      var k = clean.toLowerCase();
      if (!clean || seen[k]) return;
      seen[k] = true;
      out.push(clean);
    }

    var stored = getStoredConceptosRows().filter(function (r) {
      var rt = String(r.tipo || 'egreso').toLowerCase();
      var matchType = rt === 'ambos' || (isIng ? rt === 'ingreso' : rt === 'egreso');
      return matchType && normalizeMainCategory(r.categoria_padre, tipoMov) === normCat;
    });
    stored.forEach(function (r) { pushName(r.nombre); });

    if (!stored.length) {
      ((FALLBACK_CONCEPTOS[flowKey] && FALLBACK_CONCEPTOS[flowKey][normCat]) || []).forEach(pushName);
    }

    // Incluir conceptos históricos usados en Gastos_Pagos bajo esta categoría
    getGastos().forEach(function (g) {
      var gt = String(g.tipo || 'Gasto');
      if (gt === 'Transferencia' || gt === 'PagoTarjeta') return;
      if ((gt === 'Ingreso') !== isIng) return;
      if (normalizeMainCategory(g.categoria, gt) === normCat) {
        pushName(g.concepto);
      }
    });

    return out;
  }

  function getActiveUsers() {
    var st = getState ? getState() : null;
    return ((st && st.usuarios) || []).filter(function (u) { return u.email && u.activo !== false; });
  }

  function getMyEmail() {
    var st = getState ? getState() : null;
    return (st && st.user && st.user.email) ? String(st.user.email).trim().toLowerCase() : '';
  }

  function getLastUsedCuentaKey() {
    return 'hogar_last_cuenta_' + (getMyEmail() || 'default');
  }

  function getLastUsedCuentaId() {
    try { return U.safeGet(getLastUsedCuentaKey()) || ''; } catch (e) { return ''; }
  }

  function setLastUsedCuentaId(id) {
    if (!id || id === '__NEW__') return;
    try { U.safeSet(getLastUsedCuentaKey(), String(id)); } catch (e) {}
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

  function getTerceros() {
    var st = getState ? getState() : null;
    return (st && st.gastos && st.gastos.terceros) || [];
  }

  function getTerceroById(id) {
    if (!id) return null;
    return getTerceros().find(function (t) { return t.id === id; }) || null;
  }

  /**
   * Calcula cuota fija mensual por sistema francés.
   */
  function calcFrenchInstallment(principal, annualRatePct, numCuotas) {
    var P = Number(principal) || 0;
    var n = Math.max(0, Math.floor(Number(numCuotas) || 0));
    var tna = Math.max(0, Number(annualRatePct) || 0);
    if (P <= 0 || n <= 0) return 0;
    var r = (tna / 100) / 12;
    if (r <= 0) return round2(P / n);
    var pow = Math.pow(1 + r, n);
    return round2(P * (r * pow) / (pow - 1));
  }

  /**
   * Devuelve el monto efectivo del movimiento expresado en la moneda del crédito/tercero.
   * Si se pagó en otra moneda (ej: crédito UVA pagado desde caja ARS), usa monto_destino.
   */
  function getEffectiveTerceroAmount(g, terCur) {
    var cur = String(terCur || 'ARS').toUpperCase();
    var rowCur = String(g.moneda || 'ARS').toUpperCase();
    if (cur !== rowCur && Number(g.monto_destino) > 0) {
      return Number(g.monto_destino);
    }
    return Number(g.monto) || 0;
  }

  /**
   * Estado de cuenta de un crédito, plan de ahorro o externo.
   * Convención de saldo:
   * - Negativo (< 0): debemos (pasivo)
   * - Positivo (> 0): nos deben (a cobrar / reintegro)
   */
  function computeTerceroSummary(tercero) {
    if (!tercero) return { saldo: 0, totalPagado: 0, totalCobrado: 0, totalIntereses: 0, cuotasPagadas: 0, porcentajeAvance: -1, movs: [] };
    var dir = String(tercero.direccion || 'debemos');
    var terCur = String(tercero.moneda || 'ARS').toUpperCase();
    var montoIni = Number(tercero.monto_inicial) || 0;
    var saldo = dir === 'debemos' ? -montoIni : (dir === 'nos_deben' ? montoIni : 0);
    var totalPagado = 0;
    var totalCobrado = 0;
    var totalIntereses = 0;
    var cuotasMovs = 0;

    var movs = getGastos().filter(function (g) {
      return g.tercero_id === tercero.id;
    }).sort(function (a, b) {
      var da = getGastoDate(a);
      var db = getGastoDate(b);
      if (da !== db) return da.localeCompare(db);
      return String(a.actualizado_en || '').localeCompare(String(b.actualizado_en || ''));
    });

    movs.forEach(function (g) {
      var m = getEffectiveTerceroAmount(g, terCur);
      var s = String(g.tercero_sentido || '');
      if (s === 'salida') {
        saldo = round2(saldo + m);
        totalPagado = round2(totalPagado + m);
        cuotasMovs++;
      } else if (s === 'entrada') {
        saldo = round2(saldo - m);
        totalCobrado = round2(totalCobrado + m);
      } else if (s === 'interes') {
        totalIntereses = round2(totalIntereses + m);
      }
      // desembolso_entrada / desembolso_salida ya están contemplados en monto_inicial
    });

    var cuotasPagadas = (Number(tercero.cuotas_pagadas_inicial) || 0) + cuotasMovs;
    var porcentajeAvance = -1;
    if (Number(tercero.cuotas_total) > 0) {
      porcentajeAvance = Math.min(100, Math.round((cuotasPagadas / Number(tercero.cuotas_total)) * 100));
    } else if (montoIni > 0 && dir !== 'corriente') {
      var amort = Math.max(0, montoIni - Math.abs(saldo));
      porcentajeAvance = Math.min(100, Math.round((amort / montoIni) * 100));
    }

    return {
      saldo: round2(saldo),
      totalPagado: totalPagado,
      totalCobrado: totalCobrado,
      totalIntereses: totalIntereses,
      cuotasPagadas: cuotasPagadas,
      porcentajeAvance: porcentajeAvance,
      movs: movs
    };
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
      } else if (tipo === 'PrestamoMov' && g.estado === 'pagado' && g.cuenta_id === id) {
        var sen = String(g.tercero_sentido || '');
        if (sen === 'salida' || sen === 'desembolso_salida') bal -= monto;
        else if (sen === 'entrada' || sen === 'desembolso_entrada') bal += monto;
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
      var isLoanCharge = tipo === 'PrestamoMov' && String(g.tercero_sentido || '') === 'salida';
      return g.cuenta_id === tarjetaId && g.estado !== 'pagado' && (tipo === 'Gasto' || tipo === 'Vencimiento' || isLoanCharge);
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
      byCatConcept: { ARS: {}, USD: {} },
      byUser: { ARS: {}, USD: {} },
      byAccount: { ARS: {}, USD: {} }
    };

    monthItems.forEach(function (g) {
      var tipo = String(g.tipo || 'Gasto');
      if (tipo === 'Transferencia' || tipo === 'PagoTarjeta' || tipo === 'PrestamoMov') return;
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

      var cat = normalizeMainCategory(g.categoria, tipo);
      res.byCat[cur][cat] = round2((res.byCat[cur][cat] || 0) + monto);

      var conc = String(g.concepto || 'Varios').trim() || 'Varios';
      if (!res.byCatConcept[cur][cat]) res.byCatConcept[cur][cat] = {};
      res.byCatConcept[cur][cat][conc] = round2((res.byCatConcept[cur][cat][conc] || 0) + monto);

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
      if (tipo === 'Transferencia' || tipo === 'PagoTarjeta' || tipo === 'Ingreso' || tipo === 'PrestamoMov') return;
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

    getTerceros().forEach(function (ter) {
      if (!ter.dia_vencimiento) return;
      var sum = computeTerceroSummary(ter);
      var hasPendingCuotas = ter.cuotas_total > 0 && sum.cuotasPagadas < ter.cuotas_total;
      if (sum.saldo >= 0 && !hasPendingCuotas) return;
      var dueISO = getNextDueDateForDay(ter.dia_vencimiento);
      var d = U.daysUntil(dueISO);
      if (d === null || d > 7) return;
      var lblAmt = ter.monto_cuota > 0 ? ' (' + U.formatCurrency(ter.monto_cuota, ter.moneda) + ')' : '';
      alerts.push({
        date: dueISO,
        level: d <= 2 ? 'danger' : 'warn',
        title: (TERCERO_ICONS[ter.subtipo] || '🤝') + ' ' + ter.nombre + lblAmt,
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
     HELPERS DE CONTROLES (CHIPS Y SELECTS)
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
    var val = selectedId || '';
    if (!val || !list.some(function (c) { return c.id === val; })) {
      val = list[0] ? list[0].id : '';
    }
    hid.value = val;
    box.innerHTML = list.map(function (c) {
      var icon = ACCOUNT_ICONS[c.tipo] || '💼';
      var extra = ' · ' + U.formatCurrency(computeAccountBalance(c), c.moneda || 'ARS');
      return '<button type="button" class="chip-btn ' + (c.id === val ? 'active' : '') + '" data-val="' + U.escapeHtml(c.id) + '">' +
        icon + ' ' + U.escapeHtml(c.nombre) + '<span style="opacity:0.78;font-size:0.72rem">' + U.escapeHtml(extra) + '</span></button>';
    }).join('') || '<span class="text-muted">Sin cuentas creadas.</span>';
  }

  function renderAccountSelect(selectId, selectedId, opts) {
    opts = opts || {};
    var sel = U.byId(selectId);
    if (!sel) return '';
    var list = opts.onlyCajas ? getCajas() : getCuentas();
    if (opts.excludeId) {
      list = list.filter(function (c) { return c.id !== opts.excludeId; });
    }

    var val = selectedId || '';
    if (val && !list.some(function (c) { return c.id === val; })) {
      val = '';
    }
    if (!val && list.length) {
      val = list[0].id;
    }

    var html = list.map(function (c) {
      var icon = ACCOUNT_ICONS[c.tipo] || '💼';
      var suffix = c.tipo === 'tarjeta' ? ' (ARS/USD)' : (' (' + (c.moneda || 'ARS') + ')');
      if (opts.showBalance && c.tipo !== 'tarjeta') {
        suffix = ' (' + U.formatCurrency(computeAccountBalance(c), c.moneda || 'ARS') + ')';
      }
      return '<option value="' + U.escapeHtml(c.id) + '">' + icon + ' ' + U.escapeHtml(c.nombre + suffix) + '</option>';
    }).join('');

    if (opts.includeNew) {
      html += '<option value="__NEW__">➕ Nueva cuenta / tarjeta...</option>';
    }
    if (!list.length && !opts.includeNew) {
      html = '<option value="">Sin cuentas disponibles</option>';
    }

    sel.innerHTML = html;
    sel.value = val || (opts.includeNew ? '__NEW__' : '');
    return val;
  }

  function renderMainCategoryChips(selectedCat, tipoMov) {
    var box = U.byId('gasCategoriaChips');
    var hid = U.byId('gasCategoria');
    if (!box || !hid) return;
    var list = getMainCats(tipoMov);
    var norm = normalizeMainCategory(selectedCat, tipoMov);
    hid.value = norm;
    box.classList.toggle('cols-3', list.length === 3);
    box.innerHTML = list.map(function (c) {
      return '<button type="button" class="chip-btn ' + (c.nombre === norm ? 'active' : '') + '" data-val="' + U.escapeHtml(c.nombre) + '">' +
        '<span class="cat-ic">' + U.escapeHtml(c.icono) + '</span><span>' + U.escapeHtml(c.nombre) + '</span></button>';
    }).join('');
  }

  function renderConceptoSelect(catName, tipoMov, selectedConcepto) {
    var sel = U.byId('gasConceptoSelect');
    var customInp = U.byId('gasConceptoCustom');
    if (!sel || !customInp) return;

    var list = getConceptosForCategory(catName, tipoMov);
    var html = list.map(function (name) {
      return '<option value="' + U.escapeHtml(name) + '">' + U.escapeHtml(name) + '</option>';
    }).join('');
    html += '<option value="__NEW__">➕ Nuevo concepto / escribir otro...</option>';
    sel.innerHTML = html;

    var clean = String(selectedConcepto || '').trim();
    if (clean) {
      var match = list.find(function (x) { return x.toLowerCase() === clean.toLowerCase(); });
      if (match) {
        sel.value = match;
        customInp.value = '';
        customInp.classList.add('hidden');
        customInp.required = false;
      } else {
        sel.value = '__NEW__';
        customInp.value = clean;
        customInp.classList.remove('hidden');
        customInp.required = true;
      }
    } else if (list.length) {
      sel.value = list[0];
      customInp.value = '';
      customInp.classList.add('hidden');
      customInp.required = false;
    } else {
      sel.value = '__NEW__';
      customInp.value = '';
      customInp.classList.remove('hidden');
      customInp.required = true;
    }
  }

  /* =========================================
     RENDERIZADO PRINCIPAL (3 SUB-PESTAÑAS)
     ========================================= */
  function renderBreakdownBars(containerId, mapByCurr, currencies, subMapByCurr) {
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
        var subHtml = '';
        if (subMapByCurr && subMapByCurr[cur] && subMapByCurr[cur][k]) {
          var sub = subMapByCurr[cur][k];
          var subKeys = Object.keys(sub).sort(function (a, b) { return sub[b] - sub[a]; }).slice(0, 4);
          if (subKeys.length) {
            subHtml = '<div class="cat-subconcepts">' + subKeys.map(function (sk) {
              return U.escapeHtml(sk) + ': ' + U.formatCurrency(sub[sk], cur);
            }).join(' · ') + '</div>';
          }
        }
        htmlParts.push(
          '<div class="breakdown-row">' +
            '<div class="breakdown-head"><span>' + U.escapeHtml(k) + '</span><span>' + U.formatCurrency(map[k], cur) + ' (' + pct + '%)</span></div>' +
            '<div class="breakdown-bar-bg"><div class="breakdown-bar-fill" style="width:' + pct + '%"></div></div>' +
            subHtml +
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
      var isPrestMov = tipo === 'PrestamoMov';
      var pSentido = String(g.tercero_sentido || '');
      var onCard = Boolean(g.cuenta_id && isTarjetaCuenta(g.cuenta_id) && !isPagoTc);
      var d = !isPaid && !isIngreso && !isTransf && !isPagoTc && !isPrestMov && !onCard && g.fecha_vencimiento ? U.daysUntil(g.fecha_vencimiento) : null;
      var overdue = d !== null && d < 0;

      var cta = getCuentaById(g.cuenta_id);
      var ctaDest = getCuentaById(g.cuenta_destino_id);
      var terObj = g.tercero_id ? getTerceroById(g.tercero_id) : null;
      var fechaStr = getGastoDate(g) ? U.formatDateEs(getGastoDate(g)) : '';
      var metaParts = [];
      if (isTransf) {
        metaParts.push((cta ? cta.nombre : '?') + ' → ' + (ctaDest ? ctaDest.nombre : '?'));
        if (g.tipo_cambio > 0) metaParts.push('TC ' + g.tipo_cambio);
      } else if (isPagoTc) {
        metaParts.push((cta ? cta.nombre : '?') + ' → ' + (ctaDest ? ctaDest.nombre : 'Tarjeta'));
      } else if (isPrestMov) {
        metaParts.push(terObj ? terObj.nombre : 'Préstamo / Tercero');
        if (cta) metaParts.push((ACCOUNT_ICONS[cta.tipo] || '') + ' ' + cta.nombre);
      } else {
        metaParts.push(normalizeMainCategory(g.categoria, tipo));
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
      } else if (isPrestMov) {
        var isIn = pSentido === 'entrada' || pSentido === 'desembolso_entrada';
        amountHtml = '<div class="gasto-amount ' + (isIn ? 'income' : 'transfer') + '">' + (isIn ? '+ ' : '− ') + U.formatCurrency(g.monto, g.moneda) + '</div>';
      } else {
        amountHtml = '<div class="gasto-amount">− ' + U.formatCurrency(g.monto, g.moneda) + '</div>';
      }

      var badges = [];
      if (isTransf) {
        badges.push('<span class="badge badge-teal">Transferencia</span>');
      } else if (isPagoTc) {
        badges.push('<span class="badge badge-purple">Pago tarjeta</span>');
      } else if (isPrestMov) {
        badges.push('<span class="badge badge-teal">Préstamo</span>');
      } else if (isIngreso) {
        badges.push('<span class="badge ' + (isPaid ? 'badge-taken' : 'badge-warning') + '">' + (isPaid ? 'Cobrado' : 'Pendiente') + '</span>');
      } else if (onCard && !isPaid) {
        badges.push('<span class="badge badge-purple">En resumen</span>');
      } else {
        badges.push('<span class="badge ' + (isPaid ? 'badge-taken' : overdue ? 'badge-skipped' : 'badge-warning') + '">' + (isPaid ? 'Pagado' : overdue ? 'Vencido' : 'Pendiente') + '</span>');
      }
      if (terObj && !isPrestMov) {
        badges.push('<span class="badge badge-teal">🤝 ' + U.escapeHtml(terObj.nombre) + '</span>');
      }
      if (g.cuotas_total > 1) {
        badges.push('<span class="badge badge-pending">Cuota ' + g.cuota_actual + '/' + g.cuotas_total + '</span>');
      }
      if (String(g.notas || '').indexOf('[cargo-resumen]') !== -1) {
        badges.push('<span class="badge badge-warning">Cargo resumen</span>');
      }
      if (String(g.notas || '').indexOf('[interes-prestamo]') !== -1) {
        badges.push('<span class="badge badge-warning">Interés</span>');
      }

      var typeCls = isIngreso ? 'tipo-ingreso' : (isTransf || isPrestMov) ? 'tipo-transferencia' : isPagoTc ? 'tipo-pagotarjeta' : (tipo === 'Vencimiento' ? 'tipo-vencimiento' : '');
      var canToggle = !isTransf && !isPagoTc && !isPrestMov && !(onCard && g.tarjeta_pago_id);
      var canEdit = !isPagoTc && !isPrestMov;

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
            '<button type="button" class="btn btn-xs btn-primary-soft" data-gasto-action="quick-transf" data-id="' + U.escapeHtml(c.id) + '">⇄ Transf.</button>' +
            '<button type="button" class="btn btn-xs btn-outline" data-gasto-action="filter-cta" data-id="' + U.escapeHtml(c.id) + '">Movs.</button>' +
            '<span class="cta-spacer"></span>' +
            '<button type="button" class="btn btn-xs btn-outline" data-gasto-action="edit-cta" data-id="' + U.escapeHtml(c.id) + '" title="Editar">✏️</button>' +
            '<button type="button" class="btn btn-xs btn-danger-soft" data-gasto-action="delete-cta" data-id="' + U.escapeHtml(c.id) + '" title="Eliminar">×</button>' +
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
            '<button type="button" class="btn btn-xs btn-primary" data-gasto-action="pay-card" data-id="' + U.escapeHtml(t.id) + '" ' + (pend.count === 0 ? 'disabled' : '') + '>💳 Pagar</button>' +
            '<button type="button" class="btn btn-xs btn-primary-soft" data-gasto-action="add-card-gasto" data-id="' + U.escapeHtml(t.id) + '">+ Cons.</button>' +
            '<button type="button" class="btn btn-xs btn-outline" data-gasto-action="filter-cta" data-id="' + U.escapeHtml(t.id) + '">Ver</button>' +
            '<span class="cta-spacer"></span>' +
            '<button type="button" class="btn btn-xs btn-outline" data-gasto-action="edit-cta" data-id="' + U.escapeHtml(t.id) + '" title="Editar">✏️</button>' +
            '<button type="button" class="btn btn-xs btn-danger-soft" data-gasto-action="delete-cta" data-id="' + U.escapeHtml(t.id) + '" title="Eliminar">×</button>' +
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

    renderBreakdownBars('gastosBreakdownBox', analysis.byCat, currencies, analysis.byCatConcept);
    renderBreakdownBars('gastosByUserBox', analysis.byUser, currencies);
    renderBreakdownBars('gastosByAccountBox', analysis.byAccount, currencies);

    var conceptos = getStoredConceptosRows().sort(function (a, b) {
      var pc = String(a.categoria_padre || '').localeCompare(String(b.categoria_padre || ''));
      if (pc !== 0) return pc;
      return String(a.nombre || '').localeCompare(String(b.nombre || ''));
    });
    U.byId('gastosCategoriasManageBox').innerHTML = conceptos.length
      ? '<div class="cat-manage-list">' +
          conceptos.map(function (c) {
            var ic = getCatIcon(c.categoria_padre, c.tipo === 'ingreso' ? 'Ingreso' : 'Gasto');
            return '<span class="cat-manage-chip">' + ic + ' ' + U.escapeHtml(c.nombre) +
              ' <span class="cat-manage-parent">(' + U.escapeHtml(c.categoria_padre) + ')</span>' +
              '<button type="button" data-gasto-action="delete-cat" data-id="' + U.escapeHtml(c.id) + '" title="Quitar concepto">&times;</button></span>';
          }).join('') +
        '</div>'
      : '<div class="text-muted">Los conceptos que escribas al cargar movimientos se guardarán aquí automáticamente.</div>';
  }

  function renderPrestamos() {
    var all = getTerceros();
    var debeArs = 0, debeUsd = 0, debeUva = 0, debeUvaEqArs = 0;
    var cobraArs = 0, cobraUsd = 0, cobraUva = 0;
    all.forEach(function (t) {
      var s = computeTerceroSummary(t);
      var cur = String(t.moneda || 'ARS').toUpperCase();
      var uvaRef = Number(t.valor_uva_ref) || 0;
      if (s.saldo < 0) {
        if (cur === 'USD') debeUsd = round2(debeUsd + Math.abs(s.saldo));
        else if (cur === 'UVA') {
          debeUva = round2(debeUva + Math.abs(s.saldo));
          if (uvaRef > 0) debeUvaEqArs = round2(debeUvaEqArs + Math.abs(s.saldo) * uvaRef);
        } else debeArs = round2(debeArs + Math.abs(s.saldo));
      } else if (s.saldo > 0) {
        if (cur === 'USD') cobraUsd = round2(cobraUsd + s.saldo);
        else if (cur === 'UVA') cobraUva = round2(cobraUva + s.saldo);
        else cobraArs = round2(cobraArs + s.saldo);
      }
    });

    U.byId('gastosPrestamosTotals').innerHTML =
      '<div class="stat-card"><div class="stat-value" style="font-size:1rem;color:var(--danger)">' +
        U.formatCurrency(debeArs, 'ARS') +
        (debeUsd > 0 ? '<div style="font-size:0.78rem">' + U.formatCurrency(debeUsd, 'USD') + '</div>' : '') +
        (debeUva > 0 ? '<div style="font-size:0.76rem">' + U.formatCurrency(debeUva, 'UVA') + (debeUvaEqArs > 0 ? ' <span class="text-muted">(≈ ' + U.formatCurrency(debeUvaEqArs, 'ARS') + ')</span>' : '') + '</div>' : '') +
      '</div><div class="stat-label">Debemos</div></div>' +
      '<div class="stat-card"><div class="stat-value" style="font-size:1rem;color:var(--success)">' +
        U.formatCurrency(cobraArs, 'ARS') +
        (cobraUsd > 0 ? '<div style="font-size:0.78rem">' + U.formatCurrency(cobraUsd, 'USD') + '</div>' : '') +
        (cobraUva > 0 ? '<div style="font-size:0.76rem">' + U.formatCurrency(cobraUva, 'UVA') + '</div>' : '') +
      '</div><div class="stat-label">Nos deben</div></div>';

    setChipActive('prestamosFilterChips', activePrestamosFilter);
    var filtered = all.filter(function (t) {
      if (activePrestamosFilter === 'creditos') return t.subtipo === 'bancario' || t.subtipo === 'plan_ahorro';
      if (activePrestamosFilter === 'personal') return t.subtipo === 'personal';
      return true;
    });

    var grid = U.byId('gastosPrestamosGrid');
    if (!filtered.length) {
      grid.innerHTML = '<div class="card empty-state">Cargá créditos bancarios (ARS/USD/UVA), planes de ahorro o préstamos con familiares/amigos con "+ Nuevo".</div>';
      return;
    }

    grid.innerHTML = filtered.map(function (t) {
      var s = computeTerceroSummary(t);
      var cur = String(t.moneda || 'ARS').toUpperCase();
      var uvaRef = Number(t.valor_uva_ref) || 0;
      var salLabel = s.saldo < 0 ? 'Debemos' : (s.saldo > 0 ? 'Nos deben' : 'Al día');
      var salColor = s.saldo < 0 ? 'var(--danger)' : (s.saldo > 0 ? 'var(--success)' : 'var(--text-muted)');
      var meta = [TERCERO_LABELS[t.subtipo] || 'Externo', cur];
      if (Number(t.tasa_anual) > 0) meta.push('TNA ' + t.tasa_anual + '%');
      if (t.dia_vencimiento) meta.push('Vence día ' + t.dia_vencimiento);
      if (t.cuotas_total > 0) {
        meta.push(s.cuotasPagadas + '/' + t.cuotas_total + ' cuotas');
      } else if (t.subtipo === 'personal' && Number(t.monto_inicial) > 0 && t.direccion !== 'corriente') {
        var amort = Math.max(0, round2(Number(t.monto_inicial) - Math.abs(s.saldo)));
        meta.push((t.direccion === 'nos_deben' ? 'Cobrado ' : 'Pagado ') + U.formatCurrency(amort, cur) + ' / ' + U.formatCurrency(t.monto_inicial, cur) + ' (' + s.porcentajeAvance + '%)');
      }
      if (t.monto_cuota > 0) meta.push('cuota ~' + U.formatCurrency(t.monto_cuota, cur));

      var uvaEqHtml = (cur === 'UVA' && uvaRef > 0 && s.saldo !== 0)
        ? '<div class="uva-eq-line">≈ ' + U.formatCurrency(Math.abs(s.saldo) * uvaRef, 'ARS') + '</div>'
        : '';

      var pct = s.porcentajeAvance;
      var isPersonalOpen = t.subtipo === 'personal' && !(Number(t.cuotas_total) > 0);
      var primaryBtn = s.saldo > 0
        ? '<button type="button" class="btn btn-xs btn-teal" data-gasto-action="ter-cobrar" data-id="' + U.escapeHtml(t.id) + '">' + (isPersonalOpen ? '💰 Cobro' : '💰 Cobrar') + '</button>'
        : '<button type="button" class="btn btn-xs btn-primary" data-gasto-action="ter-pagar" data-id="' + U.escapeHtml(t.id) + '">' + (isPersonalOpen ? '💸 A cuenta' : '💸 Pagar') + '</button>';

      return (
        '<div class="cuenta-card" style="border-left-color:' + U.escapeHtml(t.color || '#d97706') + '">' +
          '<div class="cuenta-head">' +
            '<div style="min-width:0">' +
              '<div class="cuenta-name">' + (TERCERO_ICONS[t.subtipo] || '🤝') + ' ' + U.escapeHtml(t.nombre) + '</div>' +
              '<div class="cuenta-type">' + U.escapeHtml(meta.join(' · ')) + '</div>' +
            '</div>' +
            '<div style="text-align:right;flex-shrink:0">' +
              '<div class="cuenta-balance" style="color:' + salColor + '">' + U.formatCurrency(Math.abs(s.saldo), cur) + '</div>' +
              uvaEqHtml +
              '<div class="text-muted" style="font-size:0.7rem">' + salLabel + '</div>' +
            '</div>' +
          '</div>' +
          (pct >= 0 ? '<div class="prestamo-progress"><div class="prestamo-progress-fill" style="width:' + pct + '%"></div></div>' : '') +
          '<div class="cuenta-actions">' +
            primaryBtn +
            '<button type="button" class="btn btn-xs btn-primary-soft" data-gasto-action="ter-estado" data-id="' + U.escapeHtml(t.id) + '">📋 Estado</button>' +
            '<span class="cta-spacer"></span>' +
            '<button type="button" class="btn btn-xs btn-outline" data-gasto-action="edit-ter" data-id="' + U.escapeHtml(t.id) + '" title="Editar">✏️</button>' +
            '<button type="button" class="btn btn-xs btn-danger-soft" data-gasto-action="delete-ter" data-id="' + U.escapeHtml(t.id) + '" title="Eliminar">×</button>' +
          '</div>' +
        '</div>'
      );
    }).join('');
  }

  function render() {
    var dObj = U.fromISO(currentMonth + '-01');
    U.byId('gastosMonthLabel').textContent = dObj.toLocaleDateString('es-AR', { month: 'long', year: 'numeric' });

    document.querySelectorAll('[data-gastos-tab]').forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.gastosTab === activeSubTab);
    });
    U.byId('gastosMonthBar').classList.toggle('hidden', activeSubTab === 'cuentas' || activeSubTab === 'prestamos');
    U.byId('gastos-panel-movimientos').classList.toggle('hidden', activeSubTab !== 'movimientos');
    U.byId('gastos-panel-cuentas').classList.toggle('hidden', activeSubTab !== 'cuentas');
    U.byId('gastos-panel-prestamos').classList.toggle('hidden', activeSubTab !== 'prestamos');
    U.byId('gastos-panel-resumen').classList.toggle('hidden', activeSubTab !== 'resumen');

    var analysis = computeMonthAnalysis(currentMonth);
    if (activeSubTab === 'movimientos') renderMovimientos(analysis);
    else if (activeSubTab === 'cuentas') renderCuentasYTablas();
    else if (activeSubTab === 'prestamos') renderPrestamos();
    else renderResumen(analysis);
  }

  /* =========================================
     MODAL: MOVIMIENTO (v2.16 COMPACTO)
     ========================================= */
  function updateMonedaIndicator() {
    var cta = getCuentaById(U.byId('gasCuentaId').value);
    var onCard = Boolean(cta && String(cta.tipo || '').toLowerCase() === 'tarjeta');
    var badge = U.byId('gasMonedaBadge');
    var swap = U.byId('btnGasMonedaSwap');
    if (cta && !onCard) {
      var cur = String(cta.moneda || 'ARS').toUpperCase();
      U.byId('gasMoneda').value = cur;
      badge.textContent = cur;
      badge.classList.remove('hidden');
      swap.classList.add('hidden');
    } else {
      var mCur = String(U.byId('gasMoneda').value || 'ARS').toUpperCase();
      U.byId('gasMoneda').value = mCur;
      swap.textContent = mCur + ' ⇄';
      badge.classList.add('hidden');
      swap.classList.remove('hidden');
    }
  }

  function updateCuotasPreview() {
    var tipo = U.byId('gasTipo').value;
    var ctaId = U.byId('gasCuentaId').value;
    var isNew = !U.byId('gasId').value;
    var showCuotas = isNew && tipo === 'Gasto' && isTarjetaCuenta(ctaId);
    U.byId('gasCuotasWrap').classList.toggle('hidden', !showCuotas);
    if (!showCuotas) {
      U.byId('gasMontoLabel').textContent = 'Monto *';
      return;
    }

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

  function syncGastoModalUI(preserveConcepto) {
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
    U.byId('gasFechaLabel').textContent = tipo === 'Vencimiento' ? 'Vencimiento' : 'Fecha';

    if (isTransf) {
      var prevDest = U.byId('gasCuentaDestinoId').value;
      lastValidDestCuentaId = renderAccountSelect('gasCuentaDestinoId', prevDest, {
        onlyCajas: true, excludeId: U.byId('gasCuentaId').value, includeNew: true
      });
      U.byId('gasConceptoSelect').classList.add('hidden');
      U.byId('gasConceptoCustom').classList.remove('hidden');
      U.byId('gasConceptoCustom').required = false;
      U.byId('gasConceptoLabel').textContent = 'Concepto (opcional)';
      U.byId('gasConceptoCustom').placeholder = 'Auto: Transferencia Origen → Destino';
    } else {
      U.byId('gasConceptoSelect').classList.remove('hidden');
      U.byId('gasConceptoLabel').textContent = 'Concepto *';
      U.byId('gasConceptoCustom').placeholder = 'Escribí el nuevo concepto...';
      renderMainCategoryChips(U.byId('gasCategoria').value, tipo);
      renderConceptoSelect(U.byId('gasCategoria').value, tipo, preserveConcepto);
    }

    updateMonedaIndicator();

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

    updateCuotasPreview();
    updateTransferFx('monto');
  }

  function openGastoModal(id, preset) {
    preset = preset || {};
    pendingGastoFile = null;
    U.byId('gastoForm').reset();
    U.byId('gasFileHint').textContent = 'Opcional: factura o comprobante (foto o PDF).';
    U.byId('gasCuotas').value = '1';
    U.byId('gasCuotasModo').value = 'total';
    setChipActive('gasCuotasChips', '1');
    setChipActive('gasCuotasModoChips', 'total');
    U.byId('gasTipoCambio').value = '';
    U.byId('gasMontoDestino').value = '';
    U.byId('gasConceptoCustom').value = '';
    fxLastEdited = 'tc';

    if (id) {
      var g = getGastos().find(function (x) { return x.id === id; });
      if (!g) return;
      U.byId('gastoModalTitle').textContent = 'Editar Movimiento';
      U.byId('gasId').value = g.id;
      U.byId('gasTipo').value = g.tipo || 'Gasto';
      U.byId('gasCategoria').value = normalizeMainCategory(g.categoria, g.tipo);
      U.byId('gasMonto').value = g.monto;
      U.byId('gasMoneda').value = g.moneda || 'ARS';
      U.byId('gasFechaVenc').value = g.fecha_vencimiento || g.fecha_pago || U.getTodayISO();
      U.byId('gasEstado').value = g.estado || 'pagado';
      U.byId('gasRecurrente').checked = Boolean(g.recurrente);
      U.byId('gasNotas').value = g.notas || '';
      U.byId('gasTipoCambio').value = g.tipo_cambio > 0 ? g.tipo_cambio : '';
      U.byId('gasMontoDestino').value = g.monto_destino > 0 ? g.monto_destino : '';
      if (g.tipo === 'Transferencia') {
        U.byId('gasConceptoCustom').value = g.concepto || '';
      }
      lastValidOriginCuentaId = renderAccountSelect('gasCuentaId', g.cuenta_id, {
        onlyCajas: g.tipo === 'Transferencia', includeNew: true
      });
      lastValidDestCuentaId = renderAccountSelect('gasCuentaDestinoId', g.cuenta_destino_id || '', {
        onlyCajas: true, excludeId: lastValidOriginCuentaId, includeNew: true
      });
      renderUserChips('gasPagadoPorChips', 'gasPagadoPor', g.pagado_por || getMyEmail());
      syncGastoModalUI(g.tipo === 'Transferencia' ? '' : g.concepto);
    } else {
      U.byId('gastoModalTitle').textContent = 'Nuevo Movimiento';
      U.byId('gasId').value = '';
      var initTipo = preset.tipo || 'Gasto';
      U.byId('gasTipo').value = initTipo;
      U.byId('gasFechaVenc').value = U.getTodayISO();
      U.byId('gasEstado').value = initTipo === 'Vencimiento' ? 'pendiente' : 'pagado';
      U.byId('gasMoneda').value = 'ARS';
      U.byId('gasCategoria').value = initTipo === 'Ingreso' ? 'Sueldo' : 'Hogar';
      var preferred = preset.cuenta_id || getLastUsedCuentaId() || '';
      lastValidOriginCuentaId = renderAccountSelect('gasCuentaId', preferred, {
        onlyCajas: initTipo === 'Transferencia', includeNew: true
      });
      lastValidDestCuentaId = renderAccountSelect('gasCuentaDestinoId', preset.cuenta_destino_id || '', {
        onlyCajas: true, excludeId: lastValidOriginCuentaId, includeNew: true
      });
      renderUserChips('gasPagadoPorChips', 'gasPagadoPor', getMyEmail());
      syncGastoModalUI('');
    }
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
            '<div class="text-muted" style="font-size:0.72rem">' + U.escapeHtml(U.formatDateEs(getGastoDate(it)) + ' · ' + normalizeMainCategory(it.categoria, it.tipo)) + '</div>' +
          '</div>' +
          '<div class="pt-item-amt">' + U.formatCurrency(it.monto, it.moneda || 'ARS') + '</div>' +
        '</label>'
      );
    }).join('');
    U.byId('ptItemsList').innerHTML = listHtml;

    renderAccountChips('ptCuentaPagoChips', 'ptCuentaPagoId', getLastUsedCuentaId() || cajas[0].id, { onlyCajas: true });
    renderUserChips('ptPagadoPorChips', 'ptPagadoPor', getMyEmail());
    recalcPagarTarjetaTotals();
    UI.openModal('pagarTarjetaModal');
  }

  function ensureConceptoPersisted(concepto, catName, tipoMov) {
    var clean = String(concepto || '').trim();
    if (!clean) return;
    var isIng = String(tipoMov || '') === 'Ingreso';
    var flowType = isIng ? 'ingreso' : 'egreso';
    var normCat = normalizeMainCategory(catName, tipoMov);
    var exists = getStoredConceptosRows().some(function (r) {
      return String(r.nombre || '').trim().toLowerCase() === clean.toLowerCase() &&
        normalizeMainCategory(r.categoria_padre, tipoMov) === normCat &&
        String(r.tipo || 'egreso').toLowerCase() === flowType;
    });
    if (!exists) {
      SYNC.mutate('gastos_saveCategoria', {
        id: U.uid('gcon'),
        nombre: clean,
        tipo: flowType,
        categoria_padre: normCat,
        icono: '',
        orden: 20
      });
    }
  }

  /* =========================================
     MODALES DE PRÉSTAMOS / TERCEROS (v2.18)
     ========================================= */
  var lastCalculatedCuota = 0;
  var lastSuggestedInteres = 0;

  function updateTerceroCuotaCalc() {
    var row = U.byId('terCuotaCalcRow');
    var sub = U.byId('terSubtipo').value || 'bancario';
    var dir = U.byId('terDireccion').value || 'debemos';
    var withCuotas = sub === 'bancario' || sub === 'plan_ahorro' || U.byId('terPersonalConCuotas').checked;
    var cap = Number(U.byId('terMontoInicial').value) || 0;
    var n = Number(U.byId('terCuotasTotal').value) || 0;
    var tna = Number(U.byId('terTasaAnual').value) || 0;
    var cur = U.byId('terMoneda').value || 'ARS';

    if (dir === 'corriente' || !withCuotas || cap <= 0 || n <= 0) {
      lastCalculatedCuota = 0;
      row.classList.add('hidden');
      return;
    }
    var cuota = calcFrenchInstallment(cap, tna, n);
    lastCalculatedCuota = cuota;
    U.byId('terCuotaCalcText').textContent = 'Cuota francesa est.: ' + U.formatCurrency(cuota, cur) + (tna > 0 ? ' (TNA ' + tna + '%)' : ' (sin interés)');
    row.classList.remove('hidden');
  }

  function syncTerceroModalUI() {
    var sub = U.byId('terSubtipo').value || 'bancario';
    var dir = U.byId('terDireccion').value || 'debemos';
    var isNew = !U.byId('terId').value;
    var isCorr = dir === 'corriente';
    var isCredit = sub === 'bancario' || sub === 'plan_ahorro';
    var isPersonal = sub === 'personal';

    // UVA solo para créditos y planes de ahorro
    U.byId('btnTerMonedaUva').classList.toggle('hidden', !isCredit);
    if (!isCredit && U.byId('terMoneda').value === 'UVA') {
      U.byId('terMoneda').value = 'ARS';
    }
    var cur = U.byId('terMoneda').value || 'ARS';

    var showPersonalToggle = isPersonal && !isCorr;
    U.byId('terPersonalCuotasToggleWrap').classList.toggle('hidden', !showPersonalToggle);
    var showCuotasFields = !isCorr && (isCredit || (isPersonal && U.byId('terPersonalConCuotas').checked));

    setChipActive('terSubtipoChips', sub);
    setChipActive('terDirChips', dir);
    setChipActive('terMonedaChips', cur);
    U.byId('terMontoWrap').classList.toggle('hidden', isCorr);
    U.byId('terMontoLabel').textContent = isPersonal ? 'Total prestado / deuda' : (cur === 'UVA' ? 'Capital inicial (UVA)' : 'Monto inicial / Capital');
    U.byId('terTasaWrap').classList.toggle('hidden', isCorr || (!isCredit && !U.byId('terPersonalConCuotas').checked));
    U.byId('terUvaRefWrap').classList.toggle('hidden', isCorr || cur !== 'UVA');
    U.byId('terCuotasWrap').classList.toggle('hidden', !showCuotasFields);
    U.byId('terCuotasPrevWrap').classList.toggle('hidden', !showCuotasFields);
    U.byId('terCuotaMontoWrap').classList.toggle('hidden', !showCuotasFields);
    U.byId('terDiaVencWrap').classList.toggle('hidden', !showCuotasFields);

    var showAcred = isNew && !isCorr && (Number(U.byId('terMontoInicial').value) || 0) > 0;
    U.byId('terAcreditarWrap').classList.toggle('hidden', !showAcred);
    U.byId('terAcreditarLabel').textContent = dir === 'debemos'
      ? 'Acreditar este dinero en una caja (ingreso)'
      : 'Descontar este préstamo de una caja (egreso)';
    U.byId('terAcreditarCuentaId').classList.toggle('hidden', !showAcred || !U.byId('terAcreditarCheck').checked);

    U.byId('terColorChips').querySelectorAll('.color-swatch').forEach(function (sw) {
      sw.classList.toggle('active', sw.dataset.val === U.byId('terColor').value);
    });
    updateTerceroCuotaCalc();
  }

  function openTerceroModal(id) {
    U.byId('terceroForm').reset();
    U.byId('terAcreditarCheck').checked = false;
    U.byId('terPersonalConCuotas').checked = false;
    var cajas = getCajas();
    U.byId('terAcreditarCuentaId').innerHTML = cajas.map(function (c) {
      return '<option value="' + U.escapeHtml(c.id) + '">' + (ACCOUNT_ICONS[c.tipo] || '💼') + ' ' + U.escapeHtml(c.nombre + ' (' + c.moneda + ')') + '</option>';
    }).join('');

    if (id) {
      var t = getTerceroById(id);
      if (!t) return;
      U.byId('terceroModalTitle').textContent = 'Editar Crédito / Tercero';
      U.byId('terId').value = t.id;
      U.byId('terSubtipo').value = t.subtipo || 'personal';
      U.byId('terDireccion').value = t.direccion || 'debemos';
      U.byId('terNombre').value = t.nombre || '';
      U.byId('terMoneda').value = t.moneda || 'ARS';
      U.byId('terMontoInicial').value = Number(t.monto_inicial) || 0;
      U.byId('terTasaAnual').value = Number(t.tasa_anual) || 0;
      U.byId('terValorUvaRef').value = Number(t.valor_uva_ref) || '';
      U.byId('terCuotasTotal').value = Number(t.cuotas_total) || 0;
      U.byId('terCuotasPrevias').value = Number(t.cuotas_pagadas_inicial) || 0;
      U.byId('terMontoCuota').value = Number(t.monto_cuota) || 0;
      U.byId('terDiaVenc').value = t.dia_vencimiento || '';
      U.byId('terColor').value = t.color || '#d97706';
      U.byId('terNotas').value = t.notas || '';
      if (t.subtipo === 'personal' && (Number(t.cuotas_total) > 0 || Number(t.dia_vencimiento) > 0 || Number(t.tasa_anual) > 0)) {
        U.byId('terPersonalConCuotas').checked = true;
      }
    } else {
      U.byId('terceroModalTitle').textContent = 'Nuevo Crédito / Tercero';
      U.byId('terId').value = '';
      U.byId('terSubtipo').value = 'bancario';
      U.byId('terDireccion').value = 'debemos';
      U.byId('terMoneda').value = 'ARS';
      U.byId('terMontoInicial').value = '0';
      U.byId('terTasaAnual').value = '0';
      U.byId('terValorUvaRef').value = '';
      U.byId('terCuotasTotal').value = '0';
      U.byId('terCuotasPrevias').value = '0';
      U.byId('terMontoCuota').value = '0';
      U.byId('terColor').value = '#d97706';
    }
    syncTerceroModalUI();
    UI.openModal('terceroModal');
  }

  function updateTerceroMovConversion() {
    var ter = getTerceroById(U.byId('tmTerceroId').value);
    var cta = getCuentaById(U.byId('tmCuentaId').value);
    var wrap = U.byId('tmConversionWrap');
    var prev = U.byId('tmConversionPreview');
    if (!ter || !cta) {
      wrap.classList.add('hidden');
      return { needsConv: false, tc: 0, payCur: (ter && ter.moneda) || 'ARS', montoCaja: Number(U.byId('tmMonto').value) || 0, intCaja: Number(U.byId('tmIntereses').value) || 0 };
    }
    var terCur = String(ter.moneda || 'ARS').toUpperCase();
    var payCur = cta.tipo === 'tarjeta' ? (terCur === 'USD' ? 'USD' : 'ARS') : String(cta.moneda || 'ARS').toUpperCase();
    var needsConv = terCur !== payCur;
    wrap.classList.toggle('hidden', !needsConv);
    var monto = Number(U.byId('tmMonto').value) || 0;
    var ints = Number(U.byId('tmIntereses').value) || 0;
    if (!needsConv) {
      return { needsConv: false, tc: 0, payCur: payCur, terCur: terCur, montoCaja: monto, intCaja: ints };
    }

    var lbl = U.byId('tmTipoCambioLabel');
    if (terCur === 'UVA' && payCur === 'ARS') lbl.textContent = 'Valor UVA hoy (ARS)';
    else if (terCur === 'USD' && payCur === 'ARS') lbl.textContent = 'Tipo de cambio (1 USD = ARS)';
    else lbl.textContent = 'Tipo de cambio (' + terCur + ' → ' + payCur + ')';

    var tc = Number(U.byId('tmTipoCambio').value) || 0;
    var factor = tc;
    var montoCaja = 0;
    var intCaja = 0;
    if (tc > 0) {
      if ((terCur === 'UVA' || terCur === 'USD') && payCur === 'ARS') {
        montoCaja = round2(monto * factor);
        intCaja = round2(ints * factor);
      } else if (terCur === 'ARS' && payCur === 'USD') {
        montoCaja = round2(monto / factor);
        intCaja = round2(ints / factor);
      } else if (terCur === 'UVA' && payCur === 'USD') {
        montoCaja = round2(monto * factor);
        intCaja = round2(ints * factor);
      } else {
        montoCaja = round2(monto * factor);
        intCaja = round2(ints * factor);
      }
      prev.textContent = 'Se ' + (U.byId('tmSentido').value === 'entrada' ? 'acreditarán ' : 'debitarán ') +
        U.formatCurrency(montoCaja + intCaja, payCur) + ' en ' + cta.nombre +
        (ints > 0 ? ' (' + U.formatCurrency(montoCaja, payCur) + ' cap. + ' + U.formatCurrency(intCaja, payCur) + ' int.)' : '');
    } else {
      prev.textContent = 'Ingresá la cotización para convertir ' + terCur + ' a ' + payCur + '.';
    }
    return { needsConv: true, tc: tc, payCur: payCur, terCur: terCur, montoCaja: montoCaja, intCaja: intCaja };
  }

  function syncTerceroMovUI() {
    var ter = getTerceroById(U.byId('tmTerceroId').value);
    var sentido = U.byId('tmSentido').value || 'salida';
    var terCur = (ter && ter.moneda) || 'ARS';
    var isCredit = Boolean(ter && (ter.subtipo === 'bancario' || ter.subtipo === 'plan_ahorro'));
    var hasCuotas = Boolean(ter && Number(ter.cuotas_total) > 0);
    var isPersonalOpen = Boolean(ter && ter.subtipo === 'personal' && !hasCuotas);

    setChipActive('tmSentidoChips', sentido);
    U.byId('tmInteresWrap').classList.toggle('hidden', !(sentido === 'salida' && (isCredit || (ter && Number(ter.tasa_anual) > 0))));
    U.byId('tmCuotaNumWrap').classList.toggle('hidden', !(sentido === 'salida' && hasCuotas));
    U.byId('tmCategoriaWrap').classList.toggle('hidden', !U.byId('tmContarGasto').checked);
    U.byId('tmMonedaBadge').textContent = terCur;
    U.byId('tmMontoLabel').textContent = isPersonalOpen
      ? (sentido === 'entrada' ? 'Monto cobro a cuenta *' : 'Monto pago a cuenta *')
      : (sentido === 'salida' && isCredit ? 'Capital cuota *' : 'Monto *');
    U.byId('tmConcepto').placeholder = isPersonalOpen
      ? (sentido === 'entrada' ? 'Ej: Pago a cuenta / reintegro' : 'Ej: Pago a cuenta / entrega')
      : 'Ej: Cuota 3, Pago super por Juan, Reintegro';

    // Sugerencia de interés mensual según TNA
    var sugWrap = U.byId('tmInteresSugWrap');
    if (sentido === 'salida' && ter && Number(ter.tasa_anual) > 0) {
      var sum = computeTerceroSummary(ter);
      if (sum.saldo < 0) {
        lastSuggestedInteres = round2(Math.abs(sum.saldo) * (Number(ter.tasa_anual) / 100) / 12);
        U.byId('tmInteresSugText').textContent = 'Interés mensual est. (TNA ' + ter.tasa_anual + '%): ' + U.formatCurrency(lastSuggestedInteres, terCur);
        sugWrap.classList.remove('hidden');
      } else {
        lastSuggestedInteres = 0;
        sugWrap.classList.add('hidden');
      }
    } else {
      lastSuggestedInteres = 0;
      sugWrap.classList.add('hidden');
    }

    var box = U.byId('tmCategoriaChips');
    var hid = U.byId('tmCategoria');
    box.innerHTML = MAIN_CATS_EGRESO.map(function (c) {
      return '<button type="button" class="chip-btn ' + (c.nombre === hid.value ? 'active' : '') + '" data-val="' + U.escapeHtml(c.nombre) + '">' +
        '<span class="cat-ic">' + U.escapeHtml(c.icono) + '</span><span>' + U.escapeHtml(c.nombre) + '</span></button>';
    }).join('');
    updateTerceroMovConversion();
  }

  function openTerceroMovModal(terceroId, sentido) {
    var ter = getTerceroById(terceroId);
    if (!ter) return;
    U.byId('terceroMovForm').reset();
    U.byId('tmTerceroId').value = ter.id;
    U.byId('tmSentido').value = sentido || 'salida';
    U.byId('tmModalTitle').textContent = (sentido === 'entrada' ? 'Cobrar / Recibir · ' : 'Pagar / Prestar · ') + ter.nombre;
    U.byId('tmFecha').value = U.getTodayISO();
    U.byId('tmIntereses').value = '0';
    U.byId('tmTipoCambio').value = (ter.moneda === 'UVA' && Number(ter.valor_uva_ref) > 0) ? ter.valor_uva_ref : '';

    var sum = computeTerceroSummary(ter);
    var isCredit = ter.subtipo === 'bancario' || ter.subtipo === 'plan_ahorro';
    if (sentido === 'salida' && ter.monto_cuota > 0) {
      U.byId('tmMonto').value = ter.monto_cuota;
    } else if (sentido === 'entrada' && sum.saldo > 0) {
      U.byId('tmMonto').value = sum.saldo;
    }
    if (sentido === 'salida' && ter.cuotas_total > 0) {
      U.byId('tmCuotaNum').value = sum.cuotasPagadas + 1;
      U.byId('tmConcepto').value = 'Cuota ' + (sum.cuotasPagadas + 1) + '/' + ter.cuotas_total + ' · ' + ter.nombre;
    }
    U.byId('tmContarGasto').checked = isCredit && sentido === 'salida' && ter.subtipo === 'plan_ahorro';
    U.byId('tmCategoria').value = ter.subtipo === 'plan_ahorro' ? 'Vehículo' : 'Otros';

    var cuentasOpts = '<option value="">Sin caja (solo estado de cuenta)</option>' +
      getCuentas().map(function (c) {
        var extra = c.tipo === 'tarjeta' ? ' (ARS/USD)' : (' (' + c.moneda + ')');
        return '<option value="' + U.escapeHtml(c.id) + '">' + (ACCOUNT_ICONS[c.tipo] || '💼') + ' ' + U.escapeHtml(c.nombre + extra) + '</option>';
      }).join('');
    var sel = U.byId('tmCuentaId');
    sel.innerHTML = cuentasOpts;
    var last = getLastUsedCuentaId();
    if (last && getCuentaById(last)) sel.value = last;
    else if (getCajas()[0]) sel.value = getCajas()[0].id;

    renderUserChips('tmPagadoPorChips', 'tmPagadoPor', getMyEmail());
    syncTerceroMovUI();
    UI.openModal('terceroMovModal');
  }

  function openTerceroEstadoModal(terceroId) {
    var ter = getTerceroById(terceroId);
    if (!ter) return;
    currentEstadoTerceroId = ter.id;
    var cur = String(ter.moneda || 'ARS').toUpperCase();
    var sum = computeTerceroSummary(ter);
    var salColor = sum.saldo < 0 ? 'var(--danger)' : (sum.saldo > 0 ? 'var(--success)' : 'var(--text-muted)');
    var salLbl = sum.saldo < 0 ? 'Debemos' : (sum.saldo > 0 ? 'Nos deben' : 'Al día');

    U.byId('teModalTitle').textContent = (TERCERO_ICONS[ter.subtipo] || '🤝') + ' ' + ter.nombre + (ter.tasa_anual > 0 ? ' (TNA ' + ter.tasa_anual + '%)' : '');
    U.byId('teSummaryBox').innerHTML =
      '<div class="gastos-kpi-pill"><div class="kpi-lbl">' + salLbl + '</div><div class="kpi-val" style="color:' + salColor + '">' + U.formatCurrency(Math.abs(sum.saldo), cur) + '</div></div>' +
      '<div class="gastos-kpi-pill"><div class="kpi-lbl">Pagado/Prest.</div><div class="kpi-val">' + U.formatCurrency(sum.totalPagado, cur) + '</div></div>' +
      '<div class="gastos-kpi-pill"><div class="kpi-lbl">Cobrado/Recib.</div><div class="kpi-val" style="color:var(--success)">' + U.formatCurrency(sum.totalCobrado, cur) + '</div></div>';

    var running = ter.direccion === 'debemos' ? -(Number(ter.monto_inicial) || 0) : (ter.direccion === 'nos_deben' ? (Number(ter.monto_inicial) || 0) : 0);
    var rows = [];
    if (ter.direccion !== 'corriente' && (Number(ter.monto_inicial) || 0) > 0) {
      rows.push(
        '<div class="te-mov-row">' +
          '<div class="te-mov-main"><div style="font-weight:700">Saldo / capital inicial</div><div class="text-muted" style="font-size:0.72rem">' + U.escapeHtml(TERCERO_LABELS[ter.subtipo] || '') + '</div></div>' +
          '<div class="te-mov-right"><div style="font-weight:800">' + U.formatCurrency(ter.monto_inicial, cur) + '</div><div class="text-muted" style="font-size:0.7rem">Saldo: ' + U.formatCurrency(running, cur) + '</div></div>' +
        '</div>'
      );
    }

    sum.movs.forEach(function (g) {
      var sen = String(g.tercero_sentido || '');
      var effM = getEffectiveTerceroAmount(g, cur);
      if (sen === 'salida') running = round2(running + effM);
      else if (sen === 'entrada') running = round2(running - effM);
      var cta = getCuentaById(g.cuenta_id);
      var meta = [U.formatDateEs(getGastoDate(g))];
      if (cta) meta.push(cta.nombre);
      if (sen === 'interes') meta.push('Interés (gasto)');
      else if (sen === 'desembolso_entrada' || sen === 'desembolso_salida') meta.push('Desembolso caja');
      else if (g.tipo === 'Gasto') meta.push('En gastos');
      if (String(g.moneda || 'ARS').toUpperCase() !== cur && Number(g.monto_destino) > 0) {
        meta.push(U.formatCurrency(g.monto, g.moneda) + (g.tipo_cambio > 0 ? ' · TC ' + g.tipo_cambio : ''));
      }

      var amtColor = sen === 'entrada' ? 'var(--success)' : (sen === 'interes' ? 'var(--warning)' : 'var(--text-main)');
      var sign = (sen === 'entrada' || sen === 'desembolso_entrada') ? '+ ' : '− ';
      rows.push(
        '<div class="te-mov-row">' +
          '<div class="te-mov-main"><div style="font-weight:700">' + U.escapeHtml(g.concepto) + '</div><div class="text-muted" style="font-size:0.72rem">' + U.escapeHtml(meta.join(' · ')) + '</div></div>' +
          '<div class="te-mov-right"><div style="font-weight:800;color:' + amtColor + '">' + sign + U.formatCurrency(effM, cur) + '</div>' +
          (sen === 'salida' || sen === 'entrada' ? '<div class="text-muted" style="font-size:0.7rem">Saldo: ' + U.formatCurrency(running, cur) + '</div>' : '') +
          '</div>' +
        '</div>'
      );
    });

    U.byId('teListBody').innerHTML = rows.length ? rows.join('') : '<div class="text-muted" style="padding:0.6rem">Sin movimientos registrados todavía.</div>';
    UI.openModal('terceroEstadoModal');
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
    U.byId('btnAddCuenta').addEventListener('click', function () { returnTargetAfterCuenta = ''; openCuentaModal(null, 'efectivo'); });
    U.byId('btnAddTarjeta').addEventListener('click', function () { returnTargetAfterCuenta = ''; openCuentaModal(null, 'tarjeta'); });

    // Chips Tipo (4 en 1 línea)
    bindChipGroup('gasTipoChips', 'gasTipo', function (newTipo) {
      var keepCta = lastValidOriginCuentaId || U.byId('gasCuentaId').value;
      lastValidOriginCuentaId = renderAccountSelect('gasCuentaId', keepCta, {
        onlyCajas: newTipo === 'Transferencia', includeNew: true
      });
      if (!U.byId('gasId').value) {
        U.byId('gasEstado').value = newTipo === 'Vencimiento' ? 'pendiente' : 'pagado';
      }
      if (newTipo !== 'Transferencia') {
        U.byId('gasCategoria').value = newTipo === 'Ingreso' ? 'Sueldo' : 'Hogar';
      }
      syncGastoModalUI('');
    });

    // Selects de Cuenta (con opción __NEW__ integrada)
    U.byId('gasCuentaId').addEventListener('change', function (e) {
      if (e.target.value === '__NEW__') {
        e.target.value = lastValidOriginCuentaId;
        returnTargetAfterCuenta = 'origin';
        openCuentaModal(null, 'efectivo');
        return;
      }
      lastValidOriginCuentaId = e.target.value;
      syncGastoModalUI(U.byId('gasConceptoSelect').value === '__NEW__' ? U.byId('gasConceptoCustom').value : U.byId('gasConceptoSelect').value);
    });
    U.byId('gasCuentaDestinoId').addEventListener('change', function (e) {
      if (e.target.value === '__NEW__') {
        e.target.value = lastValidDestCuentaId;
        returnTargetAfterCuenta = 'dest';
        openCuentaModal(null, 'efectivo');
        return;
      }
      lastValidDestCuentaId = e.target.value;
      updateTransferFx('monto');
    });

    // Botón swap moneda para tarjeta multimoneda
    U.byId('btnGasMonedaSwap').addEventListener('click', function () {
      var cur = String(U.byId('gasMoneda').value || 'ARS').toUpperCase();
      U.byId('gasMoneda').value = cur === 'USD' ? 'ARS' : 'USD';
      updateMonedaIndicator();
      updateCuotasPreview();
    });

    bindChipGroup('gasCuotasChips', 'gasCuotas', updateCuotasPreview);
    bindChipGroup('gasCuotasModoChips', 'gasCuotasModo', updateCuotasPreview);
    bindChipGroup('gasCategoriaChips', 'gasCategoria', function (newCat) {
      renderConceptoSelect(newCat, U.byId('gasTipo').value, '');
    });
    bindChipGroup('gasPagadoPorChips', 'gasPagadoPor');
    bindChipGroup('gasEstadoChips', 'gasEstado');

    // Select de Concepto con opción __NEW__
    U.byId('gasConceptoSelect').addEventListener('change', function (e) {
      var custom = U.byId('gasConceptoCustom');
      if (e.target.value === '__NEW__') {
        custom.classList.remove('hidden');
        custom.required = true;
        custom.focus();
      } else {
        custom.value = '';
        custom.classList.add('hidden');
        custom.required = false;
      }
    });

    // Gestión de Préstamos / Terceros
    U.byId('prestamosFilterChips').addEventListener('click', function (e) {
      var btn = e.target.closest('.chip-btn');
      if (!btn) return;
      activePrestamosFilter = btn.dataset.val || 'todos';
      renderPrestamos();
    });
    U.byId('btnAddTercero').addEventListener('click', function () { openTerceroModal(); });
    bindChipGroup('terSubtipoChips', 'terSubtipo', syncTerceroModalUI);
    bindChipGroup('terDirChips', 'terDireccion', syncTerceroModalUI);
    bindChipGroup('terMonedaChips', 'terMoneda', syncTerceroModalUI);
    U.byId('terMontoInicial').addEventListener('input', syncTerceroModalUI);
    U.byId('terTasaAnual').addEventListener('input', updateTerceroCuotaCalc);
    U.byId('terCuotasTotal').addEventListener('input', updateTerceroCuotaCalc);
    U.byId('terPersonalConCuotas').addEventListener('change', syncTerceroModalUI);
    U.byId('btnTerUseCalcCuota').addEventListener('click', function () {
      if (lastCalculatedCuota > 0) U.byId('terMontoCuota').value = lastCalculatedCuota;
    });
    U.byId('terAcreditarCheck').addEventListener('change', syncTerceroModalUI);
    U.byId('terColorChips').addEventListener('click', function (e) {
      var sw = e.target.closest('.color-swatch');
      if (!sw) return;
      U.byId('terColor').value = sw.dataset.val;
      syncTerceroModalUI();
    });
    U.byId('terceroForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var idVal = U.byId('terId').value;
      var isNew = !idVal;
      var sub = U.byId('terSubtipo').value || 'personal';
      var dir = U.byId('terDireccion').value || 'debemos';
      var mon = U.byId('terMoneda').value || 'ARS';
      var isCredit = sub === 'bancario' || sub === 'plan_ahorro';
      var withCuotas = isCredit || U.byId('terPersonalConCuotas').checked;
      var montoIni = dir === 'corriente' ? 0 : (Number(U.byId('terMontoInicial').value) || 0);
      var uvaRef = mon === 'UVA' ? (Number(U.byId('terValorUvaRef').value) || 0) : 0;
      var acredit = isNew && dir !== 'corriente' && U.byId('terAcreditarCheck').checked && U.byId('terAcreditarCuentaId').value;
      var acreditCta = acredit ? getCuentaById(U.byId('terAcreditarCuentaId').value) : null;
      var desConv = Boolean(acreditCta && mon === 'UVA' && String(acreditCta.moneda || 'ARS') === 'ARS' && uvaRef > 0);

      var payload = {
        id: isNew ? U.uid('ter') : idVal,
        _isNew: isNew,
        nombre: U.byId('terNombre').value.trim(),
        subtipo: sub,
        direccion: dir,
        moneda: mon,
        monto_inicial: montoIni,
        tasa_anual: (isCredit || withCuotas) ? (Number(U.byId('terTasaAnual').value) || 0) : 0,
        valor_uva_ref: uvaRef,
        cuotas_total: withCuotas ? (Number(U.byId('terCuotasTotal').value) || 0) : 0,
        cuotas_pagadas_inicial: withCuotas ? (Number(U.byId('terCuotasPrevias').value) || 0) : 0,
        monto_cuota: withCuotas ? (Number(U.byId('terMontoCuota').value) || 0) : 0,
        dia_vencimiento: withCuotas ? (Number(U.byId('terDiaVenc').value) || 0) : 0,
        color: U.byId('terColor').value || '#d97706',
        notas: U.byId('terNotas').value.trim(),
        acreditar_cuenta_id: acredit ? U.byId('terAcreditarCuentaId').value : '',
        desembolso_id: acredit ? U.uid('gas') : '',
        desembolso_monto_caja: desConv ? round2(montoIni * uvaRef) : 0,
        desembolso_moneda_caja: desConv ? 'ARS' : '',
        fecha_desembolso: U.getTodayISO()
      };
      if (!payload.nombre) { UI.showToast('Ingresá un nombre.'); return; }
      UI.closeModal('terceroModal');
      SYNC.mutate('gastos_saveTercero', payload);
      UI.showToast(isNew ? 'Registro creado' : 'Actualizado');
    });

    bindChipGroup('tmSentidoChips', 'tmSentido', syncTerceroMovUI);
    bindChipGroup('tmCategoriaChips', 'tmCategoria');
    bindChipGroup('tmPagadoPorChips', 'tmPagadoPor');
    U.byId('tmContarGasto').addEventListener('change', syncTerceroMovUI);
    U.byId('tmCuentaId').addEventListener('change', updateTerceroMovConversion);
    U.byId('tmMonto').addEventListener('input', updateTerceroMovConversion);
    U.byId('tmIntereses').addEventListener('input', updateTerceroMovConversion);
    U.byId('tmTipoCambio').addEventListener('input', updateTerceroMovConversion);
    U.byId('btnTmUseInteresSug').addEventListener('click', function () {
      if (lastSuggestedInteres > 0) {
        U.byId('tmIntereses').value = lastSuggestedInteres;
        updateTerceroMovConversion();
      }
    });
    U.byId('terceroMovForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var terId = U.byId('tmTerceroId').value;
      var ter = getTerceroById(terId);
      var monto = Number(U.byId('tmMonto').value) || 0;
      var intereses = Number(U.byId('tmIntereses').value) || 0;
      if (monto <= 0 && intereses <= 0) { UI.showToast('Ingresá un monto mayor a 0.'); return; }
      var conv = updateTerceroMovConversion();
      if (conv.needsConv && conv.tc <= 0) {
        UI.showToast('Ingresá la cotización / valor UVA para convertir a ' + conv.payCur + '.');
        return;
      }
      var ctaId = U.byId('tmCuentaId').value || '';
      if (ctaId) setLastUsedCuentaId(ctaId);
      var payload = {
        id: U.uid('gas'),
        intereses_id: intereses > 0 ? U.uid('gas') : '',
        tercero_id: terId,
        sentido: U.byId('tmSentido').value || 'salida',
        cuenta_id: ctaId,
        monto: monto,
        intereses: intereses,
        moneda: (ter && ter.moneda) || 'ARS',
        moneda_caja: conv.payCur,
        monto_caja: conv.needsConv ? conv.montoCaja : monto,
        monto_destino: conv.needsConv ? monto : 0,
        tipo_cambio: conv.needsConv ? conv.tc : 0,
        intereses_caja: conv.needsConv ? conv.intCaja : intereses,
        intereses_destino: conv.needsConv ? intereses : 0,
        fecha: U.byId('tmFecha').value || U.getTodayISO(),
        concepto: U.byId('tmConcepto').value.trim(),
        cuota_actual: Number(U.byId('tmCuotaNum').value) || 0,
        cuotas_total: ter ? (Number(ter.cuotas_total) || 0) : 0,
        contar_gasto: U.byId('tmContarGasto').checked,
        categoria: U.byId('tmCategoria').value || 'Otros',
        pagado_por: U.byId('tmPagadoPor').value || getMyEmail(),
        notas: U.byId('tmNotas').value.trim()
      };
      UI.closeModal('terceroMovModal');
      SYNC.mutate('gastos_saveTerceroMov', payload);
      UI.showToast('Movimiento registrado');
    });

    U.byId('btnTeQuickPagar').addEventListener('click', function () {
      UI.closeModal('terceroEstadoModal');
      if (currentEstadoTerceroId) openTerceroMovModal(currentEstadoTerceroId, 'salida');
    });
    U.byId('btnTeQuickCobrar').addEventListener('click', function () {
      UI.closeModal('terceroEstadoModal');
      if (currentEstadoTerceroId) openTerceroMovModal(currentEstadoTerceroId, 'entrada');
    });

    // Gestión de conceptos en Resumen
    U.byId('btnResumenAddCatToggle').addEventListener('click', function () {
      var bar = U.byId('resumenNewCatBar');
      bar.classList.toggle('hidden');
      if (!bar.classList.contains('hidden')) U.byId('resumenNewCatInput').focus();
    });
    U.byId('btnResumenNewCatSave').addEventListener('click', function () {
      var inputEl = U.byId('resumenNewCatInput');
      var nombre = String(inputEl.value || '').trim();
      var padre = U.byId('resumenNewCatParent').value || 'Otros';
      if (!nombre) { UI.showToast('Escribí un nombre de concepto.'); return; }
      var isIng = padre === 'Sueldo' || padre === 'Honorarios';
      ensureConceptoPersisted(nombre, padre, isIng ? 'Ingreso' : 'Gasto');
      inputEl.value = '';
      U.byId('resumenNewCatBar').classList.add('hidden');
      UI.showToast('Concepto "' + nombre + '" guardado en ' + padre);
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
      if (!cuentaId || cuentaId === '__NEW__') {
        UI.showToast('Seleccioná o creá una cuenta.');
        return;
      }
      var cta = getCuentaById(cuentaId);
      var onCard = Boolean(cta && String(cta.tipo || '').toLowerCase() === 'tarjeta');
      var montoInput = Number(U.byId('gasMonto').value) || 0;
      if (montoInput <= 0) { UI.showToast('Ingresá un monto mayor a 0.'); return; }

      var fecha = U.byId('gasFechaVenc').value || U.getTodayISO();
      var pagadoPor = U.byId('gasPagadoPor').value || getMyEmail();
      var moneda = cta && !onCard ? (cta.moneda || 'ARS') : (U.byId('gasMoneda').value || 'ARS');
      var notas = U.byId('gasNotas').value.trim();

      setLastUsedCuentaId(cuentaId);

      if (tipo === 'Transferencia') {
        var destId = U.byId('gasCuentaDestinoId').value;
        var dstCta = getCuentaById(destId);
        if (!destId || destId === '__NEW__' || cuentaId === destId) {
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
        var autoConcepto = U.byId('gasConceptoCustom').value.trim() || ('Transferencia ' + (cta ? cta.nombre : '') + ' → ' + (dstCta ? dstCta.nombre : ''));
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

      var categoria = normalizeMainCategory(U.byId('gasCategoria').value, tipo);
      var selConc = U.byId('gasConceptoSelect').value;
      var concepto = selConc === '__NEW__' ? U.byId('gasConceptoCustom').value.trim() : String(selConc || '').trim();
      if (!concepto) { UI.showToast('Elegí o escribí un concepto.'); return; }

      // Guardar automáticamente nuevos conceptos bajo la categoría seleccionada
      ensureConceptoPersisted(concepto, categoria, tipo);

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
      if (returnTargetAfterCuenta === 'origin') {
        returnTargetAfterCuenta = '';
        lastValidOriginCuentaId = renderAccountSelect('gasCuentaId', payload.id, {
          onlyCajas: U.byId('gasTipo').value === 'Transferencia', includeNew: true
        });
        syncGastoModalUI(U.byId('gasConceptoSelect').value === '__NEW__' ? U.byId('gasConceptoCustom').value : U.byId('gasConceptoSelect').value);
      } else if (returnTargetAfterCuenta === 'dest') {
        returnTargetAfterCuenta = '';
        lastValidDestCuentaId = renderAccountSelect('gasCuentaDestinoId', payload.id, {
          onlyCajas: true, excludeId: U.byId('gasCuentaId').value, includeNew: true
        });
        updateTransferFx('monto');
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
      var ctaPago = U.byId('ptCuentaPagoId').value;
      setLastUsedCuentaId(ctaPago);
      var payload = {
        id: U.uid('pgtc'),
        tarjeta_id: U.byId('ptTarjetaId').value,
        cuenta_pago_id: ctaPago,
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
          tipo: 'Vencimiento', concepto: g.concepto, categoria: normalizeMainCategory(g.categoria, g.tipo),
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
            '<p>Este movimiento pertenece a un plan de <strong>' + gDel.cuotas_total + ' cuotas</strong>.</p><p class="text-muted">Se eliminará esta cuota del plan.</p>',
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
        returnTargetAfterCuenta = '';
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
        UI.openConfirm('Quitar concepto', '<p>¿Quitar este concepto del desplegable? Los movimientos ya guardados no se borran.</p>', 'Quitar', function () {
          SYNC.mutate('gastos_deleteCategoria', { id: id });
          UI.showToast('Concepto quitado');
        });
      } else if (act === 'edit-ter') {
        openTerceroModal(id);
      } else if (act === 'delete-ter') {
        UI.openConfirm('Eliminar crédito / tercero', '<p>¿Eliminar de la lista? Los movimientos históricos se conservan.</p>', 'Eliminar', function () {
          SYNC.mutate('gastos_deleteTercero', { id: id });
          UI.showToast('Eliminado');
        });
      } else if (act === 'ter-pagar') {
        openTerceroMovModal(id, 'salida');
      } else if (act === 'ter-cobrar') {
        openTerceroMovModal(id, 'entrada');
      } else if (act === 'ter-estado') {
        openTerceroEstadoModal(id);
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
    computeMonthAnalysis: computeMonthAnalysis,
    computeTerceroSummary: computeTerceroSummary,
    calcFrenchInstallment: calcFrenchInstallment,
    normalizeMainCategory: normalizeMainCategory,
    getConceptosForCategory: getConceptosForCategory
  };
})();
