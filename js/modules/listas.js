/**
 * HOGAR — Módulo Listas Ágiles y Compartidas (js/modules/listas.js v2.1)
 * Local-First (0 ms), cantidades con botones -/+, propietario y compartición entre usuarios.
 */
(function () {
  'use strict';

  var U = window.HogarUtils;
  var SYNC = window.HogarSync;
  var UI = window.HogarUI;

  var ACTIVE_LIST_KEY = 'hogar_active_lista_v1';
  var DEFAULT_ITEM_TYPES = [
    'Almacén', 'Lácteos', 'Verdulería', 'Carnicería', 'Panadería',
    'Bebidas', 'Limpieza', 'Higiene', 'Farmacia', 'Ferretería',
    'Mascotas', 'Hogar', 'Comidas', 'Otros'
  ];
  var getState = null;
  var activeListId = U.safeGet(ACTIVE_LIST_KEY) || '';

  function getListasData() {
    var st = getState ? getState() : null;
    return (st && st.listas) || { listas: [], items: [], catalogo: [] };
  }

  function getMergedCatalog() {
    var data = getListasData();
    var map = {};
    function register(texto, cat, usos) {
      var clean = String(texto || '').trim();
      if (!clean) return;
      var low = clean.toLowerCase();
      var cleanCat = String(cat || '').trim();
      var u = Number(usos) || 1;
      if (!map[low]) {
        map[low] = { texto: clean, categoria: cleanCat, usos: u };
      } else {
        if (cleanCat && (!map[low].categoria || map[low].categoria === 'Otros')) {
          map[low].categoria = cleanCat;
        }
        map[low].usos = Math.max(map[low].usos, u);
      }
    }
    (data.catalogo || []).forEach(function (c) { register(c.texto, c.categoria, c.usos); });
    (data.items || []).forEach(function (it) { register(it.texto, it.categoria, 1); });
    return Object.keys(map).map(function (k) { return map[k]; }).sort(function (a, b) {
      if (b.usos !== a.usos) return b.usos - a.usos;
      return a.texto.localeCompare(b.texto, 'es');
    });
  }

  function getAllTypesList() {
    var seen = {};
    var out = [];
    function push(t) {
      var clean = String(t || '').trim();
      if (!clean) return;
      var low = clean.toLowerCase();
      if (!seen[low]) { seen[low] = true; out.push(clean); }
    }
    DEFAULT_ITEM_TYPES.forEach(push);
    getMergedCatalog().forEach(function (c) { push(c.categoria); });
    return out;
  }

  function populateCategorySelects() {
    var types = getAllTypesList();
    var quickSel = U.byId('listaQuickCat');
    if (quickSel) {
      var prev = quickSel.value;
      quickSel.innerHTML = '<option value="">Tipo (auto / Otros)</option>' + types.map(function (t) {
        return '<option value="' + U.escapeHtml(t) + '">' + U.escapeHtml(t) + '</option>';
      }).join('');
      if (prev) quickSel.value = prev;
    }
    var editSel = U.byId('liEditCat');
    if (editSel) {
      var prevE = editSel.value;
      editSel.innerHTML = types.map(function (t) {
        return '<option value="' + U.escapeHtml(t) + '">' + U.escapeHtml(t) + '</option>';
      }).join('');
      if (prevE) editSel.value = prevE;
    }
  }

  function renderCatalogSuggestions(query) {
    var box = U.byId('listaCatalogSuggestions');
    if (!box) return;
    var q = String(query || '').trim().toLowerCase();
    if (!q) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    var active = getActiveList();
    var pendingLower = {};
    if (active) {
      getListasData().items.forEach(function (it) {
        if (it.lista_id === active.id && !it.completado) pendingLower[String(it.texto || '').toLowerCase()] = true;
      });
    }
    var matches = getMergedCatalog().filter(function (c) {
      var low = c.texto.toLowerCase();
      return !pendingLower[low] && low.indexOf(q) !== -1;
    }).slice(0, 6);

    if (!matches.length) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    box.classList.remove('hidden');
    box.innerHTML = matches.map(function (c) {
      var label = c.texto + (c.categoria ? ' · ' + c.categoria : '');
      return '<button type="button" class="chip-btn" data-lista-action="add-cat-item" data-text="' + U.escapeHtml(c.texto) + '" data-cat="' + U.escapeHtml(c.categoria || '') + '">+ ' + U.escapeHtml(label) + '</button>';
    }).join('');
  }

  function getUsuarios() {
    var st = getState ? getState() : null;
    return (st && st.usuarios) || [];
  }

  function getMe() {
    var st = getState ? getState() : null;
    return (st && st.user) || { email: '', rol: 'miembro' };
  }

  function getUserLabel(email) {
    if (!email) return '';
    var lower = String(email).toLowerCase();
    var u = getUsuarios().find(function (x) { return String(x.email || '').toLowerCase() === lower; });
    return u ? (u.apodo || u.nombre || lower.split('@')[0]) : lower.split('@')[0];
  }

  function getActiveList() {
    var data = getListasData();
    var listas = data.listas.slice().sort(function (a, b) {
      return (Number(a.orden) || 99) - (Number(b.orden) || 99);
    });
    if (!listas.length) return null;
    var found = listas.find(function (l) { return l.id === activeListId; });
    if (!found) {
      found = listas[0];
      activeListId = found.id;
      U.safeSet(ACTIVE_LIST_KEY, activeListId);
    }
    return found;
  }

  function formatShareBadge(lista) {
    var prop = String(lista.propietario || '').trim().toLowerCase();
    var comp = String(lista.compartida_con || '').trim().toLowerCase();
    var me = String(getMe().email || '').toLowerCase();
    var ownerTxt = prop ? (prop === me ? 'Tuya' : 'De ' + getUserLabel(prop)) : 'Hogar';

    if (!comp && prop) {
      return '🔒 Privada · ' + ownerTxt;
    }
    if (!prop || comp === 'todos' || comp === '*') {
      return '👨‍👩‍👧‍👦 Toda la familia · ' + ownerTxt;
    }
    var others = comp.split(',').map(function (x) { return x.trim(); }).filter(Boolean).map(getUserLabel);
    return '👥 Con ' + others.join(', ') + ' · ' + ownerTxt;
  }

  function adjustQty(currentQty, delta) {
    var raw = String(currentQty || '').trim();
    if (!raw) return delta > 0 ? '2' : '';
    var m = raw.match(/^(\d+(?:[.,]\d+)?)(.*)$/);
    if (!m) return delta > 0 ? raw + ' x2' : raw;
    var num = parseFloat(m[1].replace(',', '.'));
    var rest = m[2] || '';
    var next = num + delta;
    if (next <= 0) return '';
    if (next === 1 && !rest.trim()) return '';
    var numStr = Number.isInteger(next) ? String(next) : next.toFixed(1).replace(/\.0$/, '');
    return numStr + rest;
  }

  function render() {
    populateCategorySelects();
    var data = getListasData();
    var listas = data.listas.slice().sort(function (a, b) {
      return (Number(a.orden) || 99) - (Number(b.orden) || 99);
    });
    var bar = U.byId('listasSubtabBar');
    var active = getActiveList();

    bar.innerHTML = listas.map(function (l) {
      var pend = data.items.filter(function (i) { return i.lista_id === l.id && !i.completado; }).length;
      return '<button type="button" class="subtab-btn ' + (active && active.id === l.id ? 'active' : '') + '" data-lista-action="select-list" data-id="' + U.escapeHtml(l.id) + '">' +
        U.escapeHtml((l.icono || '📝') + ' ' + l.nombre) + (pend ? ' (' + pend + ')' : '') +
      '</button>';
    }).join('');

    var editBtn = U.byId('btnListaEdit');
    var shareInfo = U.byId('listasShareInfo');

    if (!active) {
      U.byId('listasActiveTitle').textContent = 'Sin listas';
      if (shareInfo) shareInfo.textContent = '';
      if (editBtn) editBtn.classList.add('hidden');
      U.byId('listasPendingBox').innerHTML = '<div class="empty-state">Crea una lista para empezar.</div>';
      U.byId('listasDoneWrap').classList.add('hidden');
      U.byId('listasFreqWrap').classList.add('hidden');
      return;
    }

    U.byId('listasActiveTitle').textContent = (active.icono || '📝') + ' ' + active.nombre;
    if (shareInfo) shareInfo.textContent = formatShareBadge(active);
    if (editBtn) editBtn.classList.remove('hidden');

    var items = data.items.filter(function (i) { return i.lista_id === active.id; });
    var pending = items.filter(function (i) { return !i.completado; });
    var done = items.filter(function (i) { return i.completado; });

    // Sugerencias frecuentes (ítems marcados como estrella que no estén ya pendientes)
    var pendingLower = {};
    pending.forEach(function (p) { pendingLower[String(p.texto || '').toLowerCase()] = true; });
    var freqMap = {};
    items.forEach(function (it) {
      if (it.frecuente && it.texto && !pendingLower[String(it.texto).toLowerCase()]) {
        freqMap[String(it.texto).toLowerCase()] = it.texto;
      }
    });
    var freqs = Object.keys(freqMap).map(function (k) { return freqMap[k]; });
    U.byId('listasFreqWrap').classList.toggle('hidden', freqs.length === 0);
    U.byId('listasFreqChips').innerHTML = freqs.map(function (txt) {
      return '<button type="button" class="chip-btn" data-lista-action="add-freq" data-text="' + U.escapeHtml(txt) + '">+ ' + U.escapeHtml(txt) + '</button>';
    }).join('');

    function rowHTML(it) {
      var qtyDisplay = it.cantidad ? String(it.cantidad) : '1';
      var catLabel = String(it.categoria || 'Otros').trim() || 'Otros';
      return (
        '<div class="list-item-row ' + (it.completado ? 'completed' : '') + '">' +
          '<button type="button" class="list-check-btn ' + (it.completado ? 'checked' : '') + '" data-lista-action="toggle-item" data-id="' + U.escapeHtml(it.id) + '" data-val="' + (it.completado ? '0' : '1') + '" aria-label="Marcar">' +
            (it.completado ? '✓' : '') +
          '</button>' +
          '<div class="list-item-body">' +
            '<div class="list-item-text" data-lista-action="toggle-item" data-id="' + U.escapeHtml(it.id) + '" data-val="' + (it.completado ? '0' : '1') + '">' + U.escapeHtml(it.texto) + '</div>' +
            '<button type="button" class="item-cat-link" data-lista-action="edit-item" data-id="' + U.escapeHtml(it.id) + '">🏷️ ' + U.escapeHtml(catLabel) + ' · Editar</button>' +
          '</div>' +
          (!it.completado
            ? '<div class="qty-stepper">' +
                '<button type="button" class="qty-btn" data-lista-action="qty-dec" data-id="' + U.escapeHtml(it.id) + '" aria-label="Restar">−</button>' +
                '<span class="qty-val">' + U.escapeHtml(qtyDisplay) + '</span>' +
                '<button type="button" class="qty-btn" data-lista-action="qty-inc" data-id="' + U.escapeHtml(it.id) + '" aria-label="Sumar">+</button>' +
              '</div>'
            : (it.cantidad ? '<span class="badge badge-archived">' + U.escapeHtml(it.cantidad) + '</span>' : '')) +
          '<button type="button" class="icon-btn" style="min-width:32px;min-height:32px;border-color:transparent;background:transparent" data-lista-action="toggle-freq" data-id="' + U.escapeHtml(it.id) + '" data-val="' + (it.frecuente ? '0' : '1') + '" title="Frecuente">' +
            (it.frecuente ? '⭐' : '☆') +
          '</button>' +
          '<button type="button" class="icon-btn" style="min-width:30px;min-height:30px;border-color:transparent;background:transparent;color:var(--danger)" data-lista-action="delete-item" data-id="' + U.escapeHtml(it.id) + '" title="Eliminar">&times;</button>' +
        '</div>'
      );
    }

    // Subagrupar pendientes por tipo / categoría
    var groups = {};
    pending.forEach(function (it) {
      var cat = String(it.categoria || '').trim() || 'Otros';
      if (!groups[cat]) groups[cat] = [];
      groups[cat].push(it);
    });
    var groupNames = Object.keys(groups).sort(function (a, b) {
      var aLast = a.toLowerCase() === 'otros' || a.toLowerCase() === 'sin clasificar';
      var bLast = b.toLowerCase() === 'otros' || b.toLowerCase() === 'sin clasificar';
      if (aLast && !bLast) return 1;
      if (!aLast && bLast) return -1;
      return a.localeCompare(b, 'es');
    });

    U.byId('listasPendingBox').innerHTML = pending.length
      ? groupNames.map(function (cat) {
          var arr = groups[cat].slice().sort(function (a, b) {
            return String(a.texto || '').localeCompare(String(b.texto || ''), 'es');
          });
          return (
            '<div class="list-group">' +
              '<div class="list-group-header"><span>' + U.escapeHtml(cat) + '</span><span class="badge badge-pending">' + arr.length + '</span></div>' +
              arr.map(rowHTML).join('') +
            '</div>'
          );
        }).join('')
      : '<div class="empty-state" style="padding:1rem">¡Lista al día! No hay ítems pendientes.</div>';

    U.byId('listasDoneWrap').classList.toggle('hidden', done.length === 0);
    U.byId('listasDoneCount').textContent = String(done.length);
    U.byId('listasDoneBox').innerHTML = done.map(rowHTML).join('');
  }

  function addItemQuick(texto, cantidad, overrideCat) {
    var active = getActiveList();
    if (!active) { UI.showToast('Primero crea una lista'); return; }
    var clean = String(texto || '').trim();
    if (!clean) return;
    var inputTxt = U.byId('listaQuickText');
    var inputQty = U.byId('listaQuickQty');
    var inputCat = U.byId('listaQuickCat');
    var cat = String(overrideCat !== undefined ? overrideCat : (inputCat ? inputCat.value : '')).trim();
    if (!cat) {
      var match = getMergedCatalog().find(function (c) {
        return c.texto.toLowerCase() === clean.toLowerCase();
      });
      cat = (match && match.categoria) ? match.categoria : 'Otros';
    }
    if (inputTxt) { inputTxt.value = ''; inputTxt.focus(); }
    if (inputQty) inputQty.value = '';
    if (inputCat) inputCat.value = '';
    renderCatalogSuggestions('');

    SYNC.mutate('listas_saveItem', {
      id: U.uid('item'),
      _isNew: true,
      _updateCatalog: true,
      lista_id: active.id,
      texto: clean,
      cantidad: String(cantidad || '').trim(),
      categoria: cat,
      completado: false,
      frecuente: false
    });
  }

  function openEditItemModal(itemId) {
    var it = getListasData().items.find(function (x) { return x.id === itemId; });
    if (!it) return;
    populateCategorySelects();
    U.byId('liEditId').value = it.id;
    U.byId('liEditTexto').value = it.texto || '';
    U.byId('liEditQty').value = it.cantidad || '';
    var cat = String(it.categoria || 'Otros').trim() || 'Otros';
    var sel = U.byId('liEditCat');
    if (sel) sel.value = cat;
    U.byId('liEditCatCustom').value = '';
    UI.openModal('listaItemModal');
  }

  function addIngredientsToSuper(ingredientsArray) {
    var data = getListasData();
    var target = data.listas.find(function (l) {
      return l.id === 'lista_super' || String(l.nombre || '').toLowerCase().indexOf('super') !== -1;
    }) || data.listas[0];
    if (!target) {
      UI.showToast('Crea una lista de Supermercado primero');
      return Promise.resolve({ added: 0 });
    }
    var existingPending = {};
    data.items.forEach(function (it) {
      if (it.lista_id === target.id && !it.completado) existingPending[String(it.texto || '').toLowerCase()] = true;
    });
    var newCount = 0;
    ingredientsArray.forEach(function (raw) {
      var clean = String(raw || '').trim();
      if (clean && !existingPending[clean.toLowerCase()]) {
        existingPending[clean.toLowerCase()] = true;
        newCount++;
      }
    });
    return SYNC.mutate('listas_addBatchItems', {
      lista_id: target.id,
      textos: ingredientsArray
    }).then(function () {
      return { added: newCount };
    });
  }

  function populateShareCheckboxes(selectedEmails) {
    var box = U.byId('listaShareUsersList');
    if (!box) return;
    var me = String(getMe().email || '').toLowerCase();
    var others = getUsuarios().filter(function (u) {
      return U.toBool(u.activo, true) && String(u.email || '').toLowerCase() !== me;
    });
    if (!others.length) {
      box.innerHTML = '<div class="text-muted">No hay otros familiares cargados todavía.</div>';
      return;
    }
    box.innerHTML = others.map(function (u) {
      var em = String(u.email || '').toLowerCase();
      var checked = selectedEmails.indexOf(em) !== -1;
      return '<label class="check-row"><input type="checkbox" name="listaShareUser" value="' + U.escapeHtml(em) + '"' + (checked ? ' checked' : '') + ' /> ' + U.escapeHtml(u.nombre || u.email) + '</label>';
    }).join('');
  }

  function syncShareVisibility() {
    var mode = U.byId('listaShareMode').value;
    U.byId('listaShareUsersWrap').classList.toggle('hidden', mode !== 'especificos');
  }

  function openListaModal(listaId) {
    U.byId('listaForm').reset();
    var delBtn = U.byId('btnListaDelete');
    var me = getMe();
    var existing = listaId ? getListasData().listas.find(function (l) { return l.id === listaId; }) : null;

    if (existing) {
      U.byId('listaModalTitle').textContent = 'Editar Lista';
      U.byId('listaId').value = existing.id;
      U.byId('listaIcono').value = existing.icono || '📝';
      U.byId('listaNombre').value = existing.nombre;

      var comp = String(existing.compartida_con || '').trim().toLowerCase();
      var prop = String(existing.propietario || '').trim().toLowerCase();
      var selected = [];
      if (!comp && prop) {
        U.byId('listaShareMode').value = 'privada';
      } else if (!prop || comp === 'todos' || comp === '*') {
        U.byId('listaShareMode').value = 'todos';
      } else {
        U.byId('listaShareMode').value = 'especificos';
        selected = comp.split(',').map(function (x) { return x.trim(); }).filter(Boolean);
      }
      populateShareCheckboxes(selected);
      var canDelete = !prop || prop === String(me.email || '').toLowerCase() || me.rol === 'admin';
      delBtn.classList.toggle('hidden', !canDelete);
    } else {
      U.byId('listaModalTitle').textContent = 'Nueva Lista';
      U.byId('listaId').value = '';
      U.byId('listaIcono').value = '🛒';
      U.byId('listaShareMode').value = 'todos';
      populateShareCheckboxes([]);
      delBtn.classList.add('hidden');
    }
    syncShareVisibility();
    UI.openModal('listaModal');
  }

  function bindEvents() {
    U.byId('listaQuickForm').addEventListener('submit', function (e) {
      e.preventDefault();
      addItemQuick(U.byId('listaQuickText').value, U.byId('listaQuickQty').value);
    });

    U.byId('listaQuickText').addEventListener('input', function (e) {
      var val = e.target.value;
      renderCatalogSuggestions(val);
      var catSel = U.byId('listaQuickCat');
      if (catSel && !catSel.value && val.trim()) {
        var exact = getMergedCatalog().find(function (c) {
          return c.texto.toLowerCase() === val.trim().toLowerCase();
        });
        if (exact && exact.categoria) catSel.value = exact.categoria;
      }
    });

    U.byId('listaItemForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var id = U.byId('liEditId').value;
      var it = getListasData().items.find(function (x) { return x.id === id; });
      if (!it) return;
      var customCat = U.byId('liEditCatCustom').value.trim();
      var finalCat = customCat || U.byId('liEditCat').value || 'Otros';
      UI.closeModal('listaItemModal');
      SYNC.mutate('listas_saveItem', {
        id: it.id,
        _isNew: false,
        _updateCatalog: true,
        lista_id: it.lista_id,
        texto: U.byId('liEditTexto').value.trim(),
        cantidad: U.byId('liEditQty').value.trim(),
        categoria: finalCat,
        completado: Boolean(it.completado),
        frecuente: Boolean(it.frecuente)
      });
      UI.showToast('Ítem actualizado');
    });

    U.byId('btnListaNew').addEventListener('click', function () { openListaModal(); });
    U.byId('btnListaEdit').addEventListener('click', function () {
      var active = getActiveList();
      if (active) openListaModal(active.id);
    });
    U.byId('listaShareMode').addEventListener('change', syncShareVisibility);

    U.byId('listaForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var idVal = U.byId('listaId').value;
      var isNew = !idVal;
      var id = isNew ? U.uid('lista') : idVal;
      var existing = !isNew ? getListasData().listas.find(function (l) { return l.id === id; }) : null;
      var mode = U.byId('listaShareMode').value;
      var compartida = 'todos';
      if (mode === 'privada') {
        compartida = '';
      } else if (mode === 'especificos') {
        var emails = [];
        document.querySelectorAll('input[name="listaShareUser"]:checked').forEach(function (cb) {
          emails.push(cb.value);
        });
        compartida = emails.join(',');
      }

      var payload = {
        id: id,
        _isNew: isNew,
        nombre: U.byId('listaNombre').value.trim(),
        icono: U.byId('listaIcono').value.trim() || '📝',
        color: '#0284c7',
        orden: existing ? (Number(existing.orden) || 10) : (getListasData().listas.length + 1),
        propietario: existing ? (existing.propietario || '') : String(getMe().email || '').toLowerCase(),
        compartida_con: compartida
      };

      activeListId = id;
      U.safeSet(ACTIVE_LIST_KEY, activeListId);
      UI.closeModal('listaModal');
      SYNC.mutate('listas_save', payload);
      UI.showToast(isNew ? 'Lista creada' : 'Lista actualizada');
    });

    U.byId('btnListaDelete').addEventListener('click', function () {
      var id = U.byId('listaId').value;
      if (!id) return;
      UI.openConfirm('Eliminar lista', '<p>¿Eliminar esta lista y todos sus ítems?</p>', 'Eliminar', function () {
        UI.closeModal('listaModal');
        if (activeListId === id) activeListId = '';
        SYNC.mutate('listas_delete', { id: id });
        UI.showToast('Lista eliminada');
      });
    });

    U.byId('btnListaClearDone').addEventListener('click', function () {
      var active = getActiveList();
      if (!active) return;
      UI.openConfirm('Limpiar tachados', '<p>¿Quitar todos los ítems tachados de <strong>' + U.escapeHtml(active.nombre) + '</strong>?</p>', 'Limpiar', function () {
        SYNC.mutate('listas_clearCompleted', { lista_id: active.id });
        UI.showToast('Lista limpia');
      });
    });

    document.body.addEventListener('click', function (e) {
      var target = e.target.closest('[data-lista-action]');
      if (!target) return;
      var act = target.dataset.listaAction;
      var id = target.dataset.id;

      if (act === 'select-list') {
        activeListId = id;
        U.safeSet(ACTIVE_LIST_KEY, activeListId);
        render();
      } else if (act === 'toggle-item') {
        SYNC.mutate('listas_toggleItem', { id: id, completado: target.dataset.val === '1' });
      } else if (act === 'qty-inc' || act === 'qty-dec') {
        var it = getListasData().items.find(function (x) { return x.id === id; });
        if (!it) return;
        var nextQty = adjustQty(it.cantidad, act === 'qty-inc' ? 1 : -1);
        SYNC.mutate('listas_saveItem', {
          id: it.id,
          _isNew: false,
          lista_id: it.lista_id,
          texto: it.texto,
          cantidad: nextQty,
          categoria: it.categoria || '',
          completado: Boolean(it.completado),
          frecuente: Boolean(it.frecuente)
        });
      } else if (act === 'toggle-freq') {
        SYNC.mutate('listas_toggleFrecuente', { id: id, frecuente: target.dataset.val === '1' });
        UI.showToast(target.dataset.val === '1' ? 'Agregado a frecuentes ⭐' : 'Quitado de frecuentes');
      } else if (act === 'delete-item') {
        SYNC.mutate('listas_deleteItem', { id: id });
      } else if (act === 'edit-item') {
        openEditItemModal(id);
      } else if (act === 'add-cat-item') {
        addItemQuick(target.dataset.text, U.byId('listaQuickQty').value, target.dataset.cat);
      } else if (act === 'add-freq') {
        addItemQuick(target.dataset.text, '');
      }
    });
  }

  function init(opts) {
    getState = opts.getState;
    bindEvents();
  }

  window.ListasModule = {
    init: init,
    render: render,
    addIngredientsToSuper: addIngredientsToSuper
  };
})();
