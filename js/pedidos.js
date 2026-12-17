// ============================================================
// PEDIDOS — funciones de ayuda sin pantalla (se prueban con `npm test`)
// ============================================================

// Estados en el orden en que avanza un pedido
const ORDER_STATUSES = ['Recibido', 'En preparación', 'En camino', 'Entregado', 'Cancelado', 'Cancelado por el cliente'];

// Lo pone la web cuando el cliente cancela solo (supabase/cancelaciones.sql). "Cancelado" queda para cuando cancela el negocio.
const CANCELADO_CLIENTE = 'Cancelado por el cliente';

// En qué estados el cliente puede cancelar: recién hecho o en preparación. "En camino", "Entregado" y los
// cancelados no. Tiene que coincidir con estados_cancelables() en supabase/cancelaciones.sql, que es la que manda.
const ESTADOS_CANCELABLES = ['Recibido', 'En preparación'];

// Opciones que ve el cliente al cancelar (se guardan en motivo_cancelacion y salen en el detalle del panel)
const MOTIVOS_CANCELACION = [
  'Me equivoqué al armar el pedido',
  'Quiero cambiar productos o cantidades',
  'No voy a estar para recibirlo o retirarlo',
  'Ya no lo necesito',
  'Otro motivo',
];

function puedeCancelar(status) {
  return ESTADOS_CANCELABLES.includes(status);
}

// Solo los pedidos nuevos (hechos desde que existe la cancelación) traen clave: los viejos que quedaron
// en "Recibido" aunque ya se entregaron no muestran el botón.
function pedidoCancelable(o) {
  return !!o && !!o.clave_cliente && puedeCancelar(o.status);
}

function esCancelado(status) {
  return status === 'Cancelado' || status === CANCELADO_CLIENTE;
}

// Los pedidos viejos guardaron "Pendiente": se muestran como "Recibido" sin tocar el dato
function statusLabel(status) {
  if (!status || status === 'Pendiente') return 'Recibido';
  return status;
}

function statusClass(status) {
  const s = statusLabel(status);
  if (s === 'Entregado') return 'status-delivered';
  if (s === 'En camino' || s === 'En preparación') return 'status-processing';
  if (s === CANCELADO_CLIENTE) return 'status-cancelled-client';
  if (s === 'Cancelado') return 'status-cancelled';
  return 'status-pending';
}

// Devuelve [{ id, name, qty, price, precio_original, promo }]. Los pedidos nuevos traen items_detalle con id y precio
// (desde la tanda 3 también el precio sin promo y el texto de la promo, si tuvo);
// los viejos solo tienen el texto "Pizza Muzzarella x2, Tarta Zapallo x1" (id y precio quedan en null).
function parseOrderItems(order) {
  if (Array.isArray(order?.items_detalle) && order.items_detalle.length) {
    return order.items_detalle.map(i => ({
      id:    i.id ?? null,
      name:  i.name || '',
      qty:   Number(i.qty) || 1,
      price: i.price == null ? null : Number(i.price),
      precio_original: i.precio_original == null ? null : Number(i.precio_original),
      promo: i.promo || null,
      ...(Array.isArray(i.gustos) && i.gustos.length ? { gustos: i.gustos.map(g => ({ id: g.id ?? null, name: g.name || '', qty: Number(g.qty) || 0 })) } : {}),
    }));
  }
  return String(order?.items || '').split(',').map(s => s.trim()).filter(Boolean).map(item => {
    const match = item.match(/^(.+?)\s+x(\d+)$/);
    return { id: null, name: match ? match[1] : item, qty: match ? Number(match[2]) : 1, price: null, precio_original: null, promo: null };
  });
}

// Para "Repetir pedido": busca cada producto entre los activos de hoy (por id, o por nombre en los pedidos viejos).
// Devuelve { toAdd: [{ id, qty, gustos? }], skipped: [nombres que ya no están] }. El precio lo pone el carrito (precio actual).
// Los packs armados traen sus gustos: se suman solo si coinciden los mismos gustos (el carrito los vuelve a revisar).
function buildRepeatItems(orderItems, activeProducts) {
  const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  const toAdd = [];
  const skipped = [];
  orderItems.forEach(item => {
    const p = item.id != null
      ? activeProducts.find(x => x.id === item.id)
      : activeProducts.find(x => norm(x.name) === norm(item.name));
    if (!p) { skipped.push(item.name); return; }
    const gustos = Array.isArray(item.gustos) && item.gustos.length ? item.gustos : null;
    const mismo  = x => x.id === p.id && JSON.stringify(x.gustos || null) === JSON.stringify(gustos);
    const ex = toAdd.find(mismo);
    if (ex) ex.qty += item.qty;
    else toAdd.push(gustos ? { id: p.id, qty: item.qty, gustos } : { id: p.id, qty: item.qty });
  });
  return { toAdd, skipped };
}

// "Av. del Libertador 1234" → { calle: 'Av. del Libertador', numero: '1234' } (para la dirección vieja del perfil)
function splitStreetNumber(street) {
  const s = String(street || '').trim();
  const match = s.match(/^(.*\D)\s+(\d+[a-zA-Z]?)$/);
  return match ? { calle: match[1].trim(), numero: match[2] } : { calle: s, numero: '' };
}

// Texto de la dirección como se guarda en el pedido: "Calle 123 - 3B - Localidad (Ref: portón negro)"
function formatAddress(a) {
  if (!a) return '';
  const base = [[a.calle, a.numero].filter(Boolean).join(' '), a.piso_depto, a.localidad].map(x => (x || '').trim()).filter(Boolean).join(' - ');
  return a.referencia && a.referencia.trim() ? `${base} (Ref: ${a.referencia.trim()})` : base;
}

function sameAddress(a, b) {
  const norm = x => String(x || '').trim().toLowerCase();
  return ['calle', 'numero', 'piso_depto', 'localidad'].every(k => norm(a[k]) === norm(b[k]));
}

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

if (typeof module !== 'undefined') {
  module.exports = { ORDER_STATUSES, CANCELADO_CLIENTE, ESTADOS_CANCELABLES, MOTIVOS_CANCELACION, puedeCancelar, pedidoCancelable, esCancelado, statusLabel, statusClass, parseOrderItems, buildRepeatItems, splitStreetNumber, formatAddress, sameAddress, escapeHtml };
}
