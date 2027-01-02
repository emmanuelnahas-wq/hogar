/**
 * HOGAR — Módulo Comidas: Plan Semanal, Base de Menús y Cálculo de Ingredientes (js/modules/comidas.js v2.19)
 */
(function () {
  'use strict';

  var U = window.HogarUtils;
  var SYNC = window.HogarSync;
  var UI = window.HogarUI;

  var DIAS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
  var DEFAULT_PLATES_KEY = 'hogar_comidas_default_plates_v1';
  var ING_UNITS = ['', 'g', 'kg', 'ml', 'L', 'u', 'paq', 'lata', 'atado', 'taza', 'cda', 'feta', 'tapa'];

  var getState = null;
  var onDataChanged = null;
  var activeSubtab = 'plan';
  var currentMondayISO = U.getMondayISO(new Date());
  var menuFilterCat = 'Todas';
  var menuSearch = '';
  var defaultPlates = loadInitialDefaultPlates();

  function loadInitialDefaultPlates() {
    var saved = Number(U.safeGet(DEFAULT_PLATES_KEY));
    if (saved >= 1 && saved <= 50) return Math.round(saved);
    return 4;
  }

  function resolveDefaultPlatesFromState() {
    var saved = Number(U.safeGet(DEFAULT_PLATES_KEY));
    if (saved >= 1 && saved <= 50) {
      defaultPlates = Math.round(saved);
      return defaultPlates;
    }
    var st = getState ? getState() : null;
    var activeUsers = st && Array.isArray(st.usuarios)
      ? st.usuarios.filter(function (u) { return U.toBool(u.activo, true); }).length
      : 0;
    if (activeUsers >= 1 && activeUsers <= 12) {
      defaultPlates = activeUsers;
    } else {
      defaultPlates = 4;
    }
    return defaultPlates;
  }

  function setDefaultPlates(nextVal) {
    defaultPlates = Math.max(1, Math.min(50, Math.round(Number(nextVal) || 4)));
    U.safeSet(DEFAULT_PLATES_KEY, String(defaultPlates));
    var lbl = U.byId('comidasDefaultPlatesVal');
    if (lbl) lbl.textContent = String(defaultPlates);
  }

  function getComidasData() {
    var st = getState ? getState() : null;
    return (st && st.comidas) || { menus: [], plan: [] };
  }

  function normalizeUnitToken(rawUnit) {
    var u = String(rawUnit || '').trim().toLowerCase().replace(/\.$/, '');
    if (!u) return '';
    if (u === 'g' || u === 'gr' || u === 'grs' || u === 'gramo' || u === 'gramos') return 'g';
    if (u === 'kg' || u === 'kilo' || u === 'kilos' || u === 'kilogramo' || u === 'kilogramos') return 'kg';
    if (u === 'ml' || u === 'cc' || u === 'mililitro' || u === 'mililitros') return 'ml';
    if (u === 'l' || u === 'lt' || u === 'lts' || u === 'litro' || u === 'litros') return 'L';
    if (u === 'u' || u === 'un' || u === 'unid' || u === 'unidad' || u === 'unidades') return 'u';
    if (u === 'paq' || u === 'paquete' || u === 'paquetes') return 'paq';
    if (u === 'lata' || u === 'latas') return 'lata';
    if (u === 'atado' || u === 'atados') return 'atado';
    if (u === 'taza' || u === 'tazas') return 'taza';
    if (u === 'cda' || u === 'cdas' || u === 'cucharada' || u === 'cucharadas') return 'cda';
    if (u === 'feta' || u === 'fetas') return 'feta';
    if (u === 'tapa' || u === 'tapas') return 'tapa';
    return u;
  }

  function parseNumberToken(s) {
    var num = parseFloat(String(s || '').replace(',', '.'));
    return isFinite(num) && num > 0 ? num : null;
  }

  function parseAmountAndUnit(rawAmt) {
    var clean = String(rawAmt || '').trim();
    if (!clean) return { cantidad: '', unidad: '' };
    var m = clean.match(/^(\d+(?:[.,]\d+)?)\s*([a-zA-ZáéíóúÁÉÍÓÚñÑ.]+)?$/);
    if (!m) return { cantidad: '', unidad: '' };
    var num = parseNumberToken(m[1]);
    if (num === null) return { cantidad: '', unidad: '' };
    return { cantidad: num, unidad: normalizeUnitToken(m[2] || '') };
  }

  /**
   * Parsea string de ingredientes soportando:
   * - Canónico: "Carne para milanesa: 800 g"
   * - Paréntesis: "Carne (800 g)"
   * - Prefijo natural: "800 g carne", "4 huevos", "1,5 kg papas"
   * - Texto libre: "Sal"
   */
  function parseIngredientsString(str) {
    var raw = String(str || '').trim();
    if (!raw) return [];
    var parts = raw.replace(/(\d),(\d)/g, '$1.$2').split(/[,\n]/);
    var out = [];

    parts.forEach(function (part) {
      var token = part.trim();
      if (!token) return;

      // 1) Formato canónico: Nombre: cantidad unidad
      var colonIdx = token.indexOf(':');
      if (colonIdx !== -1) {
        var cName = token.slice(0, colonIdx).trim();
        var cRest = token.slice(colonIdx + 1).trim();
        var cParsed = parseAmountAndUnit(cRest);
        if (cName) {
          out.push({ nombre: cName, cantidad: cParsed.cantidad, unidad: cParsed.unidad });
          return;
        }
      }

      // 2) Formato paréntesis: Nombre (cantidad unidad)
      var parenMatch = token.match(/^(.+?)\s*\(\s*(\d+(?:[.,]\d+)?\s*[a-zA-ZáéíóúÁÉÍÓÚñÑ.]*)\s*\)$/);
      if (parenMatch) {
        var pName = parenMatch[1].trim();
        var pParsed = parseAmountAndUnit(parenMatch[2]);
        if (pName && pParsed.cantidad !== '') {
          out.push({ nombre: pName, cantidad: pParsed.cantidad, unidad: pParsed.unidad });
          return;
        }
      }

      // 3) Formato prefijo natural: "800 g carne" o "4 huevos"
      var prefixMatch = token.match(/^(\d+(?:[.,]\d+)?)\s*(g|gr|grs|gramos?|kg|kilos?|ml|cc|l|lt|lts|litros?|u|un|unid|unidad(?:es)?|paq|paquetes?|latas?|atados?|tazas?|cdas?|cucharadas?|fetas?|tapas?)?\s+(.+)$/i);
      if (prefixMatch) {
        var nVal = parseNumberToken(prefixMatch[1]);
        var nUnit = normalizeUnitToken(prefixMatch[2] || '');
        var nName = prefixMatch[3].trim();
        if (nName && nVal !== null) {
          out.push({ nombre: nName, cantidad: nVal, unidad: nUnit });
          return;
        }
      }

      // 4) Texto libre sin cantidad
      out.push({ nombre: token, cantidad: '', unidad: '' });
    });

    return out;
  }

  function serializeIngredientsRows(rows) {
    return (rows || []).map(function (r) {
      var nombre = String((r && r.nombre) || '').replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
      if (!nombre) return '';
      var qtyNum = parseNumberToken(r.cantidad);
      var unit = normalizeUnitToken(r.unidad || '');
      if (qtyNum === null) return nombre;
      var qtyStr = Number.isInteger(qtyNum) ? String(qtyNum) : String(Math.round(qtyNum * 100) / 100);
      return nombre + ': ' + qtyStr + (unit ? ' ' + unit : '');
    }).filter(Boolean).join(', ');
  }

  function toBaseUnit(qty, unidad) {
    var u = normalizeUnitToken(unidad);
    if (u === 'kg') return { baseUnit: 'g', value: qty * 1000 };
    if (u === 'L') return { baseUnit: 'ml', value: qty * 1000 };
    if (u === '' || u === 'u') return { baseUnit: 'u', value: qty };
    return { baseUnit: u, value: qty };
  }

  function formatCleanNumber(n) {
    var rounded = Math.round(n * 100) / 100;
    return Number.isInteger(rounded) ? String(rounded) : String(rounded).replace(/\.?0+$/, '');
  }

  function formatAggregatedQuantity(baseUnit, totalVal) {
    if (baseUnit === 'g' || baseUnit === 'ml') {
      var step = totalVal < 500 ? 10 : 50;
      var rounded = Math.ceil((totalVal - 1e-9) / step) * step;
      if (rounded >= 1000) {
        var bigUnit = baseUnit === 'g' ? 'kg' : 'L';
        return formatCleanNumber(rounded / 1000) + ' ' + bigUnit;
      }
      return String(rounded) + ' ' + baseUnit;
    }
    if (baseUnit === 'u') {
      return String(Math.ceil(totalVal - 1e-9));
    }
    var ceilVal = Math.ceil(totalVal - 1e-9);
    var pluralMap = {
      lata: 'latas',
      tapa: 'tapas',
      feta: 'fetas',
      atado: 'atados',
      taza: 'tazas',
      cda: 'cdas',
      paq: 'paq'
    };
    var label = (ceilVal > 1 && pluralMap[baseUnit]) ? pluralMap[baseUnit] : baseUnit;
    return String(ceilVal) + ' ' + label;
  }

  function normalizeModalidad(val) {
    var m = String(val || '').trim().toLowerCase();
    if (m === 'delivery') return 'delivery';
    if (m === 'afuera') return 'afuera';
    return 'casa';
  }

  function isSlotOccupied(slot) {
    return Boolean(slot && (slot.menu_nombre || normalizeModalidad(slot.modalidad) !== 'casa'));
  }

  function formatSlotMealLabel(slot) {
    if (!slot) return '';
    var mod = normalizeModalidad(slot.modalidad);
    var name = String(slot.menu_nombre || '').trim();
    if (mod === 'delivery') return name ? ('🛵 Delivery · ' + name) : '🛵 Delivery';
    if (mod === 'afuera') return name ? ('🍽️ Fuera · ' + name) : '🍽️ Fuera de casa';
    return name;
  }

  /**
   * Agrega y escala los ingredientes de una semana según platos planificados vs porciones_base del menú.
   */
  function aggregateWeekIngredients(weekSlots, menus, fallbackPlates) {
    var defPlates = Math.max(1, Number(fallbackPlates) || 4);
    var menuById = {};
    (menus || []).forEach(function (m) { menuById[m.id] = m; });

    var buckets = {};
    var missingRecipeCount = 0;
    var skippedOutCount = 0;

    (weekSlots || []).forEach(function (slot) {
      if (!isSlotOccupied(slot)) return;
      if (normalizeModalidad(slot.modalidad) !== 'casa') {
        skippedOutCount++;
        return;
      }
      var menu = slot.menu_id ? menuById[slot.menu_id] : null;
      if (!menu || !menu.ingredientes) {
        missingRecipeCount++;
        return;
      }
      var slotPlates = Math.max(1, Number(slot.platos) || defPlates);
      var basePlates = Math.max(1, Number(menu.porciones_base) || 4);
      var factor = slotPlates / basePlates;

      parseIngredientsString(menu.ingredientes).forEach(function (ing) {
        var cleanName = String(ing.nombre || '').trim();
        if (!cleanName) return;
        var key = cleanName.toLowerCase();
        if (!buckets[key]) {
          buckets[key] = { nombre: cleanName, units: {}, unquantCount: 0 };
        }
        if (ing.cantidad === '' || ing.cantidad === null || ing.cantidad === undefined) {
          buckets[key].unquantCount++;
        } else {
          var conv = toBaseUnit(Number(ing.cantidad) * factor, ing.unidad);
          if (!buckets[key].units[conv.baseUnit]) {
            buckets[key].units[conv.baseUnit] = 0;
          }
          buckets[key].units[conv.baseUnit] += conv.value;
        }
      });
    });

    var items = [];
    Object.keys(buckets).sort().forEach(function (key) {
      var b = buckets[key];
      var unitKeys = Object.keys(b.units);
      var qtyParts = unitKeys.map(function (bu) {
        return formatAggregatedQuantity(bu, b.units[bu]);
      });
      var finalQty = '';
      if (qtyParts.length > 0) {
        finalQty = qtyParts.join(' + ');
      } else if (b.unquantCount >= 2) {
        finalQty = String(b.unquantCount);
      }
      items.push({
        texto: b.nombre,
        cantidad: finalQty,
        categoria: ''
      });
    });

    items.sort(function (a, b) {
      return a.texto.localeCompare(b.texto, 'es');
    });

    return { items: items, missingRecipeCount: missingRecipeCount, skippedOutCount: skippedOutCount };
  }

  function formatIngredientDisplay(ing) {
    if (ing.cantidad === '' || ing.cantidad === null || ing.cantidad === undefined) {
      return ing.nombre;
    }
    var qStr = formatCleanNumber(Number(ing.cantidad));
    return ing.nombre + ' (' + qStr + (ing.unidad ? ' ' + ing.unidad : '') + ')';
  }

  function switchSubtab(name) {
    activeSubtab = name;
    document.querySelectorAll('[data-comidas-tab]').forEach(function (b) {
      b.classList.toggle('active', b.dataset.comidasTab === name);
    });
    document.querySelectorAll('.comidas-subview').forEach(function (s) {
      s.classList.toggle('active', s.id === 'comidas-sub-' + name);
    });
    render();
  }

  function getSlot(semanaISO, diaIdx, momento) {
    return getComidasData().plan.find(function (p) {
      return p.semana_inicio === semanaISO && Number(p.dia_semana) === diaIdx && p.momento === momento;
    }) || null;
  }

  function getTodayMeals() {
    var now = new Date();
    var monday = U.getMondayISO(now);
    var dayJs = now.getDay();
    var dayIdx = dayJs === 0 ? 6 : dayJs - 1;
    var alm = getSlot(monday, dayIdx, 'Almuerzo');
    var cen = getSlot(monday, dayIdx, 'Cena');
    return {
      almuerzo: formatSlotMealLabel(alm),
      cena: formatSlotMealLabel(cen)
    };
  }

  function pickRandomMenu(excludeIds, momento) {
    var menus = getComidasData().menus.filter(function (m) {
      if (excludeIds && excludeIds[m.id]) return false;
      if (momento && m.momento && m.momento !== 'Almuerzo/Cena' && m.momento !== momento) return false;
      return true;
    });
    if (!menus.length) {
      menus = getComidasData().menus.filter(function (m) {
        return !momento || !m.momento || m.momento === 'Almuerzo/Cena' || m.momento === momento;
      });
    }
    if (!menus.length) menus = getComidasData().menus;
    if (!menus.length) return null;
    return menus[Math.floor(Math.random() * menus.length)];
  }

  function renderPlan() {
    var monDate = U.fromISO(currentMondayISO);
    var sunDate = new Date(monDate.getFullYear(), monDate.getMonth(), monDate.getDate() + 6);
    U.byId('comidasWeekLabel').textContent = U.formatDateEs(currentMondayISO) + ' - ' + U.formatDateEs(U.toISO(sunDate));

    var lbl = U.byId('comidasDefaultPlatesVal');
    if (lbl) lbl.textContent = String(defaultPlates);

    var todayISO = U.getTodayISO();
    var html = '';

    function renderSlotRowHTML(diaIdx, momento, slot) {
      var mod = normalizeModalidad(slot && slot.modalidad);
      var occupied = isSlotOccupied(slot);
      var displayName = slot && slot.menu_nombre
        ? slot.menu_nombre
        : (mod === 'delivery' ? 'Delivery' : mod === 'afuera' ? 'Fuera de casa' : 'Elegir plato...');
      var modeBadge = mod === 'delivery'
        ? '<span class="meal-slot-mode mode-delivery">🛵 Delivery</span>'
        : (mod === 'afuera' ? '<span class="meal-slot-mode mode-afuera">🍽️ Fuera</span>' : '');
      return (
        '<div class="meal-slot-row">' +
          '<span class="meal-slot-label">' + momento + '</span>' +
          '<div class="meal-slot-value ' + (occupied ? '' : 'empty') + '" data-comidas-action="edit-slot" data-dia="' + diaIdx + '" data-momento="' + momento + '">' +
            modeBadge + U.escapeHtml(displayName) +
          '</div>' +
          (occupied
            ? '<span class="meal-slot-plates" data-comidas-action="edit-slot" data-dia="' + diaIdx + '" data-momento="' + momento + '" title="Cantidad de platos">🍽️ ' + (Number(slot.platos) || defaultPlates) + '</span>'
            : '') +
          '<button type="button" class="icon-btn" style="min-width:36px;min-height:36px" data-comidas-action="random-slot" data-dia="' + diaIdx + '" data-momento="' + momento + '" title="Sugerir al azar">🎲</button>' +
        '</div>'
      );
    }

    for (var i = 0; i < 7; i++) {
      var dObj = new Date(monDate.getFullYear(), monDate.getMonth(), monDate.getDate() + i);
      var iso = U.toISO(dObj);
      var alm = getSlot(currentMondayISO, i, 'Almuerzo');
      var cen = getSlot(currentMondayISO, i, 'Cena');

      html +=
        '<div class="meal-day-card ' + (iso === todayISO ? 'today' : '') + '">' +
          '<div class="meal-day-head">' +
            '<span>' + DIAS[i] + ' <span class="text-muted">' + dObj.getDate() + '/' + (dObj.getMonth() + 1) + '</span></span>' +
            (iso === todayISO ? '<span class="badge badge-teal">Hoy</span>' : '') +
          '</div>' +
          renderSlotRowHTML(i, 'Almuerzo', alm) +
          renderSlotRowHTML(i, 'Cena', cen) +
        '</div>';
    }

    U.byId('comidasPlanGrid').innerHTML = html;
  }

  function renderMenus() {
    var q = menuSearch.toLowerCase();
    var list = getComidasData().menus.filter(function (m) {
      if (menuFilterCat !== 'Todas' && m.categoria !== menuFilterCat) return false;
      if (q && String(m.nombre || '').toLowerCase().indexOf(q) === -1 && String(m.ingredientes || '').toLowerCase().indexOf(q) === -1) return false;
      return true;
    }).sort(function (a, b) {
      return String(a.nombre || '').localeCompare(String(b.nombre || ''));
    });

    var grid = U.byId('comidasMenusGrid');
    if (!list.length) {
      grid.innerHTML = '<div class="card empty-state">No se encontraron menús. Agrega tus platos habituales para usar sugerencias aleatorias.</div>';
      return;
    }

    grid.innerHTML = list.map(function (m) {
      var parsedIngs = parseIngredientsString(m.ingredientes || '');
      var ingSummary = parsedIngs.map(formatIngredientDisplay).join(', ');
      var basePlates = Math.max(1, Number(m.porciones_base) || 4);
      return (
        '<div class="card">' +
          '<div class="card-header" style="margin-bottom:0.35rem">' +
            '<div><div style="font-weight:800">' + U.escapeHtml(m.nombre) + '</div>' +
            '<div class="text-muted">' + U.escapeHtml(m.momento || 'Almuerzo/Cena') + ' · 🍽️ ' + basePlates + ' platos</div></div>' +
            '<span class="badge badge-pending">' + U.escapeHtml(m.categoria || 'Varios') + '</span>' +
          '</div>' +
          (ingSummary ? '<div style="font-size:0.84rem;margin-bottom:0.65rem"><strong>Ingredientes:</strong> ' + U.escapeHtml(ingSummary) + '</div>' : '') +
          '<div class="flex-wrap-gap">' +
            '<button type="button" class="btn btn-sm btn-outline" data-comidas-action="edit-menu" data-id="' + U.escapeHtml(m.id) + '">Editar</button>' +
            '<button type="button" class="btn btn-sm btn-danger-soft" data-comidas-action="delete-menu" data-id="' + U.escapeHtml(m.id) + '">Eliminar</button>' +
          '</div>' +
        '</div>'
      );
    }).join('');
  }

  function render() {
    renderPlan();
    renderMenus();
  }

  function buildIngredientRowEl(ing) {
    ing = ing || { nombre: '', cantidad: '', unidad: '' };
    var row = document.createElement('div');
    row.className = 'menu-ing-row';
    var unitVal = normalizeUnitToken(ing.unidad || '');
    var unitOpts = ING_UNITS.map(function (u) {
      var label = u || '—';
      return '<option value="' + U.escapeHtml(u) + '"' + (unitVal === u ? ' selected' : '') + '>' + U.escapeHtml(label) + '</option>';
    }).join('');
    if (unitVal && ING_UNITS.indexOf(unitVal) === -1) {
      unitOpts += '<option value="' + U.escapeHtml(unitVal) + '" selected>' + U.escapeHtml(unitVal) + '</option>';
    }
    var qtyVal = (ing.cantidad !== '' && ing.cantidad !== null && ing.cantidad !== undefined) ? String(ing.cantidad) : '';
    row.innerHTML =
      '<input type="text" class="form-control ing-name" placeholder="Ingrediente" value="' + U.escapeHtml(ing.nombre || '') + '" />' +
      '<input type="number" step="0.01" min="0" class="form-control ing-qty" placeholder="Cant." value="' + U.escapeHtml(qtyVal) + '" />' +
      '<select class="form-control ing-unit" aria-label="Unidad">' + unitOpts + '</select>' +
      '<button type="button" class="icon-btn list-row-icon danger" data-comidas-action="remove-ing-row" title="Quitar">&times;</button>';
    return row;
  }

  function renderMenuIngredientRows(ingredientsStr) {
    var box = U.byId('menuIngRows');
    if (!box) return;
    box.innerHTML = '';
    var parsed = parseIngredientsString(ingredientsStr || '');
    if (!parsed.length) parsed = [{ nombre: '', cantidad: '', unidad: '' }];
    parsed.forEach(function (ing) {
      box.appendChild(buildIngredientRowEl(ing));
    });
  }

  function collectMenuIngredientRows() {
    var box = U.byId('menuIngRows');
    if (!box) return '';
    var rows = [];
    box.querySelectorAll('.menu-ing-row').forEach(function (el) {
      var nombre = (el.querySelector('.ing-name') || {}).value || '';
      var cantidad = (el.querySelector('.ing-qty') || {}).value || '';
      var unidad = (el.querySelector('.ing-unit') || {}).value || '';
      if (nombre.trim()) rows.push({ nombre: nombre.trim(), cantidad: cantidad, unidad: unidad });
    });
    return serializeIngredientsRows(rows);
  }

  function openMenuModal(id) {
    U.byId('menuForm').reset();
    if (id) {
      var m = getComidasData().menus.find(function (x) { return x.id === id; });
      if (!m) return;
      U.byId('menuModalTitle').textContent = 'Editar Menú';
      U.byId('menuId').value = m.id;
      U.byId('menuNombre').value = m.nombre;
      U.byId('menuCategoria').value = m.categoria || 'Varios';
      U.byId('menuMomento').value = m.momento || 'Almuerzo/Cena';
      U.byId('menuPorcionesBase').value = String(Math.max(1, Number(m.porciones_base) || 4));
      renderMenuIngredientRows(m.ingredientes || '');
      U.byId('menuNotas').value = m.notas || '';
    } else {
      U.byId('menuModalTitle').textContent = 'Nuevo Menú';
      U.byId('menuId').value = '';
      U.byId('menuPorcionesBase').value = String(defaultPlates || 4);
      renderMenuIngredientRows('');
    }
    UI.openModal('menuModal');
  }

  function openSlotModal(diaIdx, momento) {
    var existing = getSlot(currentMondayISO, diaIdx, momento);
    U.byId('slotModalTitle').textContent = DIAS[diaIdx] + ' · ' + momento;
    U.byId('slotDia').value = String(diaIdx);
    U.byId('slotMomento').value = momento;

    var sel = U.byId('slotMenuSelect');
    var menus = getComidasData().menus.slice().sort(function (a, b) {
      return String(a.nombre).localeCompare(String(b.nombre));
    });
    sel.innerHTML = '<option value="">-- Texto libre / Elegir --</option>' + menus.map(function (m) {
      return '<option value="' + U.escapeHtml(m.id) + '"' + (existing && existing.menu_id === m.id ? ' selected' : '') + '>' + U.escapeHtml(m.nombre) + '</option>';
    }).join('');

    var mod = normalizeModalidad(existing && existing.modalidad);
    U.byId('slotModalidad').value = mod;
    document.querySelectorAll('#slotModalidadChips [data-val]').forEach(function (btn) {
      btn.classList.toggle('active', btn.dataset.val === mod);
    });

    U.byId('slotMenuLibre').value = existing ? (existing.menu_nombre || '') : '';
    U.byId('slotPlatos').value = String(existing && existing.platos ? Math.max(1, Number(existing.platos)) : defaultPlates);
    U.byId('slotNotas').value = existing ? (existing.notas || '') : '';
    UI.openModal('slotModal');
  }

  function bindEvents() {
    document.querySelectorAll('[data-comidas-tab]').forEach(function (b) {
      b.addEventListener('click', function () { switchSubtab(b.dataset.comidasTab); });
    });

    U.byId('btnComidasPrevWeek').addEventListener('click', function () {
      var d = U.fromISO(currentMondayISO);
      d.setDate(d.getDate() - 7);
      currentMondayISO = U.toISO(d);
      renderPlan();
    });
    U.byId('btnComidasNextWeek').addEventListener('click', function () {
      var d = U.fromISO(currentMondayISO);
      d.setDate(d.getDate() + 7);
      currentMondayISO = U.toISO(d);
      renderPlan();
    });
    U.byId('btnComidasThisWeek').addEventListener('click', function () {
      currentMondayISO = U.getMondayISO(new Date());
      renderPlan();
    });

    var btnPlatesDec = U.byId('btnComidasPlatesDec');
    var btnPlatesInc = U.byId('btnComidasPlatesInc');
    if (btnPlatesDec) btnPlatesDec.addEventListener('click', function () { setDefaultPlates(defaultPlates - 1); });
    if (btnPlatesInc) btnPlatesInc.addEventListener('click', function () { setDefaultPlates(defaultPlates + 1); });

    var btnAddIng = U.byId('btnMenuAddIng');
    if (btnAddIng) {
      btnAddIng.addEventListener('click', function () {
        var box = U.byId('menuIngRows');
        if (!box) return;
        var row = buildIngredientRowEl({ nombre: '', cantidad: '', unidad: '' });
        box.appendChild(row);
        var inp = row.querySelector('.ing-name');
        if (inp) inp.focus();
      });
    }

    U.byId('btnComidasRandomWeek').addEventListener('click', function () {
      if (!getComidasData().menus.length) {
        UI.showToast('Agrega platos en "Base de Menús" primero.');
        return;
      }
      var used = {};
      var batch = [];
      getComidasData().plan.forEach(function (p) {
        if (p.semana_inicio === currentMondayISO && p.menu_id) used[p.menu_id] = true;
      });
      for (var i = 0; i < 7; i++) {
        ['Almuerzo', 'Cena'].forEach(function (mom) {
          var existing = getSlot(currentMondayISO, i, mom);
          if (isSlotOccupied(existing)) return;
          var pick = pickRandomMenu(used, mom);
          if (pick) {
            used[pick.id] = true;
            batch.push({
              semana_inicio: currentMondayISO,
              dia_semana: i,
              momento: mom,
              menu_id: pick.id,
              menu_nombre: pick.nombre,
              platos: defaultPlates,
              modalidad: 'casa',
              notas: ''
            });
          }
        });
      }
      if (!batch.length) {
        UI.showToast('La semana ya está completa.');
        return;
      }
      SYNC.mutate('comidas_savePlanBatch', { slots: batch });
      UI.showToast('¡Se completaron ' + batch.length + ' comida(s) al azar (' + defaultPlates + ' platos)!');
    });

    U.byId('btnComidasSendSuper').addEventListener('click', function () {
      var data = getComidasData();
      var weekSlots = data.plan.filter(function (p) { return p.semana_inicio === currentMondayISO; });
      if (!weekSlots.length) {
        UI.showToast('No hay comidas planificadas esta semana.');
        return;
      }
      var agg = aggregateWeekIngredients(weekSlots, data.menus, defaultPlates);
      if (!agg.items.length) {
        if (agg.skippedOutCount > 0 && agg.missingRecipeCount === 0) {
          UI.showToast('Todas las comidas de esta semana son Delivery / Fuera de casa.');
        } else {
          UI.showToast('Los menús de esta semana no tienen ingredientes cargados.');
        }
        return;
      }
      var mParts = currentMondayISO.split('-');
      var listName = 'Menú sem. ' + mParts[2] + '/' + mParts[1];
      var todayISO = U.getTodayISO();
      var deadline = currentMondayISO >= todayISO ? currentMondayISO : todayISO;

      window.ListasModule.createSuperListFromComidas({
        nombre: listName,
        fecha_limite: deadline,
        items: agg.items
      }).then(function (res) {
        var notes = [];
        if (agg.missingRecipeCount) notes.push(agg.missingRecipeCount + ' sin receta');
        if (agg.skippedOutCount) notes.push(agg.skippedOutCount + ' delivery/fuera omitidas');
        var extra = notes.length ? ' (' + notes.join(' · ') + ')' : '';
        UI.showToast('Lista "' + res.listName + '" creada con ' + res.added + ' ingrediente(s)' + extra, 4200);
      }).catch(function (err) {
        UI.showToast(err.message);
      });
    });

    U.byId('btnComidasAddMenu').addEventListener('click', function () { openMenuModal(); });
    U.byId('comidasMenuFilter').addEventListener('change', function (e) { menuFilterCat = e.target.value; renderMenus(); });
    U.byId('comidasMenuSearch').addEventListener('input', function (e) { menuSearch = e.target.value; renderMenus(); });

    U.byId('slotMenuSelect').addEventListener('change', function (e) {
      var selId = e.target.value;
      var m = getComidasData().menus.find(function (x) { return x.id === selId; });
      if (m) U.byId('slotMenuLibre').value = m.nombre;
    });

    var modChips = U.byId('slotModalidadChips');
    if (modChips) {
      modChips.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-val]');
        if (!btn) return;
        var val = normalizeModalidad(btn.dataset.val);
        U.byId('slotModalidad').value = val;
        modChips.querySelectorAll('[data-val]').forEach(function (b) {
          b.classList.toggle('active', b.dataset.val === val);
        });
      });
    }

    U.byId('slotForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var menuId = U.byId('slotMenuSelect').value;
      var menuNombre = U.byId('slotMenuLibre').value.trim();
      var modalidad = normalizeModalidad(U.byId('slotModalidad').value);
      var platos = Math.max(1, Math.min(50, Number(U.byId('slotPlatos').value) || defaultPlates));
      UI.closeModal('slotModal');
      SYNC.mutate('comidas_setPlanSlot', {
        semana_inicio: currentMondayISO,
        dia_semana: Number(U.byId('slotDia').value),
        momento: U.byId('slotMomento').value,
        menu_id: menuId,
        menu_nombre: menuNombre,
        platos: platos,
        modalidad: modalidad,
        notas: U.byId('slotNotas').value.trim()
      });
      UI.showToast('Comida guardada');
    });

    U.byId('btnSlotClear').addEventListener('click', function () {
      UI.closeModal('slotModal');
      SYNC.mutate('comidas_setPlanSlot', {
        semana_inicio: currentMondayISO,
        dia_semana: Number(U.byId('slotDia').value),
        momento: U.byId('slotMomento').value,
        menu_id: '',
        menu_nombre: '',
        platos: defaultPlates,
        modalidad: 'casa'
      });
      UI.showToast('Casilla vaciada');
    });

    U.byId('menuForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var idVal = U.byId('menuId').value;
      var isNew = !idVal;
      var porcionesBase = Math.max(1, Math.min(50, Number(U.byId('menuPorcionesBase').value) || 4));
      var payload = {
        id: isNew ? U.uid('menu') : idVal,
        _isNew: isNew,
        nombre: U.byId('menuNombre').value.trim(),
        categoria: U.byId('menuCategoria').value,
        momento: U.byId('menuMomento').value,
        porciones_base: porcionesBase,
        ingredientes: collectMenuIngredientRows(),
        notas: U.byId('menuNotas').value.trim()
      };
      UI.closeModal('menuModal');
      SYNC.mutate('comidas_saveMenu', payload);
      UI.showToast(isNew ? 'Menú agregado' : 'Menú actualizado');
    });

    document.body.addEventListener('click', function (e) {
      var target = e.target.closest('[data-comidas-action]');
      if (!target) return;
      var act = target.dataset.comidasAction;
      var id = target.dataset.id;

      if (act === 'edit-slot') {
        openSlotModal(Number(target.dataset.dia), target.dataset.momento);
      } else if (act === 'random-slot') {
        var used = {};
        getComidasData().plan.forEach(function (p) {
          if (p.semana_inicio === currentMondayISO && p.menu_id) used[p.menu_id] = true;
        });
        var pick = pickRandomMenu(used, target.dataset.momento);
        if (!pick) { UI.showToast('Primero agrega menús a la base.'); return; }
        SYNC.mutate('comidas_setPlanSlot', {
          semana_inicio: currentMondayISO,
          dia_semana: Number(target.dataset.dia),
          momento: target.dataset.momento,
          menu_id: pick.id,
          menu_nombre: pick.nombre,
          platos: defaultPlates,
          modalidad: 'casa',
          notas: ''
        });
        UI.showToast('Sugerencia: ' + pick.nombre + ' (' + defaultPlates + ' platos)');
      } else if (act === 'edit-menu') {
        openMenuModal(id);
      } else if (act === 'delete-menu') {
        UI.openConfirm('Eliminar menú', '<p>¿Eliminar este plato de la base de menús?</p>', 'Eliminar', function () {
          SYNC.mutate('comidas_deleteMenu', { id: id });
          UI.showToast('Menú eliminado');
        });
      } else if (act === 'remove-ing-row') {
        var rowEl = target.closest('.menu-ing-row');
        var box = U.byId('menuIngRows');
        if (rowEl && box) {
          if (box.querySelectorAll('.menu-ing-row').length > 1) {
            rowEl.remove();
          } else {
            var n = rowEl.querySelector('.ing-name');
            var q = rowEl.querySelector('.ing-qty');
            var u = rowEl.querySelector('.ing-unit');
            if (n) n.value = '';
            if (q) q.value = '';
            if (u) u.value = '';
          }
        }
      }
    });
  }

  function init(opts) {
    getState = opts.getState;
    onDataChanged = opts.onDataChanged;
    resolveDefaultPlatesFromState();
    bindEvents();
  }

  window.ComidasModule = {
    init: init,
    render: render,
    getTodayMeals: getTodayMeals,
    _helpers: {
      parseIngredientsString: parseIngredientsString,
      serializeIngredientsRows: serializeIngredientsRows,
      aggregateWeekIngredients: aggregateWeekIngredients
    }
  };
})();
