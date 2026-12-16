// ============================================================
// STOCK DE PIZZAS — Apps Script de la planilla "CONGELADOS EDS"
// Cuando un pedido de la web pasa a "Entregado" en el panel de admin, carga en MOV STOCK
// una fila de salida por sabor (Tipo "Pedido semanal", así la cuenta STOCK AL DIA).
// - La web avisa al instante (STOCK_WEBHOOK_URL en js/config.js) y además corre solo cada 15 minutos,
//   por si el aviso no llega.
// - Cada pedido se descuenta una sola vez: los ya descontados quedan en la hoja PEDIDOS WEB DESCONTADOS.
// Se pega en CONGELADOS EDS: Extensiones → Apps Script (pasos en docs/STOCK-PEDIDOS.md).
// ============================================================

// Lo mismo que js/config.js (es público). La clave secreta va en Propiedades del script → CLAVE_PLANILLA
// (la misma clave que usa la planilla de pedidos, sale de supabase/planilla.sql).
const SUPABASE_URL      = 'https://sinmjypgphftnewshvnh.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InNpbm1qeXBncGhmdG5ld3Nodm5oIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODAxMjc5NzEsImV4cCI6MjA5NTcwMzk3MX0.3AJCTfTCOWkjodQo0fRn_-7KiRLnDftcy9pq0OA5q84';

const LEER_DESDE      = '2026-06-01';
const ESTADO_ENTREGADO = 'Entregado';
const HOJA_MOV        = 'MOV STOCK';
const HOJA_CONTROL    = 'PEDIDOS WEB DESCONTADOS';
const TIPO            = 'Pedido semanal';   // STOCK AL DIA suma "Pedido semanal" + "Pedido mayorista"
const CARGADO_POR     = 'Web';
const SABOR_A_DEFINIR = 'A definir';        // pack "a elección" de pedidos viejos, que no guardaban los gustos

// ===== CÁLCULOS (sin tocar la planilla, se prueban en tests/stock.test.js) =====

// Nombre de producto de js/data.js → sabor de MOV STOCK. null = no es pizza del stock
// (empanadas, tartas, milanesas y SIN TACC, que no van al stock).
const SABORES = [
  [/sin tacc/i,              null],
  [/jam[oó]n y morr[oó]n/i,  'Morrón'],
  [/jam[oó]n cocido/i,       'Cocido'],
  [/fugazzeta/i,             'Fuga'],
  [/brie/i,                  'Brie'],
  [/roquefort/i,             'Roque'],
  [/cebolla caramelizada/i,  'Cebo'],
  [/provolone/i,             'Provo'],
  [/4 quesos/i,              '4Q'],
  [/champi/i,                'Champi'],
  [/muzzarella/i,            'Muzza'],
];

// Devuelve { sabor, pizzas } o null. "Muzzarella x10" → Muzza x10; "10 pizzas a elección" → A definir x10
function saborDe(nombre) {
  const n = String(nombre || '').trim();
  if (!/^(pizza |muzzarella x\d+$|\d+ pizzas)/i.test(n)) return null;
  const pack = n.match(/ x(\d+)$/) || n.match(/^(\d+) pizzas/i);
  const pizzas = pack ? Number(pack[1]) : 1;
  if (/^\d+ pizzas/i.test(n)) return { sabor: SABOR_A_DEFINIR, pizzas };
  for (const [re, sabor] of SABORES) if (re.test(n)) return sabor ? { sabor, pizzas } : null;
  return null;
}

// Los pedidos nuevos traen items_detalle; los viejos solo el texto "Pizza Muzzarella x2, ..."
function itemsDePedido(p) {
  if (Array.isArray(p.items_detalle) && p.items_detalle.length) {
    return p.items_detalle.map(i => ({ nombre: i.name, cantidad: Number(i.qty) || 1,
      ...(Array.isArray(i.gustos) && i.gustos.length ? { gustos: i.gustos } : {}) }));
  }
  return String(p.items || '').split(', ').filter(Boolean).map(t => {
    const m = t.match(/^(.*) x(\d+)$/);
    return m ? { nombre: m[1], cantidad: Number(m[2]) } : { nombre: t, cantidad: 1 };
  });
}

// '2026-12-11' → '11/12' (como en Referencia: "SUSANA RIZZARO 14/11")
function diaMes(fecha) {
  const [, m, d] = String(fecha).split('-').map(Number);
  return d + '/' + String(m).padStart(2, '0');
}

// Filas de MOV STOCK (A:G) para un pedido, una por sabor. hoy = texto 'dd/mm/aaaa'
function filasStock(p, hoy) {
  const porSabor = new Map(), detalle = new Map();
  const sumar = (sabor, pizzas, texto) => {
    porSabor.set(sabor, (porSabor.get(sabor) || 0) + pizzas);
    detalle.set(sabor, (detalle.get(sabor) || []).concat(texto));
  };
  itemsDePedido(p).forEach(i => {
    // Pack armado: los gustos elegidos vienen en items_detalle[].gustos ({ name, qty } por pack)
    if (i.gustos) {
      i.gustos.forEach(g => {
        const s = saborDe(g.name);
        if (s) sumar(s.sabor, s.pizzas * (Number(g.qty) || 0) * i.cantidad, i.nombre + ': ' + g.name + ' x' + g.qty);
      });
      return;
    }
    const s = saborDe(i.nombre);
    if (s) sumar(s.sabor, s.pizzas * i.cantidad, i.nombre + ' x' + i.cantidad);
  });
  const referencia = (String(p.cliente || 'Cliente web').trim().toUpperCase() + ' ' + diaMes(p.fecha)).trim();
  return [...porSabor].map(([sabor, pizzas]) => [
    hoy, TIPO, sabor, -pizzas, referencia, CARGADO_POR,
    'Pedido web ' + p.id + (sabor === SABOR_A_DEFINIR ? ' — el pedido no trae los gustos: cambiar el sabor' : '')
      + (detalle.get(sabor).length > 1 || sabor === SABOR_A_DEFINIR ? ' (' + detalle.get(sabor).join(', ') + ')' : ''),
  ]);
}

