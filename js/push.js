/**
 * HOGAR — Cliente Firebase Cloud Messaging (FCM) Web Push (js/push.js)
 * Registra el dispositivo usando el Service Worker existente (./sw.js) para recibir
 * notificaciones push instantáneas incluso con la app completamente cerrada.
 */
(function () {
  'use strict';

  var U = window.HogarUtils;
  var API = window.HogarAPI;

  var FCM_TOKEN_KEY = 'hogar_fcm_token_v1';
  var FB_SDK_BASE = 'https://www.gstatic.com/firebasejs/10.14.1/';

  var sdkLoadPromise = null;
  var foregroundBound = false;
  var isRegistering = false;
  var onForegroundMessage = null;
  var onStatusChange = null;

  function getFirebaseCfg() {
    var cfg = U.getRuntimeConfig();
    return {
      fb: cfg.FIREBASE_CONFIG || null,
      vapidKey: String(cfg.VAPID_KEY || '').trim()
    };
  }

  function isClientConfigured() {
    var c = getFirebaseCfg();
    var fb = c.fb;
    return Boolean(
      fb &&
      fb.apiKey &&
      fb.projectId &&
      fb.messagingSenderId &&
      fb.appId &&
      c.vapidKey
    );
  }

  function isRegistered() {
    return Boolean(U.safeGet(FCM_TOKEN_KEY));
  }

  function detectPlatform() {
    var ua = (navigator.userAgent || '').toLowerCase();
    var standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true;
    var isIos = /iphone|ipad|ipod/.test(ua);
    var isAndroid = /android/.test(ua);
    if (isAndroid) return standalone ? 'android-pwa' : 'android-web';
    if (isIos) return standalone ? 'ios-pwa' : 'ios-web';
    return standalone ? 'desktop-pwa' : 'desktop-web';
  }

  function loadScriptOnce(src) {
    return new Promise(function (resolve, reject) {
      var existing = document.querySelector('script[src="' + src + '"]');
      if (existing) {
        if (existing.dataset.loaded === '1') resolve();
        else {
          existing.addEventListener('load', resolve);
          existing.addEventListener('error', function () { reject(new Error('No se pudo cargar ' + src)); });
        }
        return;
      }
      var s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = function () { s.dataset.loaded = '1'; resolve(); };
      s.onerror = function () { reject(new Error('No se pudo cargar Firebase SDK')); };
      document.head.appendChild(s);
    });
  }

  function ensureFirebaseLoaded() {
    if (window.firebase && window.firebase.messaging) return Promise.resolve();
    if (!sdkLoadPromise) {
      sdkLoadPromise = loadScriptOnce(FB_SDK_BASE + 'firebase-app-compat.js')
        .then(function () { return loadScriptOnce(FB_SDK_BASE + 'firebase-messaging-compat.js'); });
    }
    return sdkLoadPromise;
  }

  function registerTokenInternal() {
    if (!isClientConfigured()) {
      return Promise.reject(new Error('Firebase aún no está configurado en config.js.'));
    }
    if (!('Notification' in window) || !('serviceWorker' in navigator)) {
      return Promise.reject(new Error('Este navegador no admite notificaciones push.'));
    }
    if (Notification.permission !== 'granted') {
      return Promise.reject(new Error('Falta otorgar permiso de notificaciones.'));
    }
    if (isRegistering) {
      return Promise.resolve({ ok: true, pending: true });
    }
    isRegistering = true;

    var c = getFirebaseCfg();
    return ensureFirebaseLoaded()
      .then(function () {
        if (!window.firebase.apps || !window.firebase.apps.length) {
          window.firebase.initializeApp(c.fb);
        }
        return navigator.serviceWorker.register('./sw.js').then(function () {
          return navigator.serviceWorker.ready;
        });
      })
      .then(function (swReg) {
        var messaging = window.firebase.messaging();
        if (!foregroundBound) {
          foregroundBound = true;
          messaging.onMessage(function (payload) {
            if (typeof onForegroundMessage === 'function') onForegroundMessage(payload);
          });
        }
        return messaging.getToken({
          vapidKey: c.vapidKey,
          serviceWorkerRegistration: swReg
        });
      })
      .then(function (token) {
        if (!token) throw new Error('Firebase no devolvió un token push válido.');
        return API.apiCall('push_register', {
          token: token,
          plataforma: detectPlatform()
        }).then(function () {
          U.safeSet(FCM_TOKEN_KEY, token);
          if (typeof onStatusChange === 'function') onStatusChange();
          return { ok: true, token: token };
        });
      })
      .finally(function () {
        isRegistering = false;
      });
  }

  function enableAndRegister() {
    if (!('Notification' in window) || !('serviceWorker' in navigator)) {
      return Promise.reject(new Error('Este navegador no admite notificaciones push.'));
    }
    return Notification.requestPermission().then(function (perm) {
      if (perm !== 'granted') {
        var err = new Error(perm === 'denied' ? 'Permiso bloqueado en los ajustes del navegador.' : 'Permiso de notificaciones cancelado.');
        err.code = perm;
        throw err;
      }
      if (!isClientConfigured()) {
        if (typeof onStatusChange === 'function') onStatusChange();
        return { ok: true, localOnly: true };
      }
      return registerTokenInternal();
    });
  }

  function init(opts) {
    opts = opts || {};
    onForegroundMessage = opts.onForegroundMessage || null;
    onStatusChange = opts.onStatusChange || null;
    if (isClientConfigured() && 'Notification' in window && Notification.permission === 'granted') {
      registerTokenInternal().catch(function () {});
    }
  }

  window.HogarPush = {
    init: init,
    isClientConfigured: isClientConfigured,
    isRegistered: isRegistered,
    enableAndRegister: enableAndRegister,
    registerToken: registerTokenInternal
  };
})();
