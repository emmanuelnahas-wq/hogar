/**
 * HOGAR — Cliente API, Sesión Google y Modo Demo local (js/api.js v2.0)
 * Usa Content-Type: text/plain;charset=utf-8 para evitar preflight CORS con Apps Script.
 */
(function () {
  'use strict';

  var U = window.HogarUtils;
  var ALL_MODULES = ['salud', 'agenda', 'listas', 'comidas', 'mantenimiento', 'gastos'];
  var fileCache = {};

  function getSession() {
    try {
      var raw = U.safeGet(U.SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function saveSession(sessionObj) {
    U.safeSet(U.SESSION_KEY, JSON.stringify(sessionObj));
  }

  function clearSession() {
    U.safeRemove(U.SESSION_KEY);
  }

  function isDemoMode() {
    var s = getSession();
    return Boolean(s && s.mode === 'demo');
  }

  function parseJwtExp(token) {
    try {
      var parts = String(token || '').split('.');
      if (parts.length !== 3) return 0;
      var payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
      return payload && payload.exp ? Number(payload.exp) * 1000 : 0;
    } catch (e) {
      return 0;
    }
  }

  function isConfigured() {
    var cfg = U.getRuntimeConfig();
    return Boolean(cfg.APPS_SCRIPT_URL && cfg.GOOGLE_CLIENT_ID);
  }

  /* =========================================
     BASE DE DATOS DEMO LOCAL (V2.0 COMPLETA)
     ========================================= */
  function createDefaultDemoDB() {
    var today = U.getTodayISO();
    var monday = U.getMondayISO(new Date());
    var p1 = U.uid('perf');
    var p2 = U.uid('perf');
    var act1 = U.uid('act');
    var nowIso = new Date().toISOString();

    return {
      usuarios: [
        {
          email: 'demo@hogar.local',
          nombre: 'Usuario Demo',
          apodo: 'Demo',
          rol: 'admin',
          modulos: 'todos',
          color: '#0284c7',
          activo: true,
          notif_email: true,
          notif_push: true
        },
        {
          email: 'familia@hogar.local',
          nombre: 'Familiar Ejemplo',
          apodo: 'Fam',
          rol: 'miembro',
          modulos: 'salud,agenda,listas,comidas',
          color: '#0d9488',
          activo: true,
          notif_email: true,
          notif_push: true
        }
      ],
      salud: {
        perfiles: [
          {
            id: p1, nombre: 'Usuario Demo', fecha_nac: '1988-06-15', dni: '33.123.456',
            grupo_sanguineo: 'O+', obra_social: 'OSDE 210', alergias: 'Penicilina',
            notas: 'Perfil vinculado automáticamente al usuario.', creado_por: 'demo@hogar.local',
            actualizado_en: nowIso, activo: true, usuario_email: 'demo@hogar.local', peso: '74', altura: '176'
          },
          {
            id: p2, nombre: 'Familiar Ejemplo', fecha_nac: '1990-11-22', dni: '35.987.654',
            grupo_sanguineo: 'A+', obra_social: 'OSDE 210', alergias: 'Ninguna',
            notas: '', creado_por: 'demo@hogar.local', actualizado_en: nowIso, activo: true,
            usuario_email: 'familia@hogar.local', peso: '62', altura: '165'
          }
        ],
        antecedentes: [
          {
            id: U.uid('ant'), perfil_id: p1, tipo: 'Vacuna', titulo: 'Antigripal anual',
            fecha: today, profesional: 'Vacunatorio Central', descripcion: 'Aplicada sin reacciones adversas.',
            creado_por: 'demo@hogar.local', actualizado_en: nowIso, activo: true
          }
        ],
        estudios: [
          {
            id: U.uid('est'), perfil_id: p1, fecha: today, tipo: 'Laboratorio',
            titulo: 'Análisis de sangre de rutina', institucion: 'Lab. Central',
            resultado_resumen: 'Valores normales. Colesterol total 182 mg/dL.',
            archivo_id: '', archivo_nombre: '', archivo_mime: '',
            creado_por: 'demo@hogar.local', actualizado_en: nowIso, activo: true
          }
        ],
        medicaciones: [
          {
            id: U.uid('med'), perfil_id: p1, nombre: 'Omeprazol', dosis: '20 mg', via: 'Oral - cápsula',
            frecuencia_horas: 24, fecha_inicio: today, hora_inicio: '07:30', dias: 30,
            es_cronico: true, notas: 'En ayunas', archivado: false,
            creado_por: 'demo@hogar.local', actualizado_en: nowIso, activo: true
          }
        ],
        tomas: []
      },
      agenda: {
        tareas: [
          {
            id: U.uid('tar'), titulo: 'Comprar filtro del purificador', descripcion: 'Modelo estándar',
            asignado_a: 'demo@hogar.local', fecha_limite: today, prioridad: 'media',
            estado: 'pendiente', recurrencia: '', creado_por: 'demo@hogar.local',
            actualizado_en: nowIso, activo: true
          }
        ],
        eventos: [
          {
            id: U.uid('evt'), titulo: 'Reunión escolar', fecha_inicio: today, hora_inicio: '18:30',
            fecha_fin: today, hora_fin: '19:30', participantes: 'Todos', lugar: 'Escuela',
            notas: 'Llevar cuaderno de comunicaciones', calendar_event_id: '',
            creado_por: 'demo@hogar.local', actualizado_en: nowIso, activo: true
          }
        ]
      },
      listas: {
        tipos: [
          { id: 'tipo_super', nombre: 'Supermercado', icono: '🛒', color: '#0284c7', orden: 1, activo: true },
          { id: 'tipo_farmacia', nombre: 'Farmacia', icono: '💊', color: '#0d9488', orden: 2, activo: true },
          { id: 'tipo_ferreteria', nombre: 'Ferretería', icono: '🔧', color: '#d97706', orden: 3, activo: true },
          { id: 'tipo_pendientes', nombre: 'Pendientes', icono: '✅', color: '#059669', orden: 4, activo: true }
        ],
        listas: [
          { id: 'lista_super', tipo_id: 'tipo_super', nombre: 'Compra semanal', icono: '🛒', color: '#0284c7', orden: 1, fecha_limite: today, archivada: false, propietario: '', compartida_con: 'todos', activo: true },
          { id: 'lista_super_may', tipo_id: 'tipo_super', nombre: 'Mayorista', icono: '📦', color: '#0284c7', orden: 2, fecha_limite: '', archivada: false, propietario: '', compartida_con: 'todos', activo: true },
          { id: 'lista_farmacia', tipo_id: 'tipo_farmacia', nombre: 'General', icono: '💊', color: '#0d9488', orden: 1, fecha_limite: '', archivada: false, propietario: '', compartida_con: 'todos', activo: true },
          { id: 'lista_ferreteria', tipo_id: 'tipo_ferreteria', nombre: 'General', icono: '🔧', color: '#d97706', orden: 1, fecha_limite: '', archivada: false, propietario: '', compartida_con: 'todos', activo: true },
          { id: 'lista_pendientes', tipo_id: 'tipo_pendientes', nombre: 'General', icono: '✅', color: '#059669', orden: 1, fecha_limite: '', archivada: false, propietario: '', compartida_con: 'todos', activo: true }
        ],
        items: [
          { id: U.uid('item'), lista_id: 'lista_super', texto: 'Leche', cantidad: '2', categoria: 'Lácteos', completado: false, frecuente: true, creado_por: 'demo@hogar.local', actualizado_en: nowIso, activo: true },
          { id: U.uid('item'), lista_id: 'lista_super', texto: 'Pan integral', cantidad: '1', categoria: 'Panadería', completado: false, frecuente: true, creado_por: 'demo@hogar.local', actualizado_en: nowIso, activo: true },
          { id: U.uid('item'), lista_id: 'lista_super_may', texto: 'Papel higiénico', cantidad: '2 paq', categoria: 'Limpieza', completado: false, frecuente: false, creado_por: 'demo@hogar.local', actualizado_en: nowIso, activo: true }
        ],
        catalogo: [
          { id: 'cat_1', texto: 'Leche', categoria: 'Lácteos', usos: 5, activo: true },
          { id: 'cat_2', texto: 'Pan integral', categoria: 'Panadería', usos: 4, activo: true },
          { id: 'cat_3', texto: 'Papel higiénico', categoria: 'Limpieza', usos: 2, activo: true }
        ]
      },
      comidas: {
        menus: [
          { id: 'menu_1', nombre: 'Milanesas con puré', categoria: 'Carne', momento: 'Almuerzo/Cena', porciones_base: 4, ingredientes: 'Carne para milanesa: 800 g, Pan rallado: 300 g, Huevos: 3 u, Papas: 1 kg, Manteca: 50 g, Leche: 200 ml', notas: '', activo: true },
          { id: 'menu_2', nombre: 'Fideos con tuco', categoria: 'Pastas', momento: 'Almuerzo/Cena', porciones_base: 4, ingredientes: 'Fideos: 500 g, Puré de tomate: 500 g, Carne picada: 400 g, Cebolla: 1 u, Queso rallado: 100 g', notas: '', activo: true },
          { id: 'menu_3', nombre: 'Pollo al horno con papas', categoria: 'Pollo', momento: 'Almuerzo/Cena', porciones_base: 4, ingredientes: 'Pollo: 1.2 kg, Papas: 1 kg, Zanahoria: 300 g, Cebolla: 2 u, Limón: 1 u', notas: '', activo: true },
          { id: 'menu_4', nombre: 'Tarta de verduras', categoria: 'Vegetariano', momento: 'Almuerzo/Cena', porciones_base: 4, ingredientes: 'Tapas de tarta: 2 u, Acelga: 2 atado, Huevos: 4 u, Queso cremoso: 250 g, Cebolla: 1 u', notas: '', activo: true },
          { id: 'menu_5', nombre: 'Guiso de lentejas', categoria: 'Cuchara', momento: 'Almuerzo/Cena', porciones_base: 4, ingredientes: 'Lentejas: 400 g, Papas: 500 g, Zanahoria: 250 g, Cebolla: 1 u, Tomate: 300 g', notas: '', activo: true },
          { id: 'menu_6', nombre: 'Pizza casera', categoria: 'Pastas', momento: 'Cena', porciones_base: 4, ingredientes: 'Harina: 500 g, Levadura: 1 paq, Salsa de tomate: 300 g, Muzzarella: 400 g', notas: '', activo: true }
        ],
        plan: [
          { id: 'cp_' + monday + '_d0_almuerzo', semana_inicio: monday, dia_semana: 0, momento: 'Almuerzo', menu_id: 'menu_1', menu_nombre: 'Milanesas con puré', platos: 4, notas: '' }
        ]
      },
      mantenimiento: {
        activos: [
          {
            id: act1, tipo: 'Vehículo', nombre: 'Auto Familiar', marca_modelo: 'Toyota Corolla',
            anio: '2021', patente_serie: 'AE 123 CD', km_actual: 45200,
            foto_perfil_id: '', fotos_json: '[]', seguro_vence: '', vtv_vence: '',
            notas: 'Ejemplo. Puedes subir una foto de perfil y galería.', creado_por: 'demo@hogar.local',
            actualizado_en: nowIso, activo: true
          }
        ],
        mantenimientos: [
          {
            id: U.uid('mnt'), activo_id: act1, titulo: 'Cambio de aceite y filtros', fecha: today,
            km_realizado: 45000, prox_fecha: '', prox_km: 55000, costo: 95000,
            taller_proveedor: 'Lubricentro Centro', archivo_id: '', archivo_nombre: '',
            notas: 'Aceite 5W30 sintético', creado_por: 'demo@hogar.local', actualizado_en: nowIso, activo: true
          }
        ]
      },
      gastos: {
        gastos: [
          {
            id: U.uid('gas'), tipo: 'Vencimiento', concepto: 'Internet Fibra', categoria: 'Servicios',
            monto: 32000, moneda: 'ARS', fecha_vencimiento: today, fecha_pago: '',
            pagado_por: 'demo@hogar.local', estado: 'pendiente', recurrente: true,
            archivo_id: '', archivo_nombre: '', notas: '', creado_por: 'demo@hogar.local',
            actualizado_en: nowIso, activo: true, cuenta_id: 'cta_efectivo_ars'
          }
        ],
        cuentas: [
          { id: 'cta_efectivo_ars', nombre: 'Efectivo', tipo: 'efectivo', moneda: 'ARS', saldo_inicial: 0, dia_cierre: 0, dia_vencimiento: 0, color: '#059669', notas: '', activo: true }
        ],
        categorias: [
          { id: 'gcat_hogar', nombre: 'Hogar', tipo: 'egreso', icono: '🏠', orden: 1, activo: true },
          { id: 'gcat_servicios', nombre: 'Servicios', tipo: 'egreso', icono: '💡', orden: 2, activo: true },
          { id: 'gcat_sueldo', nombre: 'Sueldo', tipo: 'ingreso', icono: '💼', orden: 30, activo: true }
        ],
        terceros: []
      },
      notificaciones: [
        {
          id: U.uid('notif'), fecha: nowIso, modulo: 'hoy',
          titulo: 'HOGAR v2.0 (Modo Demo)',
          cuerpo: 'Están activos Salud, Listas, Agenda, Comidas, Vehículos y Gastos en modo local.',
          creado_por: 'sistema', leida: false
        }
      ],
      files: {}
    };
  }

  function ensureDemoShape(d) {
    if (!d.agenda) d.agenda = { tareas: [], eventos: [] };
    if (!d.listas) {
      d.listas = {
        tipos: [{ id: 'tipo_super', nombre: 'Supermercado', icono: '🛒', color: '#0284c7', orden: 1, activo: true }],
        listas: [{ id: 'lista_super', tipo_id: 'tipo_super', nombre: 'General', icono: '🛒', color: '#0284c7', orden: 1, fecha_limite: '', archivada: false, activo: true }],
        items: [],
        catalogo: []
      };
    }
    if (!Array.isArray(d.listas.tipos) || !d.listas.tipos.length) {
      d.listas.tipos = [{ id: 'tipo_super', nombre: 'Supermercado', icono: '🛒', color: '#0284c7', orden: 1, activo: true }];
      (d.listas.listas || []).forEach(function (l) {
        if (!l.tipo_id) l.tipo_id = 'tipo_super';
        if (l.fecha_limite === undefined) l.fecha_limite = '';
        if (l.archivada === undefined) l.archivada = false;
      });
    }
    if (!Array.isArray(d.listas.catalogo)) d.listas.catalogo = [];
    if (!d.comidas) d.comidas = { menus: [], plan: [] };
    if (!d.mantenimiento) d.mantenimiento = { activos: [], mantenimientos: [] };
    if (!d.gastos) d.gastos = { gastos: [], cuentas: [], categorias: [], terceros: [] };
    if (!Array.isArray(d.gastos.cuentas)) d.gastos.cuentas = [];
    if (!Array.isArray(d.gastos.categorias)) d.gastos.categorias = [];
    if (!Array.isArray(d.gastos.terceros)) d.gastos.terceros = [];
    if (!d.files) d.files = {};
    return d;
  }

  function loadDemoDB() {
    try {
      var raw = U.safeGet(U.DEMO_DB_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && parsed.salud && Array.isArray(parsed.usuarios)) return ensureDemoShape(parsed);
      }
    } catch (e) {}
    var def = createDefaultDemoDB();
    U.safeSet(U.DEMO_DB_KEY, JSON.stringify(def));
    return def;
  }

  function saveDemoDB(d) {
    try { U.safeSet(U.DEMO_DB_KEY, JSON.stringify(d)); } catch (e) {}
  }

  function addDemoNotif(d, modulo, titulo, cuerpo) {
    d.notificaciones.unshift({
      id: U.uid('notif'), fecha: new Date().toISOString(),
      modulo: modulo, titulo: titulo, cuerpo: cuerpo,
      creado_por: 'demo@hogar.local', leida: false
    });
    d.notificaciones = d.notificaciones.slice(0, 40);
  }

  function syncDemoUsersToPerfiles(d, nowIso) {
    d.usuarios.forEach(function (u) {
      if (!U.toBool(u.activo, true)) return;
      var em = String(u.email || '').toLowerCase();
      var exists = d.salud.perfiles.some(function (p) {
        return String(p.usuario_email || '').toLowerCase() === em;
      });
      if (!exists) {
        d.salud.perfiles.push({
          id: U.uid('perf'), nombre: u.nombre || em.split('@')[0], fecha_nac: '',
          dni: '', grupo_sanguineo: '', obra_social: '', alergias: '', notas: '',
          creado_por: em, actualizado_en: nowIso, activo: true,
          usuario_email: em, peso: '', altura: ''
        });
      }
    });
  }

  function runDemoAction(action, payload) {
    payload = payload || {};
    var d = loadDemoDB();
    var nowIso = new Date().toISOString();
    var me = Object.assign({}, d.usuarios[0], { modulos: ALL_MODULES.slice() });

    switch (action) {
      case 'ping':
        return Promise.resolve({ ok: true, app: 'HOGAR', version: '2.0.0', status: 'demo' });

      case 'bootstrap':
        syncDemoUsersToPerfiles(d, nowIso);
        saveDemoDB(d);
        return Promise.resolve({
          app: 'HOGAR', version: '2.0.0', user: me,
          usuarios: d.usuarios, salud: d.salud, agenda: d.agenda,
          listas: d.listas, comidas: d.comidas, mantenimiento: d.mantenimiento,
          gastos: d.gastos, notificaciones: d.notificaciones,
          serverTime: nowIso, features: { fcmPush: false, allModules: ALL_MODULES }
        });

      // --- Salud ---
      case 'salud_savePerfil': {
        var isNewP = !payload.id;
        var prev = isNewP ? null : d.salud.perfiles.find(function (x) { return x.id === payload.id; });
        var perf = {
          id: isNewP ? U.uid('perf') : payload.id,
          nombre: String(payload.nombre || '').trim(),
          fecha_nac: String(payload.fecha_nac || '').trim(),
          dni: String(payload.dni || '').trim(),
          grupo_sanguineo: String(payload.grupo_sanguineo || '').trim(),
          obra_social: String(payload.obra_social || '').trim(),
          alergias: String(payload.alergias || '').trim(),
          notas: String(payload.notas || '').trim(),
          usuario_email: payload.usuario_email !== undefined ? String(payload.usuario_email || '').toLowerCase() : (prev ? prev.usuario_email || '' : ''),
          peso: payload.peso !== undefined ? String(payload.peso || '') : (prev ? prev.peso || '' : ''),
          altura: payload.altura !== undefined ? String(payload.altura || '') : (prev ? prev.altura || '' : ''),
          creado_por: me.email, actualizado_en: nowIso, activo: true
        };
        var pIdx = d.salud.perfiles.findIndex(function (x) { return x.id === perf.id; });
        if (pIdx !== -1) d.salud.perfiles[pIdx] = perf;
        else d.salud.perfiles.push(perf);
        if (isNewP) addDemoNotif(d, 'salud', 'Nueva persona en Salud', 'Se agregó a ' + perf.nombre);
        saveDemoDB(d);
        return Promise.resolve(perf);
      }
      case 'salud_deletePerfil':
        d.salud.perfiles = d.salud.perfiles.filter(function (x) { return x.id !== payload.id; });
        d.salud.antecedentes = d.salud.antecedentes.filter(function (x) { return x.perfil_id !== payload.id; });
        d.salud.estudios = d.salud.estudios.filter(function (x) { return x.perfil_id !== payload.id; });
        d.salud.medicaciones = d.salud.medicaciones.filter(function (x) { return x.perfil_id !== payload.id; });
        d.salud.tomas = d.salud.tomas.filter(function (x) { return x.perfil_id !== payload.id; });
        saveDemoDB(d);
        return Promise.resolve({ ok: true });
      case 'salud_saveMedicacion': {
        var isNewM = !payload.id;
        var med = {
          id: isNewM ? U.uid('med') : payload.id,
          perfil_id: payload.perfil_id, nombre: String(payload.nombre || '').trim(),
          dosis: String(payload.dosis || '').trim(), via: String(payload.via || '').trim(),
          frecuencia_horas: Math.max(1, Number(payload.frecuencia_horas) || 8),
          fecha_inicio: payload.fecha_inicio || U.getTodayISO(), hora_inicio: payload.hora_inicio || '08:00',
          dias: Math.max(1, Number(payload.dias) || 7), es_cronico: Boolean(payload.es_cronico),
          notas: String(payload.notas || '').trim(), archivado: isNewM ? false : Boolean(payload.archivado),
          creado_por: me.email, actualizado_en: nowIso, activo: true
        };
        var mIdx = d.salud.medicaciones.findIndex(function (x) { return x.id === med.id; });
        if (mIdx !== -1) d.salud.medicaciones[mIdx] = med;
        else d.salud.medicaciones.push(med);
        saveDemoDB(d);
        return Promise.resolve(med);
      }
      case 'salud_archiveMedicacion': {
        var tm = d.salud.medicaciones.find(function (x) { return x.id === payload.id; });
        if (tm) tm.archivado = Boolean(payload.archivado);
        saveDemoDB(d);
        return Promise.resolve(tm || {});
      }
      case 'salud_deleteMedicacion':
        d.salud.medicaciones = d.salud.medicaciones.filter(function (x) { return x.id !== payload.id; });
        saveDemoDB(d);
        return Promise.resolve({ ok: true });
      case 'salud_setToma': {
        if (!payload.es_eventual) {
          var eIdx = d.salud.tomas.findIndex(function (t) {
            return !t.es_eventual && t.medicacion_id === payload.medicacion_id && t.clave_dosis === payload.clave_dosis;
          });
          if (payload.estado === 'pending') {
            if (eIdx !== -1) d.salud.tomas.splice(eIdx, 1);
            saveDemoDB(d);
            return Promise.resolve({ removed: true });
          }
          var toma = {
            id: eIdx !== -1 ? d.salud.tomas[eIdx].id : U.uid('toma'),
            perfil_id: payload.perfil_id, medicacion_id: payload.medicacion_id,
            clave_dosis: payload.clave_dosis, medicamento_nombre: payload.medicamento_nombre || '',
            dosis: payload.dosis || '', fecha: payload.fecha || String(payload.clave_dosis).slice(0, 10),
            hora_programada: payload.hora_programada || String(payload.clave_dosis).slice(11, 16),
            hora_real: payload.hora_real || U.getNowHHMM(), estado: payload.estado,
            es_eventual: false, notas: payload.notas || '', registrado_por: me.email, actualizado_en: nowIso
          };
          if (eIdx !== -1) d.salud.tomas[eIdx] = toma;
          else d.salud.tomas.push(toma);
          saveDemoDB(d);
          return Promise.resolve(toma);
        }
        var evT = {
          id: U.uid('ev'), perfil_id: payload.perfil_id, medicacion_id: '',
          clave_dosis: (payload.fecha || U.getTodayISO()) + 'T' + (payload.hora_real || U.getNowHHMM()),
          medicamento_nombre: payload.medicamento_nombre, dosis: payload.dosis || '',
          fecha: payload.fecha || U.getTodayISO(), hora_programada: payload.hora_real || U.getNowHHMM(),
          hora_real: payload.hora_real || U.getNowHHMM(), estado: 'taken', es_eventual: true,
          notas: payload.notas || '', registrado_por: me.email, actualizado_en: nowIso
        };
        d.salud.tomas.push(evT);
        saveDemoDB(d);
        return Promise.resolve(evT);
      }
      case 'salud_deleteToma':
        d.salud.tomas = d.salud.tomas.filter(function (t) { return t.id !== payload.id; });
        saveDemoDB(d);
        return Promise.resolve({ ok: true });
      case 'salud_saveAntecedente': {
        var ant = Object.assign({ id: payload.id || U.uid('ant'), creado_por: me.email, actualizado_en: nowIso, activo: true }, payload);
        var aIdx = d.salud.antecedentes.findIndex(function (x) { return x.id === ant.id; });
        if (aIdx !== -1) d.salud.antecedentes[aIdx] = ant;
        else d.salud.antecedentes.push(ant);
        saveDemoDB(d);
        return Promise.resolve(ant);
      }
      case 'salud_deleteAntecedente':
        d.salud.antecedentes = d.salud.antecedentes.filter(function (x) { return x.id !== payload.id; });
        saveDemoDB(d);
        return Promise.resolve({ ok: true });
      case 'salud_saveEstudio': {
        var fId = payload.archivo_id || '';
        var fName = payload.archivo_nombre || '';
        var fMime = payload.archivo_mime || '';
        if (payload.archivo && payload.archivo.base64) {
          fId = U.uid('file'); fName = payload.archivo.name || 'archivo.jpg'; fMime = payload.archivo.mimeType || 'image/jpeg';
          d.files[fId] = { fileId: fId, fileName: fName, mimeType: fMime, base64: payload.archivo.base64 };
          fileCache[fId] = d.files[fId];
        } else if (payload.quitar_archivo) {
          fId = ''; fName = ''; fMime = '';
        }
        var est = {
          id: payload.id || U.uid('est'), perfil_id: payload.perfil_id,
          fecha: payload.fecha || U.getTodayISO(), tipo: payload.tipo || 'Laboratorio',
          titulo: payload.titulo, institucion: payload.institucion || '',
          resultado_resumen: payload.resultado_resumen || '',
          archivo_id: fId, archivo_nombre: fName, archivo_mime: fMime,
          creado_por: me.email, actualizado_en: nowIso, activo: true
        };
        var esIdx = d.salud.estudios.findIndex(function (x) { return x.id === est.id; });
        if (esIdx !== -1) d.salud.estudios[esIdx] = est;
        else d.salud.estudios.push(est);
        saveDemoDB(d);
        return Promise.resolve(est);
      }
      case 'salud_deleteEstudio':
        d.salud.estudios = d.salud.estudios.filter(function (x) { return x.id !== payload.id; });
        saveDemoDB(d);
        return Promise.resolve({ ok: true });
      case 'salud_importMediplan': {
        var pats = Array.isArray(payload.patients) ? payload.patients : [];
        var cP = 0, cM = 0;
        pats.forEach(function (mp) {
          var pid = U.uid('perf');
          d.salud.perfiles.push({
            id: pid, nombre: mp.name || 'Persona importada', fecha_nac: mp.dob || '',
            dni: mp.dni || '', grupo_sanguineo: '', obra_social: '', alergias: mp.allergies || '',
            notas: mp.notes || '', usuario_email: '', peso: '', altura: '',
            creado_por: me.email, actualizado_en: nowIso, activo: true
          });
          cP++;
          (mp.medications || []).forEach(function (mm) {
            d.salud.medicaciones.push({
              id: U.uid('med'), perfil_id: pid, nombre: mm.name, dosis: mm.dose, via: mm.route || '',
              frecuencia_horas: Number(mm.freqHours) || 8, fecha_inicio: mm.startDate || U.getTodayISO(),
              hora_inicio: mm.startTime || '08:00', dias: Number(mm.days) || 1, es_cronico: false,
              notas: mm.notes || '', archivado: Boolean(mm.archived),
              creado_por: me.email, actualizado_en: nowIso, activo: true
            });
            cM++;
          });
        });
        saveDemoDB(d);
        return Promise.resolve({ perfilesCreados: cP, medsCreadas: cM, tomasCreadas: 0 });
      }

      // --- Agenda ---
      case 'tareas_save': {
        var tar = Object.assign({ id: payload.id || U.uid('tar'), estado: 'pendiente', prioridad: 'media', creado_por: me.email, actualizado_en: nowIso, activo: true }, payload);
        var ti = d.agenda.tareas.findIndex(function (x) { return x.id === tar.id; });
        if (ti !== -1) d.agenda.tareas[ti] = tar;
        else { d.agenda.tareas.push(tar); addDemoNotif(d, 'agenda', 'Nueva tarea', tar.titulo); }
        saveDemoDB(d);
        return Promise.resolve(tar);
      }
      case 'tareas_setEstado': {
        var tr = d.agenda.tareas.find(function (x) { return x.id === payload.id; });
        if (tr) tr.estado = payload.estado;
        saveDemoDB(d);
        return Promise.resolve(tr || {});
      }
      case 'tareas_delete':
        d.agenda.tareas = d.agenda.tareas.filter(function (x) { return x.id !== payload.id; });
        saveDemoDB(d);
        return Promise.resolve({ ok: true });
      case 'eventos_save': {
        var evt = Object.assign({ id: payload.id || U.uid('evt'), creado_por: me.email, actualizado_en: nowIso, activo: true }, payload);
        var ei = d.agenda.eventos.findIndex(function (x) { return x.id === evt.id; });
        if (ei !== -1) d.agenda.eventos[ei] = evt;
        else { d.agenda.eventos.push(evt); addDemoNotif(d, 'agenda', 'Nuevo evento', evt.titulo); }
        saveDemoDB(d);
        return Promise.resolve(evt);
      }
      case 'eventos_delete':
        d.agenda.eventos = d.agenda.eventos.filter(function (x) { return x.id !== payload.id; });
        saveDemoDB(d);
        return Promise.resolve({ ok: true });

      // --- Listas ---
      case 'listas_saveTipo': {
        var tipo = Object.assign({ id: payload.id || U.uid('tipo'), icono: '📁', color: '#0284c7', orden: 10, creado_por: me.email, actualizado_en: nowIso, activo: true }, payload);
        var tIdx = d.listas.tipos.findIndex(function (x) { return x.id === tipo.id; });
        if (tIdx !== -1) d.listas.tipos[tIdx] = tipo;
        else d.listas.tipos.push(tipo);
        saveDemoDB(d);
        return Promise.resolve(tipo);
      }
      case 'listas_deleteTipo': {
        var removedIds = {};
        d.listas.tipos = d.listas.tipos.filter(function (x) { return x.id !== payload.id; });
        d.listas.listas = d.listas.listas.filter(function (x) {
          if (x.tipo_id === payload.id) { removedIds[x.id] = true; return false; }
          return true;
        });
        d.listas.items = d.listas.items.filter(function (x) { return !removedIds[x.lista_id]; });
        saveDemoDB(d);
        return Promise.resolve({ ok: true });
      }
      case 'listas_save': {
        var defaultTid = (d.listas.tipos[0] && d.listas.tipos[0].id) || 'tipo_super';
        var lst = Object.assign({
          id: payload.id || U.uid('lista'), tipo_id: defaultTid, icono: '📝', color: '#0284c7',
          orden: 10, fecha_limite: '', archivada: false, activo: true
        }, payload);
        var li = d.listas.listas.findIndex(function (x) { return x.id === lst.id; });
        if (li !== -1) d.listas.listas[li] = Object.assign({}, d.listas.listas[li], lst);
        else d.listas.listas.push(lst);
        saveDemoDB(d);
        return Promise.resolve(lst);
      }
      case 'listas_toggleArchive': {
        var archL = d.listas.listas.find(function (x) { return x.id === payload.id; });
        if (archL) { archL.archivada = Boolean(payload.archivada); archL.actualizado_en = nowIso; }
        saveDemoDB(d);
        return Promise.resolve(archL || {});
      }
      case 'listas_delete':
        d.listas.listas = d.listas.listas.filter(function (x) { return x.id !== payload.id; });
        d.listas.items = d.listas.items.filter(function (x) { return x.lista_id !== payload.id; });
        saveDemoDB(d);
        return Promise.resolve({ ok: true });
      case 'listas_saveItem': {
        var it = Object.assign({ id: payload.id || U.uid('item'), completado: false, frecuente: false, creado_por: me.email, actualizado_en: nowIso, activo: true }, payload);
        var ii = d.listas.items.findIndex(function (x) { return x.id === it.id; });
        if (ii !== -1) d.listas.items[ii] = it;
        else d.listas.items.push(it);
        saveDemoDB(d);
        return Promise.resolve(it);
      }
      case 'listas_toggleItem': {
        var itT = d.listas.items.find(function (x) { return x.id === payload.id; });
        if (itT) itT.completado = Boolean(payload.completado);
        saveDemoDB(d);
        return Promise.resolve(itT || {});
      }
      case 'listas_toggleFrecuente': {
        var itF = d.listas.items.find(function (x) { return x.id === payload.id; });
        if (itF) itF.frecuente = Boolean(payload.frecuente);
        saveDemoDB(d);
        return Promise.resolve(itF || {});
      }
      case 'listas_deleteItem':
        d.listas.items = d.listas.items.filter(function (x) { return x.id !== payload.id; });
        saveDemoDB(d);
        return Promise.resolve({ ok: true });
      case 'listas_clearCompleted':
        d.listas.items = d.listas.items.filter(function (x) { return !(x.lista_id === payload.lista_id && x.completado); });
        saveDemoDB(d);
        return Promise.resolve({ ok: true });
      case 'listas_addBatchItems': {
        var lid = payload.lista_id || 'lista_super';
        var added = 0;
        var seen = {};
        d.listas.items.forEach(function (x) {
          if (x.lista_id === lid && !x.completado) seen[String(x.texto).toLowerCase()] = true;
        });
        var rawList = Array.isArray(payload.items)
          ? payload.items
          : (payload.textos || []).map(function (t) { return { texto: t, cantidad: '', categoria: '' }; });
        rawList.forEach(function (entry) {
          var clean = String((entry && entry.texto) || '').trim();
          if (!clean || seen[clean.toLowerCase()]) return;
          seen[clean.toLowerCase()] = true;
          d.listas.items.push({
            id: (entry && entry.id) || U.uid('item'), lista_id: lid, texto: clean,
            cantidad: String((entry && entry.cantidad) || '').trim(),
            categoria: String((entry && entry.categoria) || '').trim() || 'Comidas',
            completado: false, frecuente: false, creado_por: me.email, actualizado_en: nowIso, activo: true
          });
          added++;
        });
        saveDemoDB(d);
        return Promise.resolve({ added: added });
      }

      // --- Comidas ---
      case 'comidas_saveMenu': {
        var mn = Object.assign({ id: payload.id || U.uid('menu'), porciones_base: 4, activo: true, creado_por: me.email, actualizado_en: nowIso }, payload);
        mn.porciones_base = Math.max(1, Number(mn.porciones_base) || 4);
        var mi = d.comidas.menus.findIndex(function (x) { return x.id === mn.id; });
        if (mi !== -1) d.comidas.menus[mi] = mn;
        else d.comidas.menus.push(mn);
        saveDemoDB(d);
        return Promise.resolve(mn);
      }
      case 'comidas_deleteMenu':
        d.comidas.menus = d.comidas.menus.filter(function (x) { return x.id !== payload.id; });
        saveDemoDB(d);
        return Promise.resolve({ ok: true });
      case 'comidas_setPlanSlot': {
        var kId = 'cp_' + payload.semana_inicio + '_d' + payload.dia_semana + '_' + String(payload.momento).toLowerCase().replace(/[^a-z]/g, '');
        var mod = String(payload.modalidad || '').toLowerCase();
        if (mod !== 'delivery' && mod !== 'afuera') mod = 'casa';
        d.comidas.plan = d.comidas.plan.filter(function (x) { return x.id !== kId; });
        if (payload.menu_nombre || payload.menu_id || mod !== 'casa') {
          d.comidas.plan.push({
            id: kId, semana_inicio: payload.semana_inicio, dia_semana: Number(payload.dia_semana),
            momento: payload.momento, menu_id: payload.menu_id || '', menu_nombre: payload.menu_nombre || '',
            platos: Math.max(1, Number(payload.platos) || 4),
            modalidad: mod,
            notas: payload.notas || '', actualizado_por: me.email, actualizado_en: nowIso
          });
        }
        saveDemoDB(d);
        return Promise.resolve({ ok: true });
      }
      case 'comidas_savePlanBatch':
        (payload.slots || []).forEach(function (s) {
          var sid = 'cp_' + s.semana_inicio + '_d' + s.dia_semana + '_' + String(s.momento).toLowerCase().replace(/[^a-z]/g, '');
          var sMod = String(s.modalidad || '').toLowerCase();
          if (sMod !== 'delivery' && sMod !== 'afuera') sMod = 'casa';
          d.comidas.plan = d.comidas.plan.filter(function (x) { return x.id !== sid; });
          if (s.menu_nombre || s.menu_id || sMod !== 'casa') {
            d.comidas.plan.push({
              id: sid, semana_inicio: s.semana_inicio, dia_semana: Number(s.dia_semana),
              momento: s.momento, menu_id: s.menu_id || '', menu_nombre: s.menu_nombre || '',
              platos: Math.max(1, Number(s.platos) || 4),
              modalidad: sMod,
              notas: s.notas || '', actualizado_por: me.email, actualizado_en: nowIso
            });
          }
        });
        saveDemoDB(d);
        return Promise.resolve({ ok: true });

      // --- Mantenimiento y Vehículos ---
      case 'manto_saveActivo': {
        var aFotoPerfil = payload.foto_perfil_id || '';
        var aFotos = U.parseJsonSafe(payload.fotos_json, []);
        if (payload.foto_perfil && payload.foto_perfil.base64) {
          var fpId = U.uid('file');
          d.files[fpId] = { fileId: fpId, fileName: payload.foto_perfil.name || 'perfil.jpg', mimeType: payload.foto_perfil.mimeType || 'image/jpeg', base64: payload.foto_perfil.base64 };
          fileCache[fpId] = d.files[fpId];
          aFotoPerfil = fpId;
          aFotos.unshift({ fileId: fpId, fileName: d.files[fpId].fileName, mimeType: d.files[fpId].mimeType, fecha: U.getTodayISO(), descripcion: 'Foto de perfil' });
        }
        var act = {
          id: payload.id || U.uid('act'), tipo: payload.tipo || 'Vehículo',
          nombre: payload.nombre, marca_modelo: payload.marca_modelo || '',
          anio: payload.anio || '', patente_serie: payload.patente_serie || '',
          km_actual: payload.km_actual !== '' ? Number(payload.km_actual) : '',
          foto_perfil_id: aFotoPerfil, fotos_json: JSON.stringify(aFotos),
          seguro_vence: payload.seguro_vence || '', vtv_vence: payload.vtv_vence || '',
          notas: payload.notas || '', creado_por: me.email, actualizado_en: nowIso, activo: true
        };
        var ai = d.mantenimiento.activos.findIndex(function (x) { return x.id === act.id; });
        if (ai !== -1) d.mantenimiento.activos[ai] = act;
        else d.mantenimiento.activos.push(act);
        saveDemoDB(d);
        return Promise.resolve(act);
      }
      case 'manto_addActivoFoto': {
        var tAct = d.mantenimiento.activos.find(function (x) { return x.id === payload.activo_id; });
        if (!tAct) return Promise.reject(new Error('Activo no encontrado'));
        var nfId = U.uid('file');
        d.files[nfId] = { fileId: nfId, fileName: payload.archivo.name || 'foto.jpg', mimeType: payload.archivo.mimeType || 'image/jpeg', base64: payload.archivo.base64 };
        fileCache[nfId] = d.files[nfId];
        var flist = U.parseJsonSafe(tAct.fotos_json, []);
        flist.unshift({ fileId: nfId, fileName: d.files[nfId].fileName, mimeType: d.files[nfId].mimeType, fecha: payload.fecha || U.getTodayISO(), descripcion: payload.descripcion || '' });
        tAct.fotos_json = JSON.stringify(flist);
        if (payload.como_perfil || !tAct.foto_perfil_id) tAct.foto_perfil_id = nfId;
        saveDemoDB(d);
        return Promise.resolve(tAct);
      }
      case 'manto_setActivoFotoPerfil': {
        var spAct = d.mantenimiento.activos.find(function (x) { return x.id === payload.activo_id; });
        if (spAct) spAct.foto_perfil_id = payload.file_id;
        saveDemoDB(d);
        return Promise.resolve(spAct || {});
      }
      case 'manto_deleteActivoFoto': {
        var dfAct = d.mantenimiento.activos.find(function (x) { return x.id === payload.activo_id; });
        if (dfAct) {
          var nfList = U.parseJsonSafe(dfAct.fotos_json, []).filter(function (f) { return f.fileId !== payload.file_id; });
          dfAct.fotos_json = JSON.stringify(nfList);
          if (dfAct.foto_perfil_id === payload.file_id) dfAct.foto_perfil_id = nfList.length ? nfList[0].fileId : '';
          delete d.files[payload.file_id];
        }
        saveDemoDB(d);
        return Promise.resolve(dfAct || {});
      }
      case 'manto_deleteActivo':
        d.mantenimiento.activos = d.mantenimiento.activos.filter(function (x) { return x.id !== payload.id; });
        d.mantenimiento.mantenimientos = d.mantenimiento.mantenimientos.filter(function (x) { return x.activo_id !== payload.id; });
        saveDemoDB(d);
        return Promise.resolve({ ok: true });
      case 'manto_saveMantenimiento': {
        var mfId = payload.archivo_id || '';
        var mfName = payload.archivo_nombre || '';
        if (payload.archivo && payload.archivo.base64) {
          mfId = U.uid('file'); mfName = payload.archivo.name || 'comp.jpg';
          d.files[mfId] = { fileId: mfId, fileName: mfName, mimeType: payload.archivo.mimeType || 'image/jpeg', base64: payload.archivo.base64 };
          fileCache[mfId] = d.files[mfId];
        }
        var mnt = {
          id: payload.id || U.uid('mnt'), activo_id: payload.activo_id,
          titulo: payload.titulo, fecha: payload.fecha || U.getTodayISO(),
          km_realizado: payload.km_realizado !== '' ? Number(payload.km_realizado) : '',
          prox_fecha: payload.prox_fecha || '',
          prox_km: payload.prox_km !== '' ? Number(payload.prox_km) : '',
          costo: Number(payload.costo) || 0, taller_proveedor: payload.taller_proveedor || '',
          archivo_id: mfId, archivo_nombre: mfName, notas: payload.notas || '',
          creado_por: me.email, actualizado_en: nowIso, activo: true
        };
        var mni = d.mantenimiento.mantenimientos.findIndex(function (x) { return x.id === mnt.id; });
        if (mni !== -1) d.mantenimiento.mantenimientos[mni] = mnt;
        else d.mantenimiento.mantenimientos.push(mnt);
        if (mnt.km_realizado !== '') {
          var oa = d.mantenimiento.activos.find(function (x) { return x.id === mnt.activo_id; });
          if (oa && (oa.km_actual === '' || mnt.km_realizado > Number(oa.km_actual))) oa.km_actual = mnt.km_realizado;
        }
        saveDemoDB(d);
        return Promise.resolve(mnt);
      }
      case 'manto_deleteMantenimiento':
        d.mantenimiento.mantenimientos = d.mantenimiento.mantenimientos.filter(function (x) { return x.id !== payload.id; });
        saveDemoDB(d);
        return Promise.resolve({ ok: true });

      // --- Gastos ---
      case 'gastos_save': {
        var gfId = payload.archivo_id || '';
        var gfName = payload.archivo_nombre || '';
        if (payload.archivo && payload.archivo.base64) {
          gfId = U.uid('file'); gfName = payload.archivo.name || 'factura.jpg';
          d.files[gfId] = { fileId: gfId, fileName: gfName, mimeType: payload.archivo.mimeType || 'image/jpeg', base64: payload.archivo.base64 };
          fileCache[gfId] = d.files[gfId];
        }
        var gas = {
          id: payload.id || U.uid('gas'), tipo: payload.tipo || 'Gasto',
          concepto: payload.concepto, categoria: payload.categoria || 'Hogar',
          monto: Number(payload.monto) || 0, moneda: payload.moneda || 'ARS',
          fecha_vencimiento: payload.fecha_vencimiento || '',
          fecha_pago: payload.fecha_pago || (payload.estado === 'pagado' ? U.getTodayISO() : ''),
          pagado_por: payload.pagado_por || me.email,
          estado: payload.estado || (payload.tipo === 'Vencimiento' ? 'pendiente' : 'pagado'),
          recurrente: Boolean(payload.recurrente), archivo_id: gfId, archivo_nombre: gfName,
          notas: payload.notas || '', creado_por: me.email, actualizado_en: nowIso, activo: true
        };
        var gi = d.gastos.gastos.findIndex(function (x) { return x.id === gas.id; });
        if (gi !== -1) d.gastos.gastos[gi] = gas;
        else d.gastos.gastos.push(gas);
        saveDemoDB(d);
        return Promise.resolve(gas);
      }
      case 'gastos_toggleEstado': {
        var gg = d.gastos.gastos.find(function (x) { return x.id === payload.id; });
        if (gg) {
          gg.estado = payload.estado;
          gg.fecha_pago = payload.estado === 'pagado' ? U.getTodayISO() : '';
          if (payload.estado === 'pagado') gg.pagado_por = me.email;
        }
        saveDemoDB(d);
        return Promise.resolve(gg || {});
      }
      case 'gastos_delete':
        d.gastos.gastos = d.gastos.gastos.filter(function (x) { return x.id !== payload.id; });
        saveDemoDB(d);
        return Promise.resolve({ ok: true });

      // --- Archivos / Usuarios / Notificaciones ---
      case 'file_get': {
        var f = (d.files && d.files[payload.fileId]) || fileCache[payload.fileId];
        if (!f) return Promise.reject(new Error('Archivo no encontrado en demo local.'));
        return Promise.resolve(f);
      }
      case 'usuarios_save': {
        var em = String(payload.email || '').trim().toLowerCase();
        var u = {
          email: em, nombre: String(payload.nombre || em.split('@')[0]).trim(),
          apodo: String(payload.apodo || '').trim(),
          rol: payload.rol === 'admin' ? 'admin' : 'miembro',
          modulos: payload.rol === 'admin' ? 'todos' : String(payload.modulos || 'salud,agenda,listas,comidas'),
          color: payload.color || '#0284c7',
          activo: payload.activo === undefined ? true : Boolean(payload.activo),
          notif_email: true, notif_push: true
        };
        var uIdx = d.usuarios.findIndex(function (x) { return x.email.toLowerCase() === em; });
        if (uIdx !== -1) d.usuarios[uIdx] = u;
        else d.usuarios.push(u);
        if (u.activo) syncDemoUsersToPerfiles(d, nowIso);
        saveDemoDB(d);
        return Promise.resolve(u);
      }
      case 'usuarios_delete': {
        var delEm = String(payload.email || '').toLowerCase();
        var uDel = d.usuarios.find(function (x) { return x.email.toLowerCase() === delEm; });
        if (uDel) uDel.activo = false;
        saveDemoDB(d);
        return Promise.resolve({ ok: true });
      }
      case 'notificaciones_list':
        return Promise.resolve(d.notificaciones);
      case 'notificaciones_markRead':
        d.notificaciones.forEach(function (n) { n.leida = true; });
        saveDemoDB(d);
        return Promise.resolve({ ok: true });
      case 'push_register':
        return Promise.resolve({ ok: true });
      case 'config_updatePrefs':
        if (d.usuarios[0]) {
          if (payload.notif_email !== undefined) d.usuarios[0].notif_email = Boolean(payload.notif_email);
          if (payload.notif_push !== undefined) d.usuarios[0].notif_push = Boolean(payload.notif_push);
        }
        saveDemoDB(d);
        return Promise.resolve(d.usuarios[0]);

      default:
        return Promise.reject(new Error('Acción no implementada en demo: ' + action));
    }
  }

  var SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

  function loginWithGoogle(idToken) {
    var cfg = U.getRuntimeConfig();
    if (!cfg.APPS_SCRIPT_URL) return Promise.reject(new Error('Falta configurar la URL de Apps Script.'));
    return fetch(cfg.APPS_SCRIPT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'auth_login', token: idToken, payload: {} })
    }).then(function (res) { return res.text(); }).then(function (text) {
      var json;
      try { json = JSON.parse(text); } catch (e) { throw new Error('Respuesta inesperada del servidor.'); }
      if (!json.ok) {
        var err = new Error(json.error || 'Error al iniciar sesión.');
        err.code = json.code || 'SERVER_ERROR';
        throw err;
      }
      var data = json.data || {};
      if (data.sessionToken) {
        saveSession({
          mode: 'session',
          sessionToken: data.sessionToken,
          expiresAt: data.expiresAt || (Date.now() + SESSION_TTL_MS)
        });
      }
      return data;
    });
  }

  function logoutSession() {
    var cfg = U.getRuntimeConfig();
    var session = getSession();
    var token = session && session.sessionToken ? session.sessionToken : '';
    clearSession();
    if (!cfg.APPS_SCRIPT_URL || !token) return Promise.resolve();
    return fetch(cfg.APPS_SCRIPT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'auth_logout', token: token, payload: {} })
    }).catch(function () {});
  }

  function apiCall(action, payload) {
    if (isDemoMode()) return runDemoAction(action, payload);

    var cfg = U.getRuntimeConfig();
    if (!cfg.APPS_SCRIPT_URL) return Promise.reject(new Error('Falta configurar la URL de Apps Script.'));

    var session = getSession();
    var isPersistent = Boolean(session && session.mode === 'session' && session.sessionToken);
    var token = isPersistent ? session.sessionToken : (session && session.idToken ? session.idToken : '');

    if (action !== 'ping') {
      if (!token) {
        var noTok = new Error('Debe iniciar sesión con Google.');
        noTok.code = 'TOKEN_MISSING';
        return Promise.reject(noTok);
      }
      if (isPersistent) {
        if (session.expiresAt && Number(session.expiresAt) < Date.now()) {
          var expSes = new Error('Tu sesión expiró tras 7 días sin uso. Vuelve a iniciar sesión.');
          expSes.code = 'TOKEN_EXPIRED';
          return Promise.reject(expSes);
        }
      } else {
        var exp = parseJwtExp(token);
        if (exp && exp < Date.now() + 5000) {
          var expErr = new Error('Tu sesión de Google expiró. Vuelve a iniciar sesión.');
          expErr.code = 'TOKEN_EXPIRED';
          return Promise.reject(expErr);
        }
      }
    }

    return fetch(cfg.APPS_SCRIPT_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: action, token: token, payload: payload || {} })
    }).then(function (res) {
      return res.text();
    }).then(function (text) {
      var json;
      try { json = JSON.parse(text); } catch (e) {
        throw new Error('Respuesta inesperada del servidor.');
      }
      if (!json.ok) {
        var err = new Error(json.error || 'Error en el servidor.');
        err.code = json.code || 'SERVER_ERROR';
        throw err;
      }
      // Ventana deslizante local: renovar 7 días con cada uso exitoso
      if (isPersistent && action !== 'ping') {
        session.expiresAt = Date.now() + SESSION_TTL_MS;
        saveSession(session);
      }
      return json.data;
    });
  }

  function getFileCached(fileId) {
    if (!fileId) return Promise.reject(new Error('ID de archivo vacío.'));
    if (fileCache[fileId]) return Promise.resolve(fileCache[fileId]);
    return apiCall('file_get', { fileId: fileId }).then(function (data) {
      fileCache[fileId] = data;
      return data;
    });
  }

  window.HogarAPI = {
    ALL_MODULES: ALL_MODULES,
    getSession: getSession,
    saveSession: saveSession,
    clearSession: clearSession,
    isDemoMode: isDemoMode,
    isConfigured: isConfigured,
    parseJwtExp: parseJwtExp,
    loginWithGoogle: loginWithGoogle,
    logoutSession: logoutSession,
    apiCall: apiCall,
    getFileCached: getFileCached
  };
})();
