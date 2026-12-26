/**
 * HOGAR — Módulo Vehículos y Mantenimiento (js/modules/mantenimiento.js)
 * Foto de perfil en tarjeta, galería de fotos por vehículo en Drive y semáforo de vencimientos.
 */
(function () {
  'use strict';

  var U = window.HogarUtils;
  var API = window.HogarAPI;
  var SYNC = window.HogarSync;
  var UI = window.HogarUI;

  var getState = null;
  var onDataChanged = null;
  var pendingActivoPerfilFile = null;
  var pendingGalleryFile = null;
  var pendingMantoFile = null;
  var galleryActivoId = '';
  var imgUrlCache = {};

  function getMantoData() {
    var st = getState ? getState() : null;
    return (st && st.mantenimiento) || { activos: [], mantenimientos: [] };
  }

  function getFileObjectUrl(fileId) {
    if (!fileId) return Promise.reject(new Error('Sin ID'));
    if (imgUrlCache[fileId]) return Promise.resolve(imgUrlCache[fileId]);
    return API.getFileCached(fileId).then(function (data) {
      var blob = U.base64ToBlob(data.base64, data.mimeType || 'image/jpeg');
      var url = URL.createObjectURL(blob);
      imgUrlCache[fileId] = url;
      return url;
    });
  }

  function hydrateLazyImages() {
    document.querySelectorAll('img[data-drive-img]').forEach(function (img) {
      var fid = img.dataset.driveImg;
      if (!fid || img.dataset.loaded === '1') return;
      img.dataset.loaded = '1';
      getFileObjectUrl(fid).then(function (url) {
        img.src = url;
        img.style.display = 'block';
        var ph = img.parentNode.querySelector('.img-placeholder');
        if (ph) ph.style.display = 'none';
      }).catch(function () {});
    });
  }

  function getAlertStatus(fechaIso, proxKm, kmActual) {
    var worst = 'ok';
    var labels = [];
    if (fechaIso) {
      var d = U.daysUntil(fechaIso);
      if (d !== null) {
        if (d < 0) { worst = 'danger'; labels.push('Vencido hace ' + Math.abs(d) + 'd'); }
        else if (d <= 30) { if (worst !== 'danger') worst = 'warn'; labels.push('Vence en ' + d + 'd'); }
      }
    }
    if (proxKm !== '' && proxKm !== undefined && kmActual !== '' && kmActual !== undefined) {
      var diff = Number(proxKm) - Number(kmActual);
      if (diff <= 0) { worst = 'danger'; labels.push('Pasado de km'); }
      else if (diff <= 1500) { if (worst !== 'danger') worst = 'warn'; labels.push('Faltan ' + diff + ' km'); }
    }
    return { level: worst, text: labels.join(' · ') };
  }

  function getUpcomingAlerts() {
    var data = getMantoData();
    var alerts = [];
    data.activos.forEach(function (a) {
      if (a.seguro_vence) {
        var ds = U.daysUntil(a.seguro_vence);
        if (ds !== null && ds <= 30) {
          alerts.push({ date: String(a.seguro_vence).slice(0, 10), level: ds < 0 ? 'danger' : 'warn', title: 'Seguro · ' + a.nombre, detail: ds < 0 ? 'Vencido (' + U.formatDateEs(a.seguro_vence) + ')' : 'Vence en ' + ds + ' días' });
        }
      }
      if (a.vtv_vence) {
        var dv = U.daysUntil(a.vtv_vence);
        if (dv !== null && dv <= 30) {
          alerts.push({ date: String(a.vtv_vence).slice(0, 10), level: dv < 0 ? 'danger' : 'warn', title: 'VTV · ' + a.nombre, detail: dv < 0 ? 'Vencida (' + U.formatDateEs(a.vtv_vence) + ')' : 'Vence en ' + dv + ' días' });
        }
      }
      data.mantenimientos.filter(function (m) { return m.activo_id === a.id; }).forEach(function (m) {
        var st = getAlertStatus(m.prox_fecha, m.prox_km, a.km_actual);
        if (st.level !== 'ok') {
          alerts.push({ date: m.prox_fecha ? String(m.prox_fecha).slice(0, 10) : '', level: st.level, title: m.titulo + ' · ' + a.nombre, detail: st.text });
        }
      });
    });
    return alerts;
  }

  function render() {
    var data = getMantoData();
    var grid = U.byId('mantoActivosGrid');
    if (!data.activos.length) {
      grid.innerHTML = '<div class="card empty-state">Aún no hay vehículos ni equipos cargados. Agrega tu auto o equipos del hogar para llevar su historial y fotos.</div>';
      return;
    }

    grid.innerHTML = data.activos.map(function (a) {
      var fotos = U.parseJsonSafe(a.fotos_json, []);
      var mantos = data.mantenimientos.filter(function (m) { return m.activo_id === a.id; })
        .sort(function (x, y) { return String(y.fecha || '').localeCompare(String(x.fecha || '')); });
      var icon = a.tipo === 'Vehículo' ? '🚗' : '🏠';
      var segSt = getAlertStatus(a.seguro_vence, '', '');
      var vtvSt = getAlertStatus(a.vtv_vence, '', '');

      var mantosHtml = mantos.slice(0, 3).map(function (m) {
        var st = getAlertStatus(m.prox_fecha, m.prox_km, a.km_actual);
        var cls = st.level === 'danger' ? 'status-dot-danger' : st.level === 'warn' ? 'status-dot-warn' : 'status-dot-ok';
        return (
          '<div style="border-top:1px solid var(--border-soft);padding-top:0.5rem;margin-top:0.5rem;font-size:0.84rem">' +
            '<div style="display:flex;justify-content:space-between;gap:0.4rem">' +
              '<strong>' + U.escapeHtml(m.titulo) + '</strong>' +
              '<span class="text-muted">' + U.formatDateEs(m.fecha) + '</span>' +
            '</div>' +
            '<div class="text-muted">' +
              (m.km_realizado !== '' ? m.km_realizado + ' km · ' : '') +
              (m.costo ? U.formatCurrency(m.costo, 'ARS') + ' · ' : '') +
              (m.taller_proveedor ? U.escapeHtml(m.taller_proveedor) : '') +
            '</div>' +
            (st.text ? '<div class="' + cls + '" style="font-size:0.78rem">' + U.escapeHtml(st.text) + '</div>' : '') +
            '<div class="flex-wrap-gap" style="margin-top:0.3rem">' +
              (m.archivo_id ? '<button type="button" class="btn btn-sm btn-primary-soft" data-manto-action="view-file" data-file-id="' + U.escapeHtml(m.archivo_id) + '" data-file-name="' + U.escapeHtml(m.archivo_nombre || m.titulo) + '">📎 Comprobante</button>' : '') +
              '<button type="button" class="btn btn-sm btn-danger-soft" data-manto-action="delete-manto" data-id="' + U.escapeHtml(m.id) + '">Quitar</button>' +
            '</div>' +
          '</div>'
        );
      }).join('');

      return (
        '<div class="activo-card">' +
          '<div class="activo-cover" data-manto-action="open-gallery" data-id="' + U.escapeHtml(a.id) + '" title="Ver galería de fotos">' +
            (a.foto_perfil_id
              ? '<img data-drive-img="' + U.escapeHtml(a.foto_perfil_id) + '" alt="' + U.escapeHtml(a.nombre) + '" style="display:none" /><span class="img-placeholder">' + icon + '</span>'
              : '<span>' + icon + '</span>') +
            '<span class="badge badge-pending activo-cover-badge">📷 ' + fotos.length + '</span>' +
          '</div>' +
          '<div class="activo-body">' +
            '<div class="card-header" style="margin-bottom:0.35rem">' +
              '<div><div style="font-weight:800;font-size:1.08rem">' + U.escapeHtml(a.nombre) + '</div>' +
              '<div class="text-muted">' + [a.marca_modelo, a.anio, a.patente_serie].filter(Boolean).map(U.escapeHtml).join(' · ') + '</div></div>' +
              '<span class="badge badge-teal">' + U.escapeHtml(a.tipo || 'Vehículo') + '</span>' +
            '</div>' +
            '<div style="font-size:0.85rem;margin-bottom:0.7rem">' +
              (a.km_actual !== '' ? '<div><strong>Kilometraje:</strong> ' + Number(a.km_actual).toLocaleString('es-AR') + ' km</div>' : '') +
              (a.seguro_vence ? '<div><strong>Seguro:</strong> ' + U.formatDateEs(a.seguro_vence) + (segSt.text ? ' <span class="' + (segSt.level === 'danger' ? 'status-dot-danger' : 'status-dot-warn') + '">(' + segSt.text + ')</span>' : '') + '</div>' : '') +
              (a.vtv_vence ? '<div><strong>VTV:</strong> ' + U.formatDateEs(a.vtv_vence) + (vtvSt.text ? ' <span class="' + (vtvSt.level === 'danger' ? 'status-dot-danger' : 'status-dot-warn') + '">(' + vtvSt.text + ')</span>' : '') + '</div>' : '') +
            '</div>' +
            '<div class="flex-wrap-gap">' +
              '<button type="button" class="btn btn-sm btn-primary" data-manto-action="add-manto" data-id="' + U.escapeHtml(a.id) + '">+ Service</button>' +
              '<button type="button" class="btn btn-sm btn-teal" data-manto-action="open-gallery" data-id="' + U.escapeHtml(a.id) + '">📷 Fotos</button>' +
              '<button type="button" class="btn btn-sm btn-outline" data-manto-action="edit-activo" data-id="' + U.escapeHtml(a.id) + '">Editar</button>' +
              '<button type="button" class="btn btn-sm btn-danger-soft" data-manto-action="delete-activo" data-id="' + U.escapeHtml(a.id) + '">Eliminar</button>' +
            '</div>' +
            (mantosHtml || '<div class="text-muted mt-1" style="font-size:0.8rem">Sin registros de mantenimiento todavía.</div>') +
          '</div>' +
        '</div>'
      );
    }).join('');

    hydrateLazyImages();
  }

  function openActivoModal(id) {
    pendingActivoPerfilFile = null;
    U.byId('activoForm').reset();
    U.byId('actFotoHint').textContent = 'Opcional: sube una foto para mostrar en la tarjeta del vehículo.';

    if (id) {
      var a = getMantoData().activos.find(function (x) { return x.id === id; });
      if (!a) return;
      U.byId('activoModalTitle').textContent = 'Editar Vehículo / Equipo';
      U.byId('actId').value = a.id;
      U.byId('actTipo').value = a.tipo || 'Vehículo';
      U.byId('actNombre').value = a.nombre;
      U.byId('actMarca').value = a.marca_modelo || '';
      U.byId('actAnio').value = a.anio || '';
      U.byId('actPatente').value = a.patente_serie || '';
      U.byId('actKm').value = a.km_actual !== '' ? a.km_actual : '';
      U.byId('actSeguro').value = a.seguro_vence || '';
      U.byId('actVtv').value = a.vtv_vence || '';
      U.byId('actNotas').value = a.notas || '';
      U.byId('actFotoPerfilId').value = a.foto_perfil_id || '';
      U.byId('actFotosJson').value = a.fotos_json || '[]';
    } else {
      U.byId('activoModalTitle').textContent = 'Nuevo Vehículo / Equipo';
      U.byId('actId').value = '';
      U.byId('actFotoPerfilId').value = '';
      U.byId('actFotosJson').value = '[]';
    }
    UI.openModal('activoModal');
  }

  function renderGallery() {
    var a = getMantoData().activos.find(function (x) { return x.id === galleryActivoId; });
    if (!a) return;
    U.byId('galleryModalTitle').textContent = 'Fotos · ' + a.nombre;
    var fotos = U.parseJsonSafe(a.fotos_json, []);
    var box = U.byId('galleryGrid');
    if (!fotos.length) {
      box.innerHTML = '<div class="empty-state" style="grid-column:1/-1">Aún no hay fotos cargadas para este vehículo/equipo.</div>';
      return;
    }

    box.innerHTML = fotos.map(function (f) {
      var isProf = a.foto_perfil_id === f.fileId;
      return (
        '<div class="gallery-tile ' + (isProf ? 'is-profile' : '') + '">' +
          '<div class="gallery-thumb" data-manto-action="view-file" data-file-id="' + U.escapeHtml(f.fileId) + '" data-file-name="' + U.escapeHtml(f.descripcion || f.fileName || a.nombre) + '">' +
            '<img data-drive-img="' + U.escapeHtml(f.fileId) + '" alt="Foto" style="display:none" /><span class="img-placeholder">📷</span>' +
          '</div>' +
          '<div class="gallery-meta">' +
            '<div style="font-weight:700">' + U.escapeHtml(f.descripcion || 'Foto') + '</div>' +
            '<div class="text-muted" style="font-size:0.72rem">' + U.formatDateEs(f.fecha) + '</div>' +
            '<div class="flex-wrap-gap" style="margin-top:0.35rem">' +
              (isProf
                ? '<span class="badge badge-teal">Perfil</span>'
                : '<button type="button" class="btn btn-sm btn-outline" style="min-height:30px;padding:0.2rem 0.5rem;font-size:0.72rem" data-manto-action="set-perfil-foto" data-file-id="' + U.escapeHtml(f.fileId) + '">Usar de perfil</button>') +
              '<button type="button" class="btn btn-sm btn-danger-soft" style="min-height:30px;padding:0.2rem 0.5rem;font-size:0.72rem" data-manto-action="delete-foto" data-file-id="' + U.escapeHtml(f.fileId) + '">&times;</button>' +
            '</div>' +
          '</div>' +
        '</div>'
      );
    }).join('');
    hydrateLazyImages();
  }

  function openGalleryModal(activoId) {
    galleryActivoId = activoId;
    pendingGalleryFile = null;
    U.byId('galleryUploadForm').reset();
    U.byId('galFecha').value = U.getTodayISO();
    U.byId('galFileHint').textContent = 'Saca una foto o elige de tu galería.';
    renderGallery();
    UI.openModal('galleryModal');
  }

  function openMantoModal(activoId) {
    pendingMantoFile = null;
    U.byId('mantoForm').reset();
    U.byId('mntActivoId').value = activoId;
    U.byId('mntFecha').value = U.getTodayISO();
    U.byId('mntFileHint').textContent = 'Opcional: comprobante / factura (foto o PDF).';
    UI.openModal('mantoModal');
  }

  function bindEvents() {
    U.byId('btnMantoAddActivo').addEventListener('click', function () { openActivoModal(); });

    U.byId('actFotoInput').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) { pendingActivoPerfilFile = null; return; }
      U.prepareFileForUpload(f, 1280, 0.78).then(function (p) {
        pendingActivoPerfilFile = p;
        U.byId('actFotoHint').textContent = 'Lista: ' + p.name + ' (' + Math.round(p.size / 1024) + ' KB)';
      }).catch(function (err) { UI.showToast(err.message); });
    });

    U.byId('activoForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = U.byId('btnSaveActivo');
      var idVal = U.byId('actId').value;
      var isNew = !idVal;
      var hasFile = Boolean(pendingActivoPerfilFile);
      var payload = {
        id: isNew ? U.uid('act') : idVal,
        _isNew: isNew,
        tipo: U.byId('actTipo').value,
        nombre: U.byId('actNombre').value.trim(),
        marca_modelo: U.byId('actMarca').value.trim(),
        anio: U.byId('actAnio').value.trim(),
        patente_serie: U.byId('actPatente').value.trim(),
        km_actual: U.byId('actKm').value,
        seguro_vence: U.byId('actSeguro').value,
        vtv_vence: U.byId('actVtv').value,
        notas: U.byId('actNotas').value.trim(),
        foto_perfil_id: U.byId('actFotoPerfilId').value,
        fotos_json: U.byId('actFotosJson').value,
        foto_perfil: pendingActivoPerfilFile || null
      };
      if (hasFile) {
        btn.disabled = true;
        SYNC.mutate('manto_saveActivo', payload, { immediate: true }).then(function () {
          pendingActivoPerfilFile = null;
          UI.closeModal('activoModal');
          UI.showToast(isNew ? 'Vehículo / equipo guardado' : 'Actualizado');
        }).catch(function (err) { UI.showToast(err.message); })
          .finally(function () { btn.disabled = false; });
      } else {
        UI.closeModal('activoModal');
        SYNC.mutate('manto_saveActivo', payload);
        UI.showToast(isNew ? 'Vehículo / equipo guardado' : 'Actualizado');
      }
    });

    U.byId('galFileInput').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) { pendingGalleryFile = null; return; }
      U.prepareFileForUpload(f, 1400, 0.78).then(function (p) {
        pendingGalleryFile = p;
        U.byId('galFileHint').textContent = 'Lista: ' + p.name + ' (' + Math.round(p.size / 1024) + ' KB)';
      }).catch(function (err) { UI.showToast(err.message); });
    });

    U.byId('galleryUploadForm').addEventListener('submit', function (e) {
      e.preventDefault();
      if (!pendingGalleryFile) { UI.showToast('Selecciona una foto primero.'); return; }
      var btn = U.byId('btnUploadGalFoto');
      btn.disabled = true; btn.textContent = 'Subiendo...';
      SYNC.mutate('manto_addActivoFoto', {
        activo_id: galleryActivoId,
        fecha: U.byId('galFecha').value || U.getTodayISO(),
        descripcion: U.byId('galDesc').value.trim(),
        como_perfil: U.byId('galComoPerfil').checked,
        archivo: pendingGalleryFile
      }, { immediate: true, skipLocal: true }).then(function () {
        pendingGalleryFile = null;
        U.byId('galleryUploadForm').reset();
        U.byId('galFecha').value = U.getTodayISO();
        U.byId('galFileHint').textContent = 'Foto subida a Drive.';
        UI.showToast('Foto agregada al registro');
        renderGallery();
      }).catch(function (err) { UI.showToast(err.message); })
        .finally(function () { btn.disabled = false; btn.textContent = 'Subir foto'; });
    });

    U.byId('mntFileInput').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) { pendingMantoFile = null; return; }
      U.prepareFileForUpload(f, 1600, 0.8).then(function (p) {
        pendingMantoFile = p;
        U.byId('mntFileHint').textContent = 'Listo: ' + p.name;
      }).catch(function (err) { UI.showToast(err.message); });
    });

    U.byId('mantoForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var hasFile = Boolean(pendingMantoFile);
      var payload = {
        id: U.uid('mnt'),
        _isNew: true,
        activo_id: U.byId('mntActivoId').value,
        titulo: U.byId('mntTitulo').value.trim(),
        fecha: U.byId('mntFecha').value,
        km_realizado: U.byId('mntKm').value,
        prox_fecha: U.byId('mntProxFecha').value,
        prox_km: U.byId('mntProxKm').value,
        costo: U.byId('mntCosto').value,
        taller_proveedor: U.byId('mntTaller').value.trim(),
        notas: U.byId('mntNotas').value.trim(),
        archivo: pendingMantoFile || null
      };
      if (hasFile) {
        SYNC.mutate('manto_saveMantenimiento', payload, { immediate: true }).then(function () {
          pendingMantoFile = null;
          UI.closeModal('mantoModal');
          UI.showToast('Mantenimiento registrado');
        }).catch(function (err) { UI.showToast(err.message); });
      } else {
        UI.closeModal('mantoModal');
        SYNC.mutate('manto_saveMantenimiento', payload);
        UI.showToast('Mantenimiento registrado');
      }
    });

    document.body.addEventListener('click', function (e) {
      var target = e.target.closest('[data-manto-action]');
      if (!target) return;
      var act = target.dataset.mantoAction;
      var id = target.dataset.id;

      if (act === 'edit-activo') openActivoModal(id);
      else if (act === 'open-gallery') openGalleryModal(id);
      else if (act === 'add-manto') openMantoModal(id);
      else if (act === 'view-file') UI.openFilePreviewModal(target.dataset.fileId, target.dataset.fileName);
      else if (act === 'set-perfil-foto') {
        SYNC.mutate('manto_setActivoFotoPerfil', { activo_id: galleryActivoId, file_id: target.dataset.fileId });
        renderGallery();
        UI.showToast('Foto de perfil actualizada');
      } else if (act === 'delete-foto') {
        UI.openConfirm('Eliminar foto', '<p>¿Eliminar esta foto del registro y de Drive?</p>', 'Eliminar', function () {
          SYNC.mutate('manto_deleteActivoFoto', { activo_id: galleryActivoId, file_id: target.dataset.fileId }, { immediate: true, skipLocal: true }).then(function () {
            UI.showToast('Foto eliminada');
            renderGallery();
          }).catch(function (err) { UI.showToast(err.message); });
        });
      } else if (act === 'delete-activo') {
        UI.openConfirm('Eliminar vehículo / equipo', '<p>¿Eliminar este registro junto con su galería y servicios?</p>', 'Eliminar', function () {
          SYNC.mutate('manto_deleteActivo', { id: id });
          UI.showToast('Eliminado');
        });
      } else if (act === 'delete-manto') {
        UI.openConfirm('Quitar mantenimiento', '<p>¿Eliminar este registro de mantenimiento?</p>', 'Eliminar', function () {
          SYNC.mutate('manto_deleteMantenimiento', { id: id });
          UI.showToast('Registro eliminado');
        });
      }
    });
  }

  function init(opts) {
    getState = opts.getState;
    onDataChanged = opts.onDataChanged;
    bindEvents();
  }

  window.MantenimientoModule = {
    init: init,
    render: render,
    getUpcomingAlerts: getUpcomingAlerts
  };
})();