// Pedidos entregados que todavía no se descontaron
function pendientes(pedidos, yaDescontados) {
  return pedidos.filter(p => p.estado === ESTADO_ENTREGADO && !yaDescontados.has(String(p.id)));
}

// ===== PLANILLA =====
function onOpen() {
  SpreadsheetApp.getUi().createMenu('El de Siempre')
    .addItem('Descontar pedidos entregados ahora', 'descontarEntregados')
    .addToUi();
}

// Correr UNA vez a mano: crea la hoja de control, marca como ya contados los pedidos que hoy figuran
// Entregado (para no descontar dos veces lo que ya se cargó a mano) y programa la revisión cada 15 minutos.
function instalar() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'descontarEntregados')
    .forEach(t => ScriptApp.deleteTrigger(t));
  const control = hojaControl();
  const ya = idsDescontados(control);
  const hoy = hoyTexto();
  const base = traerPedidos().filter(p => p.estado === ESTADO_ENTREGADO && !ya.has(String(p.id)))
    .map(p => [p.id, p.cliente || '', p.fecha, hoy, 0, 'Ya estaba Entregado al activar: no se descuenta']);
  if (base.length) control.getRange(control.getLastRow() + 1, 1, base.length, base[0].length).setValues(base);
  ScriptApp.newTrigger('descontarEntregados').timeBased().everyMinutes(15).create();
}

// Lo llama la web al marcar Entregado (Implementar → Aplicación web). No recibe datos:
// solo dispara la revisión, que lee los pedidos de Supabase con la clave. Un aviso falso no carga nada.
function doGet() {
  descontarEntregados();
  return ContentService.createTextOutput('ok');
}

function descontarEntregados() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return;
  try {
    const ss      = SpreadsheetApp.getActiveSpreadsheet();
    // Sin la hoja de control todavía no se corrió instalar: no se descuenta nada,
    // porque se descontarían de nuevo todos los pedidos ya entregados.
    const control = ss.getSheetByName(HOJA_CONTROL);
    if (!control) throw new Error('Falta ejecutar instalar (ver docs/STOCK-PEDIDOS.md)');
    const nuevos  = pendientes(traerPedidos(), idsDescontados(control));
    if (!nuevos.length) return;
    const hoy = hoyTexto();
    const filas = [], marcas = [];
    nuevos.forEach(p => {
      const f = filasStock(p, hoy);
      filas.push(...f);
      marcas.push([p.id, p.cliente || '', p.fecha, hoy, f.reduce((a, r) => a - r[3], 0), f.length ? '' : 'Sin pizzas del stock']);
    });
    const mov = ss.getSheetByName(HOJA_MOV);
    if (filas.length) {
      const desde = ultimaFila(mov) + 1;
      mov.getRange(desde, 1, filas.length, filas[0].length).setValues(filas.map(f => [aFecha(f[0])].concat(f.slice(1))));
      mov.getRange(desde, 1, filas.length, 1).setNumberFormat('dd/mm/yyyy');
    }
    control.getRange(control.getLastRow() + 1, 1, marcas.length, marcas[0].length).setValues(marcas);
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
}

function traerPedidos() {
  const clave = PropertiesService.getScriptProperties().getProperty('CLAVE_PLANILLA');
  if (!clave) throw new Error('Falta la propiedad CLAVE_PLANILLA (ver docs/STOCK-PEDIDOS.md)');
  const res = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/pedidos_planilla', {
    method: 'post',
    contentType: 'application/json',
    headers: { apikey: SUPABASE_ANON_KEY, Authorization: 'Bearer ' + SUPABASE_ANON_KEY },
    payload: JSON.stringify({ p_clave: clave, p_desde: LEER_DESDE }),
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) throw new Error('Supabase respondió ' + res.getResponseCode() + ': ' + res.getContentText());
  return JSON.parse(res.getContentText());
}

function hojaControl() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let h = ss.getSheetByName(HOJA_CONTROL);
  if (!h) {
    h = ss.insertSheet(HOJA_CONTROL);
    h.getRange(1, 1, 1, 6).setValues([['Pedido', 'Cliente', 'Fecha pedido', 'Descontado el', 'Pizzas', 'Notas']]);
    h.setFrozenRows(1);
  }
  return h;
}

function idsDescontados(h) {
  if (h.getLastRow() < 2) return new Set();
  return new Set(h.getRange(2, 1, h.getLastRow() - 1, 1).getValues().map(f => String(f[0])));
}

// MOV STOCK tiene filas en blanco en el medio: se escribe después de la última con Fecha
function ultimaFila(h) {
  const col = h.getRange(1, 1, h.getLastRow() || 1, 1).getValues();
  for (let i = col.length - 1; i >= 0; i--) if (String(col[i][0]).trim()) return i + 1;
  return 1;
}

function hoyTexto() {
  return Utilities.formatDate(new Date(), 'America/Argentina/Buenos_Aires', 'dd/MM/yyyy');
}

function aFecha(t) { const [d, m, y] = t.split('/').map(Number); return new Date(y, m - 1, d); }

if (typeof module !== 'undefined') module.exports = { saborDe, itemsDePedido, diaMes, filasStock, pendientes };
