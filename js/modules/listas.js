/**
 * HOGAR — Módulo Listas de Compras y Pendientes (js/modules/listas.js)
 */
(function () {
  'use strict';

  var U = window.HogarUtils;
  var API = window.HogarAPI;
  var UI = window.HogarUI;

  var ACTIVE_LIST_KEY = 'hogar_active_lista_v1';
  var getState = null;
  var onDataChanged = null;
  var activeListId = U.safeGet(ACTIVE_LIST_KEY) || '';

  function getListasData() {
    var st = getState ? getState() : null;
    return (st && st.listas) || { listas: [], items: [] };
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

  function render() {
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

    if (!active) {
      U.byId('listasActiveTitle').textContent = 'Sin listas';
      U.byId('listasPendingBox').innerHTML = '<div class="empty-state">Crea una lista para empezar.</div>';
      U.byId('listasDoneWrap').classList.add('hidden');
      U.byId('listasFreqWrap').classList.add('hidden');
      return;
    }

    U.byId('listasActiveTitle').textContent = (active.icono || '📝') + ' ' + active.nombre;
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
      return (
        '<div class="list-item-row ' + (it.completado ? 'completed' : '') + '">' +
          '<button type="button" class="list-check-btn ' + (it.completado ? 'checked' : '') + '" data-lista-action="toggle-item" data-id="' + U.escapeHtml(it.id) + '" data-val="' + (it.completado ? '0' : '1') + '" aria-label="Marcar">' +
            (it.completado ? '✓' : '') +
          '</button>' +
          '<div class="list-item-body" data-lista-action="toggle-item" data-id="' + U.escapeHtml(it.id) + '" data-val="' + (it.completado ? '0' : '1') + '">' +
            '<div class="list-item-text">' + U.escapeHtml(it.texto) + (it.cantidad ? ' <span class="badge badge-pending">' + U.escapeHtml(it.cantidad) + '</span>' : '') + '</div>' +
            (it.categoria ? '<div class="text-muted" style="font-size:0.74rem">' + U.escapeHtml(it.categoria) + '</div>' : '') +
          '</div>' +
          '<button type="button" class="icon-btn" style="min-width:36px;min-height:36px;border-color:transparent;background:transparent" data-lista-action="toggle-freq" data-id="' + U.escapeHtml(it.id) + '" data-val="' + (it.frecuente ? '0' : '1') + '" title="Frecuente">' +
            (it.frecuente ? '⭐' : '☆') +
          '</button>' +
          '<button type="button" class="icon-btn" style="min-width:36px;min-height:36px;border-color:transparent;background:transparent;color:var(--danger)" data-lista-action="delete-item" data-id="' + U.escapeHtml(it.id) + '" title="Eliminar">&times;</button>' +
        '</div>'
      );
    }

    U.byId('listasPendingBox').innerHTML = pending.length
      ? pending.map(rowHTML).join('')
      : '<div class="empty-state" style="padding:1.1rem">¡Lista al día! No hay ítems pendientes.</div>';

    U.byId('listasDoneWrap').classList.toggle('hidden', done.length === 0);
    U.byId('listasDoneCount').textContent = String(done.length);
    U.byId('listasDoneBox').innerHTML = done.map(rowHTML).join('');
  }

  function addItemQuick(texto, cantidad) {
    var active = getActiveList();
    if (!active) { UI.showToast('Primero crea una lista'); return; }
    var clean = String(texto || '').trim();
    if (!clean) return;
    API.apiCall('listas_saveItem', {
      lista_id: active.id,
      texto: clean,
      cantidad: String(cantidad || '').trim(),
      categoria: '',
      completado: false,
      frecuente: false
    }).then(function () {
      U.byId('listaQuickText').value = '';
      U.byId('listaQuickQty').value = '';
      if (onDataChanged) onDataChanged();
    }).catch(function (err) { UI.showToast(err.message); });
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
    return API.apiCall('listas_addBatchItems', {
      lista_id: target.id,
      textos: ingredientsArray
    });
  }

  function bindEvents() {
    U.byId('listaQuickForm').addEventListener('submit', function (e) {
      e.preventDefault();
      addItemQuick(U.byId('listaQuickText').value, U.byId('listaQuickQty').value);
    });

    U.byId('btnListaNew').addEventListener('click', function () {
      U.byId('listaForm').reset();
      U.byId('listaIcono').value = '🛒';
      UI.openModal('listaModal');
    });

    U.byId('listaForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var payload = {
        nombre: U.byId('listaNombre').value.trim(),
        icono: U.byId('listaIcono').value.trim() || '📝',
        color: '#0284c7',
        orden: getListasData().listas.length + 1
      };
      API.apiCall('listas_save', payload).then(function (saved) {
        if (saved && saved.id) {
          activeListId = saved.id;
          U.safeSet(ACTIVE_LIST_KEY, activeListId);
        }
        UI.closeModal('listaModal');
        UI.showToast('Lista creada');
        if (onDataChanged) onDataChanged();
      }).catch(function (err) { UI.showToast(err.message); });
    });

    U.byId('btnListaClearDone').addEventListener('click', function () {
      var active = getActiveList();
      if (!active) return;
      UI.openConfirm('Limpiar tachados', '<p>¿Quitar todos los ítems tachados de <strong>' + U.escapeHtml(active.nombre) + '</strong>?</p>', 'Limpiar', function () {
        API.apiCall('listas_clearCompleted', { lista_id: active.id }).then(function () {
          UI.showToast('Lista limpia');
          if (onDataChanged) onDataChanged();
        }).catch(function (err) { UI.showToast(err.message); });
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
        API.apiCall('listas_toggleItem', { id: id, completado: target.dataset.val === '1' }).then(function () {
          if (onDataChanged) onDataChanged();
        }).catch(function (err) { UI.showToast(err.message); });
      } else if (act === 'toggle-freq') {
        API.apiCall('listas_toggleFrecuente', { id: id, frecuente: target.dataset.val === '1' }).then(function () {
          UI.showToast(target.dataset.val === '1' ? 'Agregado a frecuentes ⭐' : 'Quitado de frecuentes');
          if (onDataChanged) onDataChanged();
        }).catch(function (err) { UI.showToast(err.message); });
      } else if (act === 'delete-item') {
        API.apiCall('listas_deleteItem', { id: id }).then(function () {
          if (onDataChanged) onDataChanged();
        }).catch(function (err) { UI.showToast(err.message); });
      } else if (act === 'add-freq') {
        addItemQuick(target.dataset.text, '');
      }
    });
  }

  function init(opts) {
    getState = opts.getState;
    onDataChanged = opts.onDataChanged;
    bindEvents();
  }

  window.ListasModule = {
    init: init,
    render: render,
    addIngredientsToSuper: addIngredientsToSuper
  };
})();
