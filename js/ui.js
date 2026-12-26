/**
 * HOGAR — Componentes UI compartidos: modales, toasts, alarmas, visor de archivos y novedades (js/ui.js)
 */
(function () {
  'use strict';

  var U = window.HogarUtils;
  var pendingConfirmCallback = null;
  var activePreviewBlobUrl = null;

  function showToast(msg, ms) {
    var container = U.byId('toastContainer');
    if (!container) return;
    var el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(function () {
      if (el.parentNode) el.parentNode.removeChild(el);
    }, ms || 2700);
  }

  function openModal(id) {
    var el = U.byId(id);
    if (el) el.classList.add('open');
  }

  function closeModal(id) {
    var el = U.byId(id);
    if (el) el.classList.remove('open');
    if (id === 'filePreviewModal' && activePreviewBlobUrl) {
      URL.revokeObjectURL(activePreviewBlobUrl);
      activePreviewBlobUrl = null;
    }
  }

  function openConfirm(title, htmlMessage, confirmLabel, onConfirm) {
    U.byId('confirmModalTitle').textContent = title || 'Confirmar acción';
    U.byId('confirmModalBody').innerHTML = htmlMessage || '';
    U.byId('btnAcceptConfirm').textContent = confirmLabel || 'Confirmar';
    pendingConfirmCallback = onConfirm;
    openModal('confirmModal');
  }

  function closeConfirm() {
    pendingConfirmCallback = null;
    closeModal('confirmModal');
  }

  function acceptConfirm() {
    var cb = pendingConfirmCallback;
    closeConfirm();
    if (typeof cb === 'function') cb();
  }

  function getTheme() {
    return U.safeGet(U.THEME_KEY) === 'dark' ? 'dark' : 'light';
  }

  function applyTheme(theme) {
    var t = theme === 'dark' ? 'dark' : 'light';
    U.safeSet(U.THEME_KEY, t);
    document.documentElement.setAttribute('data-theme', t);
    var lbl = U.byId('themeToggleLabel');
    if (lbl) lbl.textContent = t === 'dark' ? 'Tema oscuro (cambiar a claro)' : 'Tema claro (cambiar a oscuro)';
    var icon = U.byId('themeIcon');
    if (!icon) return;
    icon.innerHTML = t === 'dark'
      ? '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>'
      : '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
  }

  function toggleTheme() {
    applyTheme(getTheme() === 'dark' ? 'light' : 'dark');
  }

  /* ---------- Alertas sonoras, vibración y notificación PWA ---------- */
  var sharedAudioCtx = null;

  function unlockAudio() {
    try {
      var AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      if (!sharedAudioCtx) sharedAudioCtx = new AudioCtx();
      if (sharedAudioCtx.state === 'suspended' && sharedAudioCtx.resume) {
        sharedAudioCtx.resume().catch(function () {});
      }
      return sharedAudioCtx;
    } catch (e) {
      return null;
    }
  }

  ['pointerdown', 'touchstart', 'keydown'].forEach(function (evtName) {
    document.addEventListener(evtName, function () { unlockAudio(); }, { once: true, passive: true });
  });

  function playGentleBeep() {
    try {
      var ctx = unlockAudio();
      if (!ctx) return;
      var run = function () {
        try {
          [523.25, 659.25, 783.99].forEach(function (f, i) {
            var osc = ctx.createOscillator();
            var gain = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.value = f;
            var t = ctx.currentTime + i * 0.18;
            gain.gain.setValueAtTime(0.001, t);
            gain.gain.exponentialRampToValueAtTime(0.16, t + 0.04);
            gain.gain.exponentialRampToValueAtTime(0.001, t + 0.34);
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.start(t);
            osc.stop(t + 0.38);
          });
        } catch (e2) {}
      };
      if (ctx.state === 'suspended' && ctx.resume) {
        ctx.resume().then(run).catch(run);
      } else {
        run();
      }
    } catch (e) {}
  }

  function vibrateDevice() {
    try {
      if (navigator.vibrate) navigator.vibrate([220, 120, 220]);
    } catch (e) {}
  }

  function showLocalNotification(title, body, modulo, tag) {
    try {
      if (!('Notification' in window) || Notification.permission !== 'granted') {
        return Promise.resolve(false);
      }
      var finalTag = tag || ('hogar-' + Date.now());
      var opts = {
        body: body || '',
        icon: './icons/icon-192.png',
        badge: './icons/icon-192.png',
        tag: finalTag,
        renotify: true,
        data: { modulo: modulo || 'hoy' },
        vibrate: [220, 100, 220]
      };
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) {
        return navigator.serviceWorker.getRegistration().then(function (reg) {
          if (reg && reg.showNotification) {
            return reg.showNotification(title, opts).then(function () { return true; });
          }
          try {
            new Notification(title, { body: body || '', icon: './icons/icon-192.png', tag: finalTag });
            return true;
          } catch (eFallback) {
            return false;
          }
        }).catch(function () {
          try {
            new Notification(title, { body: body || '', icon: './icons/icon-192.png', tag: finalTag });
            return true;
          } catch (e2) {
            return false;
          }
        });
      }
      new Notification(title, { body: body || '', icon: './icons/icon-192.png', tag: finalTag });
      return Promise.resolve(true);
    } catch (e) {
      return Promise.resolve(false);
    }
  }

  /* ---------- Visor seguro de archivos (Drive) ---------- */
  function openFilePreviewModal(fileId, fileName) {
    U.byId('filePreviewTitle').textContent = fileName || 'Archivo adjunto';
    var box = U.byId('filePreviewBody');
    box.innerHTML = '<div class="empty-state">Cargando archivo desde Drive...</div>';
    openModal('filePreviewModal');

    window.HogarAPI.getFileCached(fileId).then(function (fileData) {
      var mime = String(fileData.mimeType || 'application/octet-stream').toLowerCase();
      var blob = U.base64ToBlob(fileData.base64, mime);
      if (activePreviewBlobUrl) URL.revokeObjectURL(activePreviewBlobUrl);
      activePreviewBlobUrl = URL.createObjectURL(blob);

      var dlBtn = '<a class="btn btn-primary btn-block" href="' + activePreviewBlobUrl + '" download="' + U.escapeHtml(fileName || fileData.fileName || 'archivo') + '">Descargar archivo</a>';

      if (mime.indexOf('image/') === 0) {
        box.innerHTML = '<img src="' + activePreviewBlobUrl + '" alt="Adjunto" />' + dlBtn;
      } else if (mime === 'application/pdf') {
        box.innerHTML = '<iframe src="' + activePreviewBlobUrl + '" title="Vista PDF"></iframe>' +
          '<div class="text-muted" style="text-align:center">Si no ves el PDF en tu celular, pulsa Descargar.</div>' + dlBtn;
      } else {
        box.innerHTML = '<div class="empty-state">Archivo listo para descargar.</div>' + dlBtn;
      }
    }).catch(function (err) {
      box.innerHTML = '<div class="confirm-warning">' + U.escapeHtml(err.message || 'No se pudo cargar el archivo.') + '</div>';
    });
  }

  /* ---------- Centro de novedades / notificaciones ---------- */
  function updateNotifBadge(notifs) {
    var badge = U.byId('notifBadge');
    if (!badge) return;
    var unread = (notifs || []).filter(function (n) { return !n.leida; }).length;
    if (unread > 0) {
      badge.textContent = unread > 9 ? '9+' : String(unread);
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }
  }

  function renderNotificationsList(notifs) {
    var container = U.byId('notifListBody');
    if (!container) return;
    if (!notifs || !notifs.length) {
      container.innerHTML = '<div class="empty-state">No hay novedades recientes.</div>';
      return;
    }
    container.innerHTML = notifs.map(function (n) {
      return (
        '<div class="notif-item clickable ' + (n.leida ? '' : 'unread') + '" data-notif-modulo="' + U.escapeHtml(n.modulo || 'hoy') + '">' +
          '<div class="notif-item-head">' +
            '<span>' + U.escapeHtml(n.titulo || 'Novedad') + '</span>' +
            '<span class="text-muted" style="font-size:0.72rem">' + U.escapeHtml(U.formatDateTimeShort(n.fecha)) + '</span>' +
          '</div>' +
          '<div style="font-size:0.86rem;margin-top:0.2rem">' + U.escapeHtml(n.cuerpo || '') + '</div>' +
        '</div>'
      );
    }).join('');
  }

  window.HogarUI = {
    showToast: showToast,
    openModal: openModal,
    closeModal: closeModal,
    openConfirm: openConfirm,
    closeConfirm: closeConfirm,
    acceptConfirm: acceptConfirm,
    getTheme: getTheme,
    applyTheme: applyTheme,
    toggleTheme: toggleTheme,
    playGentleBeep: playGentleBeep,
    unlockAudio: unlockAudio,
    vibrateDevice: vibrateDevice,
    showLocalNotification: showLocalNotification,
    openFilePreviewModal: openFilePreviewModal,
    updateNotifBadge: updateNotifBadge,
    renderNotificationsList: renderNotificationsList
  };
})();
