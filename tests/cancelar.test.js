const test   = require('node:test');
const assert = require('node:assert/strict');
const fs     = require('node:fs');
const { ORDER_STATUSES, CANCELADO_CLIENTE, ESTADOS_CANCELABLES, puedeCancelar, esCancelado, statusLabel, statusClass } = require('../js/pedidos.js');

test('el cliente puede cancelar hasta antes de Entregado', () => {
  ['Pendiente', 'Recibido', 'En preparación', 'En camino', null].forEach(s => assert.equal(puedeCancelar(s), true, String(s)));
  ['Entregado', 'Cancelado', CANCELADO_CLIENTE].forEach(s => assert.equal(puedeCancelar(s), false, s));
});

test('"Cancelado por el cliente" es un estado propio en el panel', () => {
  assert.ok(ORDER_STATUSES.includes(CANCELADO_CLIENTE));
  assert.equal(statusLabel(CANCELADO_CLIENTE), CANCELADO_CLIENTE);
  assert.equal(statusClass(CANCELADO_CLIENTE), 'status-cancelled-client');
  assert.equal(statusClass('Cancelado'), 'status-cancelled');
  assert.equal(esCancelado(CANCELADO_CLIENTE), true);
  assert.equal(esCancelado('Cancelado'), true);
  assert.equal(esCancelado('Recibido'), false);
});

test('la lista de estados cancelables es la misma en la web y en la base', () => {
  const sql = fs.readFileSync(__dirname + '/../supabase/cancelaciones.sql', 'utf8');
  const m = sql.match(/select array\[([^\]]+)\]/);
  assert.ok(m, 'no encontré estados_cancelables() en el SQL');
  const enSql = m[1].split(',').map(x => x.trim().replace(/^'|'$/g, ''));
  assert.deepEqual(enSql, ESTADOS_CANCELABLES);
});

test('un pedido cancelado por el cliente no descuenta stock', () => {
  const src = fs.readFileSync(__dirname + '/../apps-script/stock-pedidos.js', 'utf8');
  assert.match(src, /const ESTADO_ENTREGADO = 'Entregado';/);
  assert.match(src, /p\.estado === ESTADO_ENTREGADO/);
});

test('hay motivos de cancelación y el último es "Otro motivo"', () => {
  const { MOTIVOS_CANCELACION } = require('../js/pedidos.js');
  assert.ok(MOTIVOS_CANCELACION.length >= 3);
  assert.equal(MOTIVOS_CANCELACION.at(-1), 'Otro motivo');
});
