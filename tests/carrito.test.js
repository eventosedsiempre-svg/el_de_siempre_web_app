const test   = require('node:test');
const assert = require('node:assert/strict');
const { mensajeWhatsappPedido, cartKey, gustosTexto, gustosDisponibles, validarGustos, serializeCart, restoreCart, envioGratisInfo } = require('../js/carrito.js');
const { parseOrderItems, buildRepeatItems } = require('../js/pedidos.js');

const pack = { id: 3, name: '10 pizzas a elección', price: 106250, cat: 'PROMOCIONES', armar: { cantidad: 10, cat: 'PIZZAS' } };
const activos = [
  pack,
  { id: 4,  name: 'Pizza Muzzarella', price: 11000, cat: 'PIZZAS' },
  { id: 8,  name: 'Pizza Provolone',  price: 12500, cat: 'PIZZAS' },
  { id: 22, name: 'Tarta Jamón y queso', price: 11385, cat: 'TARTAS' },
  { id: 27, name: 'Pizza Muzzarella SIN TACC', price: 12000, cat: 'SIN TACC' },
];

test('los gustos del pack son las pizzas activas (no sin TACC ni tartas)', () => {
  assert.deepEqual(gustosDisponibles(pack, activos).map(p => p.id), [4, 8]);
});

test('un pack se valida solo con exactamente 10 pizzas de gustos permitidos', () => {
  assert.equal(validarGustos(pack, [{ id: 4, qty: 4 }, { id: 8, qty: 6 }], activos).ok, true);
  assert.equal(validarGustos(pack, [{ id: 4, qty: 4 }, { id: 8, qty: 5 }], activos).faltan, 1);
  assert.equal(validarGustos(pack, [{ id: 4, qty: 11 }], activos).ok, false);
  assert.equal(validarGustos(pack, [{ id: 22, qty: 10 }], activos).ok, false, 'una tarta no es un gusto del pack');
  assert.equal(validarGustos(pack, null, activos).ok, false);
});

test('la clave del carrito no depende del orden de los gustos', () => {
  assert.equal(cartKey(3, [{ id: 8, qty: 6 }, { id: 4, qty: 4 }]), cartKey(3, [{ id: 4, qty: 4 }, { id: 8, qty: 6 }]));
  assert.notEqual(cartKey(3, [{ id: 4, qty: 10 }]), cartKey(3, [{ id: 4, qty: 4 }, { id: 8, qty: 6 }]));
  assert.equal(cartKey(4), '4');
});

test('texto de los gustos sin repetir "Pizza"', () => {
  assert.equal(gustosTexto([{ name: 'Pizza Muzzarella', qty: 4 }, { name: 'Pizza Provolone', qty: 6 }]), 'Muzzarella x4, Provolone x6');
});

test('el carrito guardado vuelve con los precios de hoy y saltea lo que ya no está', () => {
  const guardado = serializeCart([
    { id: 4, qty: 2, price: 9999 },
    { id: 3, qty: 1, gustos: [{ id: 4, name: 'Pizza Muzzarella', qty: 10 }] },
    { id: 28, qty: 1 },
  ]);
  const { cart, skipped } = restoreCart(guardado, activos);
  assert.deepEqual(cart.map(i => [i.key, i.qty, i.price]), [['4', 2, 11000], ['3|4:10', 1, 106250]]);
  assert.deepEqual(cart[1].gustos, [{ id: 4, name: 'Pizza Muzzarella', qty: 10 }]);
  assert.deepEqual(skipped, ['28']);
});

test('un pack guardado sin gustos completos no vuelve al carrito', () => {
  const { cart, skipped } = restoreCart([{ id: 3, qty: 1 }], activos);
  assert.deepEqual(cart, []);
  assert.deepEqual(skipped, ['10 pizzas a elección']);
});

test('repetir un pedido con pack trae los gustos', () => {
  const items = parseOrderItems({ items_detalle: [
    { id: 3, name: '10 pizzas a elección', qty: 1, price: 106250, gustos: [{ id: 4, name: 'Pizza Muzzarella', qty: 4 }, { id: 8, name: 'Pizza Provolone', qty: 6 }] },
    { id: 4, name: 'Pizza Muzzarella', qty: 2, price: 11000 },
  ] });
  const { toAdd } = buildRepeatItems(items, activos);
  assert.equal(toAdd.length, 2);
  assert.equal(validarGustos(pack, toAdd[0].gustos, activos).ok, true);
  assert.deepEqual(toAdd[1], { id: 4, qty: 2 });
});

test('barra de envío gratis', () => {
  assert.deepEqual(envioGratisInfo(100000, 150000), { gratis: false, falta: 50000, pct: 67 });
  assert.deepEqual(envioGratisInfo(150000, 150000), { gratis: true, falta: 0, pct: 100 });
  assert.deepEqual(envioGratisInfo(0, 150000), { gratis: false, falta: 150000, pct: 0 });
});

test('mensaje de WhatsApp con el detalle del pack', () => {
  const items = [
    { name: '10 pizzas a elección', qty: 1, gustos: [{ id: 4, name: 'Pizza Muzzarella', qty: 4 }, { id: 8, name: 'Pizza Provolone', qty: 6 }] },
    { name: 'Muzzarella x10', qty: 1 },
  ];
  const m = mensajeWhatsappPedido('#EDS-12345', 199750, 'Retiro en Rincón de Milberg', items);
  assert.equal(m.split('\n')[0], 'Hola! Confirmé mi pedido #EDS-12345 por $' + (199750).toLocaleString('es-AR') + ' (Retiro en Rincón de Milberg).');
  assert.deepEqual(m.split('\n').slice(1), ['Mi pedido:', '- 10 pizzas a elección x1: Muzzarella x4, Provolone x6', '- Muzzarella x10 x1', '¡Gracias!']);
});
