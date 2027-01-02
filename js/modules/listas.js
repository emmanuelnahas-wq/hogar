/**
 * HOGAR — Módulo Listas Jerárquicas (js/modules/listas.js v2.19)
 * Tipos de lista → múltiples listas colapsables (multi-expansión), fecha límite, archivo e ítems por categoría.
 * Local-First (0 ms), cantidades -/+, frecuentes a nivel Tipo, propietario y compartición.
 */
(function () {
  'use strict';

  var U = window.HogarUtils;
  var SYNC = window.HogarSync;
  var UI = window.HogarUI;

  var ACTIVE_TIPO_KEY = 'hogar_active_lista_tipo_v1';
  var EXPANDED_MAP_KEY = 'hogar_expanded_listas_v1';
  var DEFAULT_ITEM_TYPES = [
    'Almacén', 'Lácteos', 'Verdulería', 'Carnicería', 'Panadería',
    'Bebidas', 'Limpieza', 'Higiene', 'Farmacia', 'Ferretería',
    'Mascotas', 'Hogar', 'Comidas', 'Otros'
  ];

  var getState = null;
  var activeTipoId = U.safeGet(ACTIVE_TIPO_KEY) || '';
  var expandedMap = loadExpandedMap();
  var showArchivedByTipo = {};
  var pendingFocusListId = '';

  function loadExpandedMap() {
    try {
      var raw = U.safeGet(EXPANDED_MAP_KEY);
      var parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (e) {
      return {};
    }
  }

  function saveExpandedMap() {
    try {
      U.safeSet(EXPANDED_MAP_KEY, JSON.stringify(expandedMap));
    } catch (e) {}
  }

  function ensureTipoBucket(tipoId, activeListsForTipo) {
    if (!tipoId) return { init: true, open: {} };
    if (!expandedMap[tipoId] || typeof expandedMap[tipoId] !== 'object') {
      var open = {};
      if (activeListsForTipo && activeListsForTipo.length > 0) {
        open[activeListsForTipo[0].id] = true;
      }
      expandedMap[tipoId] = { init: true, open: open };
      saveExpandedMap();
    } else if (!expandedMap[tipoId].open || typeof expandedMap[tipoId].open !== 'object') {
      expandedMap[tipoId].open = {};
    }
    return expandedMap[tipoId];
  }

  function setListExpanded(tipoId, listId, isOpen) {
    if (!tipoId || !listId) return;
    var bucket = ensureTipoBucket(tipoId, []);
    if (isOpen) bucket.open[listId] = true;
    else delete bucket.open[listId];
    saveExpandedMap();
  }

  function isListExpanded(tipoId, listId, activeListsForTipo) {
    var bucket = ensureTipoBucket(tipoId, activeListsForTipo);
    return Boolean(bucket.open[listId]);
  }

  function getRawListasData() {
    var st = getState ? getState() : null;
    return (st && st.listas) || { tipos: [], listas: [], items: [], catalogo: [] };
  }

  /**
   * Normalización retrocompatible por si el caché local aún no trae `tipos`.
   */
  function getNormalizedData() {
    var raw = getRawListasData();
    var rawTipos = Array.isArray(raw.tipos) ? raw.tipos : [];
    var rawListas = Array.isArray(raw.listas) ? raw.listas : [];
    var rawItems = Array.isArray(raw.items) ? raw.items : [];
    var rawCatalogo = Array.isArray(raw.catalogo) ? raw.catalogo : [];

    var tipos = rawTipos.slice();
    var listas = rawListas.map(function (l) {
      return Object.assign({}, l, {
        fecha_limite: String(l.fecha_limite || '').trim().slice(0, 10),
        archivada: U.toBool(l.archivada, false),
        orden: Number(l.orden) || 99
      });
    });

    if (!tipos.length && listas.length) {
      var seen = {};
      listas.forEach(function (l, idx) {
        var tid = String(l.tipo_id || '').trim() || ('tipo_v_' + l.id);
        l.tipo_id = tid;
        if (!seen[tid]) {
          seen[tid] = true;
          tipos.push({
            id: tid,
            nombre: l.nombre || 'General',
            icono: l.icono || '📝',
            color: l.color || '#0284c7',
            orden: Number(l.orden) || (idx + 1),
            activo: true
          });
        }
      });
    } else if (tipos.length) {
      var validIds = {};
      tipos.forEach(function (t) { validIds[t.id] = true; });
      var fallbackId = validIds['tipo_super'] ? 'tipo_super' : tipos[0].id;
      listas.forEach(function (l) {
        if (!l.tipo_id || !validIds[l.tipo_id]) {
          l.tipo_id = fallbackId;
        }
      });
    }

    tipos.sort(function (a, b) {
      return (Number(a.orden) || 99) - (Number(b.orden) || 99) ||
        String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es');
    });

    return { tipos: tipos, listas: listas, items: rawItems, catalogo: rawCatalogo };
  }

  function getActiveTipo(norm) {
    var data = norm || getNormalizedData();
    if (!data.tipos.length) return null;
    var found = data.tipos.find(function (t) { return t.id === activeTipoId; });
    if (!found) {
      found = data.tipos[0];
      activeTipoId = found.id;
      U.safeSet(ACTIVE_TIPO_KEY, activeTipoId);
    }
    return found;
  }

  function sortActiveLists(arr) {
    return arr.slice().sort(function (a, b) {
      var fa = a.fecha_limite || '';
      var fb = b.fecha_limite || '';
      if (fa && fb) return fa.localeCompare(fb) || (a.orden - b.orden);
      if (fa && !fb) return -1;
      if (!fa && fb) return 1;
      return (a.orden - b.orden) || String(a.nombre || '').localeCompare(String(b.nombre || ''), 'es');
    });
  }

  function sortArchivedLists(arr) {
    return arr.slice().sort(function (a, b) {
      return String(b.actualizado_en || '').localeCompare(String(a.actualizado_en || ''));
    });
  }

  function getMergedCatalog() {
    var data = getNormalizedData();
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
    data.catalogo.forEach(function (c) { register(c.texto, c.categoria, c.usos); });
    data.items.forEach(function (it) { register(it.texto, it.categoria, 1); });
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

  function getItemCatOptionsHtml(selectedVal) {
    var types = getAllTypesList();
    return '<option value="">Tipo (auto / Otros)</option>' + types.map(function (t) {
      return '<option value="' + U.escapeHtml(t) + '"' + (selectedVal === t ? ' selected' : '') + '>' + U.escapeHtml(t) + '</option>';
    }).join('');
  }

  function populateEditItemCatSelect() {
    var types = getAllTypesList();
    var editSel = U.byId('liEditCat');
    if (editSel) {
      var prevE = editSel.value;
      editSel.innerHTML = types.map(function (t) {
        return '<option value="' + U.escapeHtml(t) + '">' + U.escapeHtml(t) + '</option>';
      }).join('');
      if (prevE) editSel.value = prevE;
    }
  }

  function populateTipoSelect(selectedId) {
    var sel = U.byId('listaTipoSelect');
    if (!sel) return;
    var tipos = getNormalizedData().tipos;
    sel.innerHTML = tipos.map(function (t) {
      return '<option value="' + U.escapeHtml(t.id) + '"' + (t.id === selectedId ? ' selected' : '') + '>' +
        U.escapeHtml((t.icono || '📁') + ' ' + t.nombre) + '</option>';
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

  function formatShareShortIcon(lista) {
    var prop = String(lista.propietario || '').trim().toLowerCase();
    var comp = String(lista.compartida_con || '').trim().toLowerCase();
    if (!comp && prop) return '🔒';
    if (!prop || comp === 'todos' || comp === '*') return '👨‍👩‍👧‍👦';
    return '👥';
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

  function getDeadlineInfo(isoDate, isDoneOrArchived) {
    if (!isoDate) return null;
    var diff = U.daysUntil(isoDate);
    if (diff === null) return null;
    var shortParts = isoDate.slice(0, 10).split('-');
    var ddmm = shortParts.length === 3 ? (shortParts[2] + '/' + shortParts[1]) : isoDate;

    if (isDoneOrArchived) {
      return { label: '📅 ' + ddmm, badgeCls: 'badge-archived', cardCls: '', level: 'ok', diff: diff };
    }
    if (diff < 0) {
      return { label: '⚠️ Venció ' + ddmm, badgeCls: 'badge-deadline-overdue', cardCls: 'deadline-overdue', level: 'danger', diff: diff };
    }
    if (diff === 0) {
      return { label: '⏰ Hoy', badgeCls: 'badge-deadline-soon', cardCls: 'deadline-soon', level: 'warn', diff: diff };
    }
    if (diff === 1) {
      return { label: '📅 Mañana', badgeCls: 'badge-deadline-soon', cardCls: 'deadline-soon', level: 'warn', diff: diff };
    }
    if (diff <= 3) {
      return { label: '📅 En ' + diff + ' días (' + ddmm + ')', badgeCls: 'badge-deadline-soon', cardCls: 'deadline-soon', level: 'warn', diff: diff };
    }
    return { label: '📅 ' + ddmm, badgeCls: 'badge-deadline-ok', cardCls: '', level: 'ok', diff: diff };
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

  function renderCatalogSuggestionsForList(listId, query) {
    var box = document.querySelector('[data-quick-suggestions="' + listId + '"]');
    if (!box) return;
    var q = String(query || '').trim().toLowerCase();
    if (!q) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    var pendingLower = {};
    getNormalizedData().items.forEach(function (it) {
      if (it.lista_id === listId && !it.completado) {
        pendingLower[String(it.texto || '').toLowerCase()] = true;
      }
    });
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
      return '<button type="button" class="chip-btn" data-lista-action="add-cat-item" data-list-id="' + U.escapeHtml(listId) + '" data-text="' + U.escapeHtml(c.texto) + '" data-cat="' + U.escapeHtml(c.categoria || '') + '">+ ' + U.escapeHtml(label) + '</button>';
    }).join('');
  }

  function itemRowHTML(it) {
    var qtyDisplay = it.cantidad ? String(it.cantidad) : '1';
    return (
      '<div class="list-item-row ' + (it.completado ? 'completed' : '') + '">' +
        '<button type="button" class="list-check-btn ' + (it.completado ? 'checked' : '') + '" data-lista-action="toggle-item" data-id="' + U.escapeHtml(it.id) + '" data-val="' + (it.completado ? '0' : '1') + '" aria-label="Marcar">' +
          (it.completado ? '✓' : '') +
        '</button>' +
        '<div class="list-item-body" data-lista-action="toggle-item" data-id="' + U.escapeHtml(it.id) + '" data-val="' + (it.completado ? '0' : '1') + '">' +
          '<div class="list-item-text">' + U.escapeHtml(it.texto) + '</div>' +
        '</div>' +
        (!it.completado
          ? '<div class="qty-stepper">' +
              '<button type="button" class="qty-btn" data-lista-action="qty-dec" data-id="' + U.escapeHtml(it.id) + '" aria-label="Restar">−</button>' +
              '<span class="qty-val">' + U.escapeHtml(qtyDisplay) + '</span>' +
              '<button type="button" class="qty-btn" data-lista-action="qty-inc" data-id="' + U.escapeHtml(it.id) + '" aria-label="Sumar">+</button>' +
            '</div>'
          : (it.cantidad ? '<span class="badge badge-archived">' + U.escapeHtml(it.cantidad) + '</span>' : '')) +
        '<button type="button" class="icon-btn list-row-icon" data-lista-action="toggle-freq" data-id="' + U.escapeHtml(it.id) + '" data-val="' + (it.frecuente ? '0' : '1') + '" title="Frecuente en este tipo">' +
          (it.frecuente ? '⭐' : '☆') +
        '</button>' +
        '<button type="button" class="icon-btn list-row-icon" data-lista-action="edit-item" data-id="' + U.escapeHtml(it.id) + '" title="Editar ítem" aria-label="Editar">✏️</button>' +
        '<button type="button" class="icon-btn list-row-icon danger" data-lista-action="delete-item" data-id="' + U.escapeHtml(it.id) + '" title="Eliminar">&times;</button>' +
      '</div>'
    );
  }

  function renderTipoFreqItems(tipoId, allListas, allItems, excludePendingLower) {
    var tipoListIds = {};
    allListas.forEach(function (l) {
      if (l.tipo_id === tipoId) tipoListIds[l.id] = true;
    });
    var freqMap = {};
    allItems.forEach(function (it) {
      if (!tipoListIds[it.lista_id] || !it.frecuente || !it.texto) return;
      var low = String(it.texto).trim().toLowerCase();
      if (!low || excludePendingLower[low]) return;
      if (!freqMap[low]) {
        freqMap[low] = { texto: String(it.texto).trim(), categoria: String(it.categoria || '').trim() };
      } else if (!freqMap[low].categoria && it.categoria) {
        freqMap[low].categoria = String(it.categoria).trim();
      }
    });
    return Object.keys(freqMap).map(function (k) { return freqMap[k]; }).sort(function (a, b) {
      return a.texto.localeCompare(b.texto, 'es');
    });
  }

  function renderAccordionCardHTML(lista, tipoId, allListas, allItems, activeListsForTipo) {
    var isArchived = Boolean(lista.archivada);
    var expanded = isListExpanded(tipoId, lista.id, activeListsForTipo);
    var items = allItems.filter(function (i) { return i.lista_id === lista.id; });
    var pending = items.filter(function (i) { return !i.completado; });
    var done = items.filter(function (i) { return i.completado; });
    var total = items.length;
    var allCompleted = total > 0 && pending.length === 0;
    var dl = getDeadlineInfo(lista.fecha_limite, isArchived || allCompleted);

    var progressTxt = total === 0
      ? 'Sin ítems'
      : (pending.length === 0 ? 'Completa (' + done.length + '/' + total + ')' : pending.length + ' pend. · ' + done.length + '/' + total);

    var cardClasses = ['lista-acc-card'];
    if (expanded) cardClasses.push('expanded');
    if (isArchived) cardClasses.push('archived');
    else if (dl && dl.cardCls) cardClasses.push(dl.cardCls);

    var bodyHtml = '';
    if (expanded) {
      var pendingLower = {};
      pending.forEach(function (p) { pendingLower[String(p.texto || '').toLowerCase()] = true; });
      var freqs = isArchived ? [] : renderTipoFreqItems(tipoId, allListas, allItems, pendingLower);

      var groups = {};
      items.forEach(function (it) {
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

      var itemsHtml = '';
      if (items.length) {
        var completeBannerHtml = (pending.length === 0 && done.length > 0 && !isArchived)
          ? '<div class="lista-complete-banner" style="margin-bottom:0.6rem">' +
              '<span>🎉 ¡Lista completa! Todo tachado.</span>' +
              '<button type="button" class="btn btn-xs btn-outline" data-lista-action="toggle-archive" data-id="' + U.escapeHtml(lista.id) + '" data-val="1">📦 Archivar lista</button>' +
            '</div>'
          : '';
        itemsHtml = completeBannerHtml + groupNames.map(function (cat) {
          var arr = groups[cat].slice().sort(function (a, b) {
            var aDone = Boolean(a.completado);
            var bDone = Boolean(b.completado);
            if (aDone !== bDone) return aDone ? 1 : -1;
            return String(a.texto || '').localeCompare(String(b.texto || ''), 'es');
          });
          var gPend = arr.filter(function (x) { return !x.completado; }).length;
          var gTotal = arr.length;
          var badgeHtml = gPend === 0
            ? '<span class="badge badge-archived">✓ ' + gTotal + '</span>'
            : (gPend < gTotal
              ? '<span class="badge badge-pending">' + gPend + '/' + gTotal + '</span>'
              : '<span class="badge badge-pending">' + gPend + '</span>');
          return (
            '<div class="list-group">' +
              '<div class="list-group-header"><span>' + U.escapeHtml(cat) + '</span>' + badgeHtml + '</div>' +
              arr.map(itemRowHTML).join('') +
            '</div>'
          );
        }).join('');
      } else {
        itemsHtml = '<div class="empty-state" style="padding:0.9rem">Sin ítems todavía.</div>';
      }

      var catOpts = getItemCatOptionsHtml('');
      bodyHtml =
        '<div class="lista-acc-body">' +
          '<div class="lista-acc-share-line">' + U.escapeHtml(formatShareBadge(lista)) + '</div>' +
          (isArchived
            ? '<div class="lista-archived-banner">' +
                '<span>📦 Lista archivada</span>' +
                '<button type="button" class="btn btn-xs btn-outline" data-lista-action="toggle-archive" data-id="' + U.escapeHtml(lista.id) + '" data-val="0">↩️ Restaurar</button>' +
              '</div>'
            : '<form class="list-quick-form" data-lista-quick-form="' + U.escapeHtml(lista.id) + '">' +
                '<div class="list-quick-add">' +
                  '<input type="text" class="form-control" data-quick-text="' + U.escapeHtml(lista.id) + '" placeholder="Agregar ítem..." required autocomplete="off" />' +
                  '<input type="text" class="form-control qty-input" data-quick-qty="' + U.escapeHtml(lista.id) + '" placeholder="Cant." />' +
                  '<button type="submit" class="btn btn-primary">+</button>' +
                '</div>' +
                '<div class="list-quick-row2">' +
                  '<select class="form-control lista-cat-select" data-quick-cat="' + U.escapeHtml(lista.id) + '" aria-label="Categoría del ítem">' + catOpts + '</select>' +
                '</div>' +
              '</form>' +
              '<div class="chip-row hidden" data-quick-suggestions="' + U.escapeHtml(lista.id) + '" style="margin-bottom:0.65rem"></div>' +
              (freqs.length
                ? '<div style="margin-bottom:0.7rem">' +
                    '<div class="text-muted" style="font-size:0.74rem;font-weight:700;margin-bottom:0.28rem">⭐ Frecuentes de este tipo (1 toque):</div>' +
                    '<div class="chip-row">' +
                      freqs.map(function (f) {
                        return '<button type="button" class="chip-btn" data-lista-action="add-freq" data-list-id="' + U.escapeHtml(lista.id) + '" data-text="' + U.escapeHtml(f.texto) + '" data-cat="' + U.escapeHtml(f.categoria || '') + '">+ ' + U.escapeHtml(f.texto) + '</button>';
                      }).join('') +
                    '</div>' +
                  '</div>'
                : '')) +
          itemsHtml +
          (done.length && !isArchived
            ? '<div class="lista-clear-done-bar">' +
                '<button type="button" class="btn btn-xs btn-danger-soft" data-lista-action="clear-done" data-list-id="' + U.escapeHtml(lista.id) + '">Limpiar tachados (' + done.length + ')</button>' +
              '</div>'
            : '') +
        '</div>';
    }

    return (
      '<div class="' + cardClasses.join(' ') + '" data-lista-card="' + U.escapeHtml(lista.id) + '">' +
        '<div class="lista-acc-head">' +
          '<button type="button" class="lista-acc-toggle" data-lista-action="toggle-expand" data-id="' + U.escapeHtml(lista.id) + '" aria-expanded="' + (expanded ? 'true' : 'false') + '">' +
            '<span class="lista-acc-chevron">▸</span>' +
            '<div class="lista-acc-main">' +
              '<div class="lista-acc-title-row">' +
                '<span class="lista-acc-title">' + U.escapeHtml((lista.icono || '📝') + ' ' + lista.nombre) + '</span>' +
                (dl ? '<span class="badge ' + dl.badgeCls + '">' + U.escapeHtml(dl.label) + '</span>' : '') +
              '</div>' +
              '<div class="lista-acc-meta">' +
                '<span>' + U.escapeHtml(progressTxt) + '</span>' +
                '<span>· ' + formatShareShortIcon(lista) + '</span>' +
              '</div>' +
            '</div>' +
          '</button>' +
          '<div class="lista-acc-actions">' +
            '<button type="button" class="icon-btn list-row-icon" data-lista-action="toggle-archive" data-id="' + U.escapeHtml(lista.id) + '" data-val="' + (isArchived ? '0' : '1') + '" title="' + (isArchived ? 'Restaurar lista' : 'Archivar lista') + '" aria-label="' + (isArchived ? 'Restaurar' : 'Archivar') + '">' +
              (isArchived ? '↩️' : '📦') +
            '</button>' +
            '<button type="button" class="icon-btn list-row-icon" data-lista-action="edit-list" data-id="' + U.escapeHtml(lista.id) + '" title="Editar lista" aria-label="Editar lista">✏️</button>' +
          '</div>' +
        '</div>' +
        bodyHtml +
      '</div>'
    );
  }

  function render() {
    populateEditItemCatSelect();
    var data = getNormalizedData();
    var tiposBar = U.byId('listasTiposBar');
    var tipoTitle = U.byId('listasTipoTitle');
    var tipoMeta = U.byId('listasTipoMeta');
    var editTipoBtn = U.byId('btnListaTipoEdit');
    var newListBtn = U.byId('btnListaNew');
    var toggleArchBtn = U.byId('btnListaToggleArchived');
    var accWrap = U.byId('listasAccordionWrap');
    var archSection = U.byId('listasArchivedSection');
    var archWrap = U.byId('listasArchivedWrap');
    var archCountEl = U.byId('listasArchivedCount');
    if (!tiposBar || !accWrap) return;

    var activeTipo = getActiveTipo(data);

    // Barra superior de Tipos
    tiposBar.innerHTML = data.tipos.map(function (t) {
      var listIds = {};
      data.listas.forEach(function (l) {
        if (l.tipo_id === t.id && !l.archivada) listIds[l.id] = true;
      });
      var pend = data.items.filter(function (i) { return listIds[i.lista_id] && !i.completado; }).length;
      return (
        '<button type="button" class="subtab-btn ' + (activeTipo && activeTipo.id === t.id ? 'active' : '') + '" data-lista-action="select-tipo" data-id="' + U.escapeHtml(t.id) + '">' +
          U.escapeHtml((t.icono || '📁') + ' ' + t.nombre) + (pend ? ' (' + pend + ')' : '') +
        '</button>'
      );
    }).join('');

    if (!activeTipo) {
      if (tipoTitle) tipoTitle.textContent = 'Sin tipos';
      if (tipoMeta) tipoMeta.textContent = '';
      if (editTipoBtn) editTipoBtn.classList.add('hidden');
      if (newListBtn) newListBtn.classList.add('hidden');
      if (toggleArchBtn) toggleArchBtn.classList.add('hidden');
      accWrap.innerHTML = '<div class="card empty-state">Crea un tipo de lista (ej: Supermercado) para empezar.</div>';
      if (archSection) archSection.classList.add('hidden');
      return;
    }

    if (editTipoBtn) editTipoBtn.classList.remove('hidden');
    if (newListBtn) newListBtn.classList.remove('hidden');

    var activeLists = sortActiveLists(data.listas.filter(function (l) {
      return l.tipo_id === activeTipo.id && !l.archivada;
    }));
    var archivedLists = sortArchivedLists(data.listas.filter(function (l) {
      return l.tipo_id === activeTipo.id && l.archivada;
    }));

    // Total pendientes del tipo
    var activeIds = {};
    activeLists.forEach(function (l) { activeIds[l.id] = true; });
    var totalPend = data.items.filter(function (i) { return activeIds[i.lista_id] && !i.completado; }).length;

    if (tipoTitle) tipoTitle.textContent = (activeTipo.icono || '📁') + ' ' + activeTipo.nombre;
    if (tipoMeta) {
      tipoMeta.textContent = activeLists.length + (activeLists.length === 1 ? ' lista activa' : ' listas activas') +
        (totalPend ? ' · ' + totalPend + (totalPend === 1 ? ' ítem pendiente' : ' ítems pendientes') : ' · Al día');
    }

    var showArch = Boolean(showArchivedByTipo[activeTipo.id]) && archivedLists.length > 0;
    if (toggleArchBtn) {
      toggleArchBtn.classList.toggle('hidden', archivedLists.length === 0);
      toggleArchBtn.textContent = showArch
        ? 'Ocultar archivadas'
        : '📦 Archivadas (' + archivedLists.length + ')';
    }

    // Asegurar bucket inicializado para auto-expandir la primera lista activa al visitar el tipo por primera vez
    ensureTipoBucket(activeTipo.id, activeLists);

    if (!activeLists.length) {
      accWrap.innerHTML = '<div class="card empty-state">No hay listas activas en <strong>' + U.escapeHtml(activeTipo.nombre) + '</strong>. Toca "+ Nueva lista" para crear una.</div>';
    } else {
      accWrap.innerHTML = activeLists.map(function (l) {
        return renderAccordionCardHTML(l, activeTipo.id, data.listas, data.items, activeLists);
      }).join('');
    }

    if (archSection && archWrap && archCountEl) {
      archSection.classList.toggle('hidden', !showArch);
      archCountEl.textContent = String(archivedLists.length);
      archWrap.innerHTML = showArch
        ? archivedLists.map(function (l) {
            return renderAccordionCardHTML(l, activeTipo.id, data.listas, data.items, activeLists);
          }).join('')
        : '';
    }

    if (pendingFocusListId) {
      var fid = pendingFocusListId;
      pendingFocusListId = '';
      var focusInput = document.querySelector('[data-quick-text="' + fid + '"]');
      if (focusInput) focusInput.focus();
    }
  }

  function addItemQuick(listId, texto, cantidad, overrideCat) {
    if (!listId) return;
    var clean = String(texto || '').trim();
    if (!clean) return;
    var inputCat = document.querySelector('[data-quick-cat="' + listId + '"]');
    var cat = String(overrideCat !== undefined ? overrideCat : (inputCat ? inputCat.value : '')).trim();
    if (!cat) {
      var match = getMergedCatalog().find(function (c) {
        return c.texto.toLowerCase() === clean.toLowerCase();
      });
      cat = (match && match.categoria) ? match.categoria : 'Otros';
    }
    pendingFocusListId = listId;
    SYNC.mutate('listas_saveItem', {
      id: U.uid('item'),
      _isNew: true,
      _updateCatalog: true,
      lista_id: listId,
      texto: clean,
      cantidad: String(cantidad || '').trim(),
      categoria: cat,
      completado: false,
      frecuente: false
    });
  }

  function openEditItemModal(itemId) {
    var it = getNormalizedData().items.find(function (x) { return x.id === itemId; });
    if (!it) return;
    populateEditItemCatSelect();
    U.byId('liEditId').value = it.id;
    U.byId('liEditTexto').value = it.texto || '';
    U.byId('liEditQty').value = it.cantidad || '';
    var cat = String(it.categoria || 'Otros').trim() || 'Otros';
    var sel = U.byId('liEditCat');
    if (sel) sel.value = cat;
    U.byId('liEditCatCustom').value = '';
    UI.openModal('listaItemModal');
  }

  function ensureSuperTipo() {
    var data = getNormalizedData();
    var found = data.tipos.find(function (t) {
      return t.id === 'tipo_super' || String(t.nombre || '').toLowerCase().indexOf('super') !== -1;
    });
    if (found) return found;
    var newTipo = {
      id: 'tipo_super',
      _isNew: true,
      nombre: 'Supermercado',
      icono: '🛒',
      color: '#0284c7',
      orden: 1
    };
    SYNC.mutate('listas_saveTipo', newTipo);
    return newTipo;
  }

  /**
   * Crea una nueva lista dentro del tipo Supermercado con los ingredientes escalados desde Comidas.
   */
  function createSuperListFromComidas(opts) {
    opts = opts || {};
    var superTipo = ensureSuperTipo();
    var data = getNormalizedData();
    var baseName = String(opts.nombre || 'Menú semanal').trim();
    var existingNames = {};
    data.listas.forEach(function (l) {
      if (l.tipo_id === superTipo.id && !l.archivada) {
        existingNames[String(l.nombre || '').trim().toLowerCase()] = true;
      }
    });
    var listName = baseName;
    var suffix = 2;
    while (existingNames[listName.toLowerCase()]) {
      listName = baseName + ' (' + suffix + ')';
      suffix++;
    }

    var listId = U.uid('lista');
    var sameTipoCount = data.listas.filter(function (l) { return l.tipo_id === superTipo.id; }).length;
    SYNC.mutate('listas_save', {
      id: listId,
      _isNew: true,
      tipo_id: superTipo.id,
      nombre: listName,
      icono: '🍽️',
      color: superTipo.color || '#0284c7',
      orden: sameTipoCount + 1,
      propietario: String(getMe().email || '').toLowerCase(),
      compartida_con: 'todos',
      fecha_limite: String(opts.fecha_limite || '').trim().slice(0, 10),
      archivada: false
    });

    var rawItems = Array.isArray(opts.items) ? opts.items : [];
    var seen = {};
    var cleanItems = [];
    rawItems.forEach(function (entry) {
      var texto = typeof entry === 'string' ? entry.trim() : String((entry && entry.texto) || '').trim();
      if (!texto) return;
      var low = texto.toLowerCase();
      if (seen[low]) return;
      seen[low] = true;
      cleanItems.push({
        id: U.uid('item'),
        texto: texto,
        cantidad: typeof entry === 'string' ? '' : String((entry && entry.cantidad) || '').trim(),
        categoria: typeof entry === 'string' ? '' : String((entry && entry.categoria) || '').trim()
      });
    });

    var p = cleanItems.length
      ? SYNC.mutate('listas_addBatchItems', { lista_id: listId, items: cleanItems })
      : Promise.resolve();

    activeTipoId = superTipo.id;
    U.safeSet(ACTIVE_TIPO_KEY, activeTipoId);
    setListExpanded(superTipo.id, listId, true);

    return Promise.resolve(p).then(function () {
      return { added: cleanItems.length, listName: listName, listId: listId, tipoId: superTipo.id };
    });
  }

  /**
   * Alias retrocompatible.
   */
  function addIngredientsToSuper(ingredientsArray) {
    var today = U.getTodayISO();
    var parts = today.split('-');
    return createSuperListFromComidas({
      nombre: 'Menú ' + parts[2] + '/' + parts[1],
      fecha_limite: today,
      items: (ingredientsArray || []).map(function (t) { return { texto: t, cantidad: '', categoria: '' }; })
    });
  }

  /**
   * Devuelve listas activas (no archivadas) con fecha límite próxima (<= 7 días) o vencidas
   * que aún no estén 100% tachadas. Usado en la vista Hoy.
   */
  function getUpcomingLists() {
    var data = getNormalizedData();
    var tiposById = {};
    data.tipos.forEach(function (t) { tiposById[t.id] = t; });
    var alerts = [];

    data.listas.forEach(function (l) {
      if (l.archivada || !l.fecha_limite) return;
      var diff = U.daysUntil(l.fecha_limite);
      if (diff === null || diff > 7) return;
      var items = data.items.filter(function (i) { return i.lista_id === l.id; });
      var pend = items.filter(function (i) { return !i.completado; }).length;
      if (items.length > 0 && pend === 0) return;

      var tipo = tiposById[l.tipo_id];
      var tipoName = tipo ? tipo.nombre : '';
      var detail = pend > 0 ? (pend + (pend === 1 ? ' pend.' : ' pend.')) : 'Vacía';
      if (diff < 0) detail += ' · venció';
      else if (diff === 0) detail += ' · hoy';
      else if (diff === 1) detail += ' · mañana';
      else detail += ' · en ' + diff + ' días';

      alerts.push({
        listId: l.id,
        tipoId: l.tipo_id,
        icon: l.icono || (tipo && tipo.icono) || '📝',
        title: l.nombre + (tipoName ? ' (' + tipoName + ')' : ''),
        detail: detail,
        date: l.fecha_limite,
        level: diff < 0 ? 'danger' : 'warn'
      });
    });

    return alerts.sort(function (a, b) { return a.date.localeCompare(b.date); });
  }

  function openList(tipoId, listId) {
    if (tipoId) {
      activeTipoId = tipoId;
      U.safeSet(ACTIVE_TIPO_KEY, activeTipoId);
    }
    if (tipoId && listId) {
      setListExpanded(tipoId, listId, true);
    }
    render();
  }

  function focusQuickAdd() {
    var data = getNormalizedData();
    var tipo = getActiveTipo(data);
    if (!tipo) return;
    var activeLists = sortActiveLists(data.listas.filter(function (l) {
      return l.tipo_id === tipo.id && !l.archivada;
    }));
    if (!activeLists.length) return;
    var targetList = activeLists.find(function (l) { return isListExpanded(tipo.id, l.id, activeLists); }) || activeLists[0];
    setListExpanded(tipo.id, targetList.id, true);
    pendingFocusListId = targetList.id;
    render();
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

  function openTipoModal(tipoId) {
    U.byId('listaTipoForm').reset();
    var data = getNormalizedData();
    var delBtn = U.byId('btnListaTipoDelete');
    var existing = tipoId ? data.tipos.find(function (t) { return t.id === tipoId; }) : null;

    if (existing) {
      U.byId('listaTipoModalTitle').textContent = 'Editar Tipo de Lista';
      U.byId('listaTipoId').value = existing.id;
      U.byId('listaTipoIcono').value = existing.icono || '📁';
      U.byId('listaTipoColor').value = existing.color || '#0284c7';
      U.byId('listaTipoNombre').value = existing.nombre || '';
      delBtn.classList.toggle('hidden', data.tipos.length <= 1);
    } else {
      U.byId('listaTipoModalTitle').textContent = 'Nuevo Tipo de Lista';
      U.byId('listaTipoId').value = '';
      U.byId('listaTipoIcono').value = '📁';
      U.byId('listaTipoColor').value = '#0284c7';
      delBtn.classList.add('hidden');
    }
    UI.openModal('listaTipoModal');
  }

  function openListaModal(listaId) {
    U.byId('listaForm').reset();
    var data = getNormalizedData();
    var activeTipo = getActiveTipo(data);
    var delBtn = U.byId('btnListaDelete');
    var me = getMe();
    var existing = listaId ? data.listas.find(function (l) { return l.id === listaId; }) : null;

    if (existing) {
      populateTipoSelect(existing.tipo_id);
      U.byId('listaModalTitle').textContent = 'Editar Lista';
      U.byId('listaId').value = existing.id;
      U.byId('listaIcono').value = existing.icono || '📝';
      U.byId('listaNombre').value = existing.nombre;
      U.byId('listaFechaLimite').value = existing.fecha_limite || '';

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
      var targetTid = activeTipo ? activeTipo.id : '';
      populateTipoSelect(targetTid);
      U.byId('listaModalTitle').textContent = 'Nueva Lista';
      U.byId('listaId').value = '';
      U.byId('listaIcono').value = (activeTipo && activeTipo.icono) || '📝';
      U.byId('listaFechaLimite').value = '';
      U.byId('listaShareMode').value = 'todos';
      populateShareCheckboxes([]);
      delBtn.classList.add('hidden');
    }
    syncShareVisibility();
    UI.openModal('listaModal');
  }

  function bindEvents() {
    U.byId('btnListaTipoNew').addEventListener('click', function () { openTipoModal(); });
    U.byId('btnListaTipoEdit').addEventListener('click', function () {
      var activeTipo = getActiveTipo();
      if (activeTipo) openTipoModal(activeTipo.id);
    });
    U.byId('btnListaNew').addEventListener('click', function () { openListaModal(); });
    U.byId('btnListaToggleArchived').addEventListener('click', function () {
      var activeTipo = getActiveTipo();
      if (!activeTipo) return;
      showArchivedByTipo[activeTipo.id] = !showArchivedByTipo[activeTipo.id];
      render();
    });
    U.byId('listaShareMode').addEventListener('change', syncShareVisibility);

    // Guardar Tipo
    U.byId('listaTipoForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var idVal = U.byId('listaTipoId').value;
      var isNew = !idVal;
      var id = isNew ? U.uid('tipo') : idVal;
      var data = getNormalizedData();
      var existing = !isNew ? data.tipos.find(function (t) { return t.id === id; }) : null;
      var payload = {
        id: id,
        _isNew: isNew,
        nombre: U.byId('listaTipoNombre').value.trim(),
        icono: U.byId('listaTipoIcono').value.trim() || '📁',
        color: U.byId('listaTipoColor').value || '#0284c7',
        orden: existing ? (Number(existing.orden) || 10) : (data.tipos.length + 1)
      };
      activeTipoId = id;
      U.safeSet(ACTIVE_TIPO_KEY, activeTipoId);
      UI.closeModal('listaTipoModal');
      SYNC.mutate('listas_saveTipo', payload);
      UI.showToast(isNew ? 'Tipo creado' : 'Tipo actualizado');
    });

    U.byId('btnListaTipoDelete').addEventListener('click', function () {
      var id = U.byId('listaTipoId').value;
      if (!id) return;
      var data = getNormalizedData();
      if (data.tipos.length <= 1) {
        UI.showToast('Debe existir al menos un tipo de lista.');
        return;
      }
      var count = data.listas.filter(function (l) { return l.tipo_id === id; }).length;
      var msg = count
        ? '<p>¿Eliminar este tipo, sus <strong>' + count + '</strong> lista(s) y todos sus ítems?</p>'
        : '<p>¿Eliminar este tipo de lista?</p>';
      UI.openConfirm('Eliminar tipo', msg, 'Eliminar', function () {
        UI.closeModal('listaTipoModal');
        if (activeTipoId === id) activeTipoId = '';
        delete expandedMap[id];
        saveExpandedMap();
        SYNC.mutate('listas_deleteTipo', { id: id });
        UI.showToast('Tipo eliminado');
      });
    });

    // Guardar Lista
    U.byId('listaForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var idVal = U.byId('listaId').value;
      var isNew = !idVal;
      var id = isNew ? U.uid('lista') : idVal;
      var data = getNormalizedData();
      var existing = !isNew ? data.listas.find(function (l) { return l.id === id; }) : null;
      var tipoId = U.byId('listaTipoSelect').value || (getActiveTipo(data) && getActiveTipo(data).id) || 'tipo_super';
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
        tipo_id: tipoId,
        nombre: U.byId('listaNombre').value.trim(),
        icono: U.byId('listaIcono').value.trim() || '📝',
        color: '#0284c7',
        orden: existing ? (Number(existing.orden) || 10) : (data.listas.filter(function (l) { return l.tipo_id === tipoId; }).length + 1),
        propietario: existing ? (existing.propietario || '') : String(getMe().email || '').toLowerCase(),
        compartida_con: compartida,
        fecha_limite: U.byId('listaFechaLimite').value || '',
        archivada: existing ? Boolean(existing.archivada) : false
      };

      activeTipoId = tipoId;
      U.safeSet(ACTIVE_TIPO_KEY, activeTipoId);
      setListExpanded(tipoId, id, true);
      UI.closeModal('listaModal');
      SYNC.mutate('listas_save', payload);
      UI.showToast(isNew ? 'Lista creada' : 'Lista actualizada');
    });

    U.byId('btnListaDelete').addEventListener('click', function () {
      var id = U.byId('listaId').value;
      if (!id) return;
      UI.openConfirm('Eliminar lista', '<p>¿Eliminar esta lista y todos sus ítems?</p>', 'Eliminar', function () {
        UI.closeModal('listaModal');
        SYNC.mutate('listas_delete', { id: id });
        UI.showToast('Lista eliminada');
      });
    });

    // Editar ítem
    U.byId('listaItemForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var id = U.byId('liEditId').value;
      var it = getNormalizedData().items.find(function (x) { return x.id === id; });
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

    // Delegación para formularios quick-add dentro de cada acordeón
    document.body.addEventListener('submit', function (e) {
      var form = e.target.closest('form[data-lista-quick-form]');
      if (!form) return;
      e.preventDefault();
      var listId = form.dataset.listaQuickForm;
      var txtEl = form.querySelector('[data-quick-text]');
      var qtyEl = form.querySelector('[data-quick-qty]');
      if (!txtEl) return;
      addItemQuick(listId, txtEl.value, qtyEl ? qtyEl.value : '');
    });

    document.body.addEventListener('input', function (e) {
      var txtEl = e.target.closest('[data-quick-text]');
      if (!txtEl) return;
      var listId = txtEl.dataset.quickText;
      var val = txtEl.value;
      renderCatalogSuggestionsForList(listId, val);
      var catSel = document.querySelector('[data-quick-cat="' + listId + '"]');
      if (catSel && !catSel.value && val.trim()) {
        var exact = getMergedCatalog().find(function (c) {
          return c.texto.toLowerCase() === val.trim().toLowerCase();
        });
        if (exact && exact.categoria) catSel.value = exact.categoria;
      }
    });

    // Delegación de clics
    document.body.addEventListener('click', function (e) {
      var target = e.target.closest('[data-lista-action]');
      if (!target) return;
      var act = target.dataset.listaAction;
      var id = target.dataset.id;

      if (act === 'select-tipo') {
        activeTipoId = id;
        U.safeSet(ACTIVE_TIPO_KEY, activeTipoId);
        render();
      } else if (act === 'toggle-expand') {
        var data = getNormalizedData();
        var lst = data.listas.find(function (l) { return l.id === id; });
        if (!lst) return;
        var activeForTipo = sortActiveLists(data.listas.filter(function (l) {
          return l.tipo_id === lst.tipo_id && !l.archivada;
        }));
        var nextOpen = !isListExpanded(lst.tipo_id, id, activeForTipo);
        setListExpanded(lst.tipo_id, id, nextOpen);
        render();
      } else if (act === 'edit-list') {
        openListaModal(id);
      } else if (act === 'toggle-archive') {
        var doArchive = target.dataset.val === '1';
        SYNC.mutate('listas_toggleArchive', { id: id, archivada: doArchive });
        UI.showToast(doArchive ? 'Lista archivada 📦' : 'Lista restaurada');
      } else if (act === 'clear-done') {
        var clId = target.dataset.listId;
        var clList = getNormalizedData().listas.find(function (l) { return l.id === clId; });
        if (!clList) return;
        UI.openConfirm('Limpiar tachados', '<p>¿Quitar todos los ítems tachados de <strong>' + U.escapeHtml(clList.nombre) + '</strong>?</p>', 'Limpiar', function () {
          SYNC.mutate('listas_clearCompleted', { lista_id: clId });
          UI.showToast('Lista limpia');
        });
      } else if (act === 'toggle-item') {
        SYNC.mutate('listas_toggleItem', { id: id, completado: target.dataset.val === '1' });
      } else if (act === 'qty-inc' || act === 'qty-dec') {
        var it = getNormalizedData().items.find(function (x) { return x.id === id; });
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
        var cListId = target.dataset.listId;
        var qEl = document.querySelector('[data-quick-qty="' + cListId + '"]');
        addItemQuick(cListId, target.dataset.text, qEl ? qEl.value : '', target.dataset.cat);
      } else if (act === 'add-freq') {
        addItemQuick(target.dataset.listId, target.dataset.text, '', target.dataset.cat || undefined);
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
    createSuperListFromComidas: createSuperListFromComidas,
    addIngredientsToSuper: addIngredientsToSuper,
    getUpcomingLists: getUpcomingLists,
    openList: openList,
    focusQuickAdd: focusQuickAdd
  };
})();
