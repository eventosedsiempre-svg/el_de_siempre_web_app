const test   = require('node:test');
const assert = require('node:assert/strict');
const { proximoViernes, fechaEntregaTexto, validarDatosCliente, cantidadTexto } = require('../js/carrito.js');

const dia = (y, m, d) => new Date(y, m - 1, d, 15, 0);
const iso = f => `${f.getFullYear()}-${f.getMonth() + 1}-${f.getDate()}`;

test('de lunes a jueves entrega el viernes de esa semana', () => {
  assert.equal(iso(proximoViernes(dia(2026, 12, 14))), '2026-12-18'); // lunes
  assert.equal(iso(proximoViernes(dia(2026, 12, 17))), '2026-12-18'); // jueves
});

test('viernes, sábado y domingo pasan al viernes siguiente', () => {
  assert.equal(iso(proximoViernes(dia(2026, 12, 18))), '2026-12-25');
  assert.equal(iso(proximoViernes(dia(2026, 12, 19))), '2026-12-25');
  assert.equal(iso(proximoViernes(dia(2026, 12, 20))), '2026-12-25');
});

test('cruza de mes y de año', () => {
  assert.equal(iso(proximoViernes(dia(2026, 12, 31))), '2027-1-1');
  assert.equal(fechaEntregaTexto(new Date(2027, 0, 1)), 'viernes 01/01');
});

test('validar datos: todo bien', () => {
  assert.deepEqual(validarDatosCliente({ nombre: 'Ana', apellido: 'Paz', email: 'ana@mail.com', telefono: '+54 11 3311-1207' }), {});
});

test('validar datos: faltantes y formatos', () => {
  const e = validarDatosCliente({ nombre: ' ', apellido: '', email: 'ana@mail', telefono: '123' });
  assert.deepEqual(Object.keys(e).sort(), ['apellido', 'email', 'nombre', 'telefono']);
  assert.match(validarDatosCliente({ nombre: 'a', apellido: 'b', email: '', telefono: '' }).telefono, /celular/);
});

test('cantidad en singular y plural', () => {
  assert.equal(cantidadTexto(1, 'producto', 'productos'), '1 producto');
  assert.equal(cantidadTexto(3, 'producto', 'productos'), '3 productos');
});
