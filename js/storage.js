/**
 * HOGAR — Utilidades, fechas, caché local y compresión de imágenes (js/storage.js)
 */
(function () {
  'use strict';

  var memoryStorage = {};
  var CACHE_KEY = 'hogar_cache_v1';
  var DEMO_DB_KEY = 'hogar_demo_db_v1';
  var OVERRIDE_CFG_KEY = 'hogar_override_cfg_v1';
  var SESSION_KEY = 'hogar_session_v1';
  var THEME_KEY = 'hogar_theme_v1';

  function byId(id) {
    return document.getElementById(id);
  }

  function safeGet(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (e) {
      return Object.prototype.hasOwnProperty.call(memoryStorage, key) ? memoryStorage[key] : null;
    }
  }

  function safeSet(key, value) {
    memoryStorage[key] = value;
    try {
      window.localStorage.setItem(key, value);
    } catch (e) {
      // Fallback en memoria
    }
  }

  function safeRemove(key) {
    delete memoryStorage[key];
    try {
      window.localStorage.removeItem(key);
    } catch (e) {
      // Ignorar
    }
  }

  function uid(prefix) {
    return (prefix ? prefix + '_' : 'id_') + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
  }

  function toISO(dateObj) {
    var y = dateObj.getFullYear();
    var m = String(dateObj.getMonth() + 1).padStart(2, '0');
    var d = String(dateObj.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + d;
  }

  function fromISO(iso) {
    var parts = String(iso || '').split('-').map(Number);
    if (parts.length !== 3 || !parts[0]) return new Date();
    return new Date(parts[0], parts[1] - 1, parts[2]);
  }

  function getTodayISO() {
    return toISO(new Date());
  }

  function getNowHHMM() {
    var now = new Date();
    return String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
  }

  function formatDateEs(iso) {
    if (!iso) return '';
    var clean = String(iso).slice(0, 10);
    var parts = clean.split('-');
    if (parts.length !== 3) return iso;
    return parts[2] + '/' + parts[1] + '/' + parts[0];
  }

  function formatDateLongEs(iso) {
    try {
      return fromISO(iso).toLocaleDateString('es-AR', {
        weekday: 'long', day: '2-digit', month: 'long', year: 'numeric'
      });
    } catch (e) {
      return formatDateEs(iso);
    }
  }

  function formatDateTimeShort(isoStr) {
    if (!isoStr) return '';
    try {
      var d = new Date(isoStr);
      if (isNaN(d.getTime())) return String(isoStr).slice(0, 16);
      return d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' }) + ' ' +
        String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    } catch (e) {
      return String(isoStr).slice(0, 16);
    }
  }

  function getStartOfWeek(dateObj) {
    var d = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate());
    var day = d.getDay();
    var diff = day === 0 ? -6 : 1 - day;
    d.setDate(d.getDate() + diff);
    return d;
  }

  function getEndOfWeek(dateObj) {
    var s = getStartOfWeek(dateObj);
    s.setDate(s.getDate() + 6);
    return s;
  }

  function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toBool(v, def) {
    if (v === true || v === false) return v;
    if (v === '' || v === null || v === undefined) return Boolean(def);
    var s = String(v).trim().toLowerCase();
    if (s === 'true' || s === '1' || s === 'si' || s === 'sí' || s === 'yes') return true;
    if (s === 'false' || s === '0' || s === 'no') return false;
    return Boolean(def);
  }

  function triggerDownload(filename, content, mimeType) {
    var blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1200);
  }

  function getRuntimeConfig() {
    var base = window.HOGAR_CONFIG || {};
    var override = {};
    try {
      var raw = safeGet(OVERRIDE_CFG_KEY);
      if (raw) override = JSON.parse(raw) || {};
    } catch (e) {}
    return {
      APPS_SCRIPT_URL: (override.APPS_SCRIPT_URL || base.APPS_SCRIPT_URL || '').trim(),
      GOOGLE_CLIENT_ID: (override.GOOGLE_CLIENT_ID || base.GOOGLE_CLIENT_ID || '').trim(),
      FIREBASE_CONFIG: base.FIREBASE_CONFIG || null,
      VAPID_KEY: base.VAPID_KEY || ''
    };
  }

  function saveRuntimeConfigOverride(url, clientId) {
    safeSet(OVERRIDE_CFG_KEY, JSON.stringify({
      APPS_SCRIPT_URL: String(url || '').trim(),
      GOOGLE_CLIENT_ID: String(clientId || '').trim()
    }));
  }

  function clearRuntimeConfigOverride() {
    safeRemove(OVERRIDE_CFG_KEY);
  }

  /**
   * Comprime imágenes (JPEG/PNG/WEBP) usando Canvas a máx 1600px y calidad 0.8.
   * Si es PDF, devuelve su base64 directo validando <= 6 MB.
   */
  function prepareFileForUpload(file, maxDim, quality) {
    maxDim = maxDim || 1600;
    quality = quality || 0.8;

    return new Promise(function (resolve, reject) {
      if (!file) {
        reject(new Error('No se seleccionó ningún archivo.'));
        return;
      }

      var type = (file.type || '').toLowerCase();
      var isPdf = type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
      var isImage = type.indexOf('image/') === 0;

      if (!isPdf && !isImage) {
        reject(new Error('Solo se admiten fotos (JPG, PNG, WEBP) o archivos PDF.'));
        return;
      }

      if (isPdf) {
        if (file.size > 6 * 1024 * 1024) {
          reject(new Error('El PDF supera el tamaño máximo permitido (6 MB).'));
          return;
        }
        var pdfReader = new FileReader();
        pdfReader.onload = function (ev) {
          var dataUrl = String(ev.target.result || '');
          var base64 = dataUrl.indexOf(',') !== -1 ? dataUrl.split(',')[1] : dataUrl;
          resolve({
            name: file.name || 'documento.pdf',
            mimeType: 'application/pdf',
            base64: base64,
            dataUrl: dataUrl,
            size: file.size
          });
        };
        pdfReader.onerror = function () { reject(new Error('No se pudo leer el PDF.')); };
        pdfReader.readAsDataURL(file);
        return;
      }

      // Compresión de imagen
      var imgReader = new FileReader();
      imgReader.onload = function (ev) {
        var img = new Image();
        img.onload = function () {
          var w = img.width;
          var h = img.height;
          if (w > maxDim || h > maxDim) {
            if (w >= h) {
              h = Math.round((h * maxDim) / w);
              w = maxDim;
            } else {
              w = Math.round((w * maxDim) / h);
              h = maxDim;
            }
          }
          var canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          var ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);

          var outMime = 'image/jpeg';
          var dataUrl = canvas.toDataURL(outMime, quality);
          var base64 = dataUrl.split(',')[1] || '';
          var safeName = (file.name || 'foto.jpg').replace(/\.[^.]+$/, '') + '.jpg';

          resolve({
            name: safeName,
            mimeType: outMime,
            base64: base64,
            dataUrl: dataUrl,
            size: Math.round((base64.length * 3) / 4)
          });
        };
        img.onerror = function () { reject(new Error('No se pudo procesar la imagen seleccionada.')); };
        img.src = ev.target.result;
      };
      imgReader.onerror = function () { reject(new Error('No se pudo leer la imagen.')); };
      imgReader.readAsDataURL(file);
    });
  }

  function base64ToBlob(base64, mimeType) {
    var clean = String(base64 || '');
    var idx = clean.indexOf(',');
    if (clean.indexOf('data:') === 0 && idx !== -1) clean = clean.slice(idx + 1);
    var byteChars = atob(clean);
    var byteNumbers = new Array(byteChars.length);
    for (var i = 0; i < byteChars.length; i++) {
      byteNumbers[i] = byteChars.charCodeAt(i);
    }
    return new Blob([new Uint8Array(byteNumbers)], { type: mimeType || 'application/octet-stream' });
  }

  function parseJsonSafe(str, fallback) {
    try {
      var parsed = JSON.parse(String(str || ''));
      return parsed !== null && parsed !== undefined ? parsed : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function formatCurrency(amount, currency) {
    var num = Number(amount) || 0;
    var cur = String(currency || 'ARS').toUpperCase();
    if (cur === 'UVA') {
      return num.toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 2 }) + ' UVA';
    }
    try {
      return new Intl.NumberFormat('es-AR', {
        style: 'currency',
        currency: cur === 'USD' ? 'USD' : 'ARS',
        maximumFractionDigits: cur === 'USD' ? 2 : 0
      }).format(num);
    } catch (e) {
      return cur + ' ' + num.toLocaleString('es-AR');
    }
  }

  function getMondayISO(dateObj) {
    var s = getStartOfWeek(dateObj || new Date());
    return toISO(s);
  }

  /**
   * Calcula la edad legible a partir de YYYY-MM-DD.
   * Si contiene texto libre previo (ej: "42 años"), lo devuelve tal cual.
   */
  function calculateAgeLabel(fechaNac) {
    var raw = String(fechaNac || '').trim();
    if (!raw) return '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
    var dob = fromISO(raw);
    var now = new Date();
    var years = now.getFullYear() - dob.getFullYear();
    var mDiff = now.getMonth() - dob.getMonth();
    if (mDiff < 0 || (mDiff === 0 && now.getDate() < dob.getDate())) {
      years--;
    }
    if (years < 0) return '';
    if (years === 0) {
      var months = (now.getFullYear() - dob.getFullYear()) * 12 + (now.getMonth() - dob.getMonth());
      if (now.getDate() < dob.getDate()) months--;
      months = Math.max(0, months);
      return months === 1 ? '1 mes' : months + ' meses';
    }
    return years === 1 ? '1 año' : years + ' años';
  }

  function daysUntil(isoDate) {
    if (!isoDate || !/^\d{4}-\d{2}-\d{2}/.test(String(isoDate))) return null;
    var target = fromISO(String(isoDate).slice(0, 10));
    var today = fromISO(getTodayISO());
    return Math.round((target.getTime() - today.getTime()) / (24 * 3600 * 1000));
  }

  window.HogarUtils = {
    CACHE_KEY: CACHE_KEY,
    DEMO_DB_KEY: DEMO_DB_KEY,
    SESSION_KEY: SESSION_KEY,
    THEME_KEY: THEME_KEY,
    byId: byId,
    safeGet: safeGet,
    safeSet: safeSet,
    safeRemove: safeRemove,
    uid: uid,
    toISO: toISO,
    fromISO: fromISO,
    getTodayISO: getTodayISO,
    getNowHHMM: getNowHHMM,
    formatDateEs: formatDateEs,
    formatDateLongEs: formatDateLongEs,
    formatDateTimeShort: formatDateTimeShort,
    getStartOfWeek: getStartOfWeek,
    getEndOfWeek: getEndOfWeek,
    getMondayISO: getMondayISO,
    calculateAgeLabel: calculateAgeLabel,
    daysUntil: daysUntil,
    formatCurrency: formatCurrency,
    parseJsonSafe: parseJsonSafe,
    escapeHtml: escapeHtml,
    toBool: toBool,
    triggerDownload: triggerDownload,
    getRuntimeConfig: getRuntimeConfig,
    saveRuntimeConfigOverride: saveRuntimeConfigOverride,
    clearRuntimeConfigOverride: clearRuntimeConfigOverride,
    prepareFileForUpload: prepareFileForUpload,
    base64ToBlob: base64ToBlob
  };
})();
