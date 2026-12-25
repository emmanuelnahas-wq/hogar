/**
 * HOGAR — Módulo Comidas: Plan Semanal, Base de Menús y Sugerencias Aleatorias (js/modules/comidas.js)
 */
(function () {
  'use strict';

  var U = window.HogarUtils;
  var API = window.HogarAPI;
  var UI = window.HogarUI;

  var DIAS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
  var getState = null;
  var onDataChanged = null;
  var activeSubtab = 'plan';
  var currentMondayISO = U.getMondayISO(new Date());
  var menuFilterCat = 'Todas';
  var menuSearch = '';

  function getComidasData() {
    var st = getState ? getState() : null;
    return (st && st.comidas) || { menus: [], plan: [] };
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
      almuerzo: alm ? alm.menu_nombre : '',
      cena: cen ? cen.menu_nombre : ''
    };
  }

  function pickRandomMenu(excludeIds, momento) {
    var menus = getComidasData().menus.filter(function (m) {
      if (excludeIds && excludeIds[m.id]) return false;
      if (momento && m.momento && m.momento !== 'Almuerzo/Cena' && m.momento !== momento) return false;
      return true;
    });
    if (!menus.length) {
      // Fallback ignorando exclusiones si la base es chica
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

    var todayISO = U.getTodayISO();
    var html = '';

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
          '<div class="meal-slot-row">' +
            '<span class="meal-slot-label">Almuerzo</span>' +
            '<div class="meal-slot-value ' + (alm && alm.menu_nombre ? '' : 'empty') + '" data-comidas-action="edit-slot" data-dia="' + i + '" data-momento="Almuerzo">' +
              U.escapeHtml(alm && alm.menu_nombre ? alm.menu_nombre : 'Elegir plato...') +
            '</div>' +
            '<button type="button" class="icon-btn" style="min-width:36px;min-height:36px" data-comidas-action="random-slot" data-dia="' + i + '" data-momento="Almuerzo" title="Sugerir al azar">🎲</button>' +
          '</div>' +
          '<div class="meal-slot-row">' +
            '<span class="meal-slot-label">Cena</span>' +
            '<div class="meal-slot-value ' + (cen && cen.menu_nombre ? '' : 'empty') + '" data-comidas-action="edit-slot" data-dia="' + i + '" data-momento="Cena">' +
              U.escapeHtml(cen && cen.menu_nombre ? cen.menu_nombre : 'Elegir plato...') +
            '</div>' +
            '<button type="button" class="icon-btn" style="min-width:36px;min-height:36px" data-comidas-action="random-slot" data-dia="' + i + '" data-momento="Cena" title="Sugerir al azar">🎲</button>' +
          '</div>' +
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
      return (
        '<div class="card">' +
          '<div class="card-header" style="margin-bottom:0.35rem">' +
            '<div><div style="font-weight:800">' + U.escapeHtml(m.nombre) + '</div>' +
            '<div class="text-muted">' + U.escapeHtml(m.momento || 'Almuerzo/Cena') + '</div></div>' +
            '<span class="badge badge-pending">' + U.escapeHtml(m.categoria || 'Varios') + '</span>' +
          '</div>' +
          (m.ingredientes ? '<div style="font-size:0.84rem;margin-bottom:0.65rem"><strong>Ingredientes:</strong> ' + U.escapeHtml(m.ingredientes) + '</div>' : '') +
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
      U.byId('menuIngredientes').value = m.ingredientes || '';
      U.byId('menuNotas').value = m.notas || '';
    } else {
      U.byId('menuModalTitle').textContent = 'Nuevo Menú';
      U.byId('menuId').value = '';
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

    U.byId('slotMenuLibre').value = existing ? (existing.menu_nombre || '') : '';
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
          if (existing && existing.menu_nombre) return;
          var pick = pickRandomMenu(used, mom);
          if (pick) {
            used[pick.id] = true;
            batch.push({
              semana_inicio: currentMondayISO,
              dia_semana: i,
              momento: mom,
              menu_id: pick.id,
              menu_nombre: pick.nombre,
              notas: ''
            });
          }
        });
      }
      if (!batch.length) {
        UI.showToast('La semana ya está completa.');
        return;
      }
      API.apiCall('comidas_savePlanBatch', { slots: batch }).then(function () {
        UI.showToast('¡Se completaron ' + batch.length + ' comida(s) al azar!');
        if (onDataChanged) onDataChanged();
      }).catch(function (err) { UI.showToast(err.message); });
    });

    U.byId('btnComidasSendSuper').addEventListener('click', function () {
      var data = getComidasData();
      var weekSlots = data.plan.filter(function (p) { return p.semana_inicio === currentMondayISO; });
      if (!weekSlots.length) {
        UI.showToast('No hay comidas planificadas esta semana.');
        return;
      }
      var ingSet = {};
      var ingredients = [];
      weekSlots.forEach(function (s) {
        var menu = data.menus.find(function (m) { return m.id === s.menu_id; });
        if (!menu || !menu.ingredientes) return;
        String(menu.ingredientes).split(/[,\n]/).forEach(function (raw) {
          var clean = raw.trim();
          if (!clean) return;
          var key = clean.toLowerCase();
          if (ingSet[key]) return;
          ingSet[key] = true;
          ingredients.push(clean);
        });
      });
      if (!ingredients.length) {
        UI.showToast('Los menús de esta semana no tienen ingredientes cargados.');
        return;
      }
      window.ListasModule.addIngredientsToSuper(ingredients).then(function (res) {
        UI.showToast('Se enviaron ' + (res.added || 0) + ' ingrediente(s) nuevos a Supermercado');
        if (onDataChanged) onDataChanged();
      }).catch(function (err) { UI.showToast(err.message); });
    });

    U.byId('btnComidasAddMenu').addEventListener('click', function () { openMenuModal(); });
    U.byId('comidasMenuFilter').addEventListener('change', function (e) { menuFilterCat = e.target.value; renderMenus(); });
    U.byId('comidasMenuSearch').addEventListener('input', function (e) { menuSearch = e.target.value; renderMenus(); });

    U.byId('slotMenuSelect').addEventListener('change', function (e) {
      var selId = e.target.value;
      var m = getComidasData().menus.find(function (x) { return x.id === selId; });
      if (m) U.byId('slotMenuLibre').value = m.nombre;
    });

    U.byId('slotForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var menuId = U.byId('slotMenuSelect').value;
      var menuNombre = U.byId('slotMenuLibre').value.trim();
      API.apiCall('comidas_setPlanSlot', {
        semana_inicio: currentMondayISO,
        dia_semana: Number(U.byId('slotDia').value),
        momento: U.byId('slotMomento').value,
        menu_id: menuId,
        menu_nombre: menuNombre,
        notas: U.byId('slotNotas').value.trim()
      }).then(function () {
        UI.closeModal('slotModal');
        UI.showToast('Comida guardada');
        if (onDataChanged) onDataChanged();
      }).catch(function (err) { UI.showToast(err.message); });
    });

    U.byId('btnSlotClear').addEventListener('click', function () {
      API.apiCall('comidas_setPlanSlot', {
        semana_inicio: currentMondayISO,
        dia_semana: Number(U.byId('slotDia').value),
        momento: U.byId('slotMomento').value,
        menu_id: '',
        menu_nombre: ''
      }).then(function () {
        UI.closeModal('slotModal');
        UI.showToast('Casilla vaciada');
        if (onDataChanged) onDataChanged();
      }).catch(function (err) { UI.showToast(err.message); });
    });

    U.byId('menuForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var payload = {
        id: U.byId('menuId').value || '',
        nombre: U.byId('menuNombre').value.trim(),
        categoria: U.byId('menuCategoria').value,
        momento: U.byId('menuMomento').value,
        ingredientes: U.byId('menuIngredientes').value.trim(),
        notas: U.byId('menuNotas').value.trim()
      };
      API.apiCall('comidas_saveMenu', payload).then(function () {
        UI.closeModal('menuModal');
        UI.showToast(payload.id ? 'Menú actualizado' : 'Menú agregado');
        if (onDataChanged) onDataChanged();
      }).catch(function (err) { UI.showToast(err.message); });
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
        API.apiCall('comidas_setPlanSlot', {
          semana_inicio: currentMondayISO,
          dia_semana: Number(target.dataset.dia),
          momento: target.dataset.momento,
          menu_id: pick.id,
          menu_nombre: pick.nombre,
          notas: ''
        }).then(function () {
          UI.showToast('Sugerencia: ' + pick.nombre);
          if (onDataChanged) onDataChanged();
        }).catch(function (err) { UI.showToast(err.message); });
      } else if (act === 'edit-menu') {
        openMenuModal(id);
      } else if (act === 'delete-menu') {
        UI.openConfirm('Eliminar menú', '<p>¿Eliminar este plato de la base de menús?</p>', 'Eliminar', function () {
          API.apiCall('comidas_deleteMenu', { id: id }).then(function () {
            UI.showToast('Menú eliminado');
            if (onDataChanged) onDataChanged();
          }).catch(function (err) { UI.showToast(err.message); });
        });
      }
    });
  }

  function init(opts) {
    getState = opts.getState;
    onDataChanged = opts.onDataChanged;
    bindEvents();
  }

  window.ComidasModule = {
    init: init,
    render: render,
    getTodayMeals: getTodayMeals
  };
})();
