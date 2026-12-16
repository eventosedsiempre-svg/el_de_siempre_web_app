const test   = require('node:test');
const assert = require('node:assert/strict');
const { saborDe, diaMes, filasStock, pendientes } = require('../apps-script/stock-pedidos.js');

test('sabores de MOV STOCK con los nombres de js/data.js', () => {
  const esperado = {
    'Pizza Muzzarella': 'Muzza', 'Pizza Jamón cocido': 'Cocido', 'Pizza Fugazzeta': 'Fuga',
    'Pizza Cebolla caramelizada': 'Cebo', 'Pizza Provolone': 'Provo', 'Pizza Jamón y morrón': 'Morrón',
    'Pizza 4 quesos': '4Q', 'Pizza Cebolla y queso brie': 'Brie', 'Pizza Cebolla y roquefort': 'Roque',
    'Pizza Champignon y parmesano': 'Champi',
  };
  for (const [nombre, sabor] of Object.entries(esperado)) assert.deepEqual(saborDe(nombre), { sabor, pizzas: 1 }, nombre);
  assert.deepEqual(saborDe('Muzzarella x5'), { sabor: 'Muzza', pizzas: 5 });
  assert.deepEqual(saborDe('Muzzarella x10'), { sabor: 'Muzza', pizzas: 10 });
  assert.deepEqual(saborDe('10 pizzas a elección'), { sabor: 'A definir', pizzas: 10 });
});

test('lo que no va al stock de pizzas', () => {
  ['Pizza Muzzarella SIN TACC', 'Empanadas Capresse', 'Tarta Zapallo', 'Milanesas de Peceto 500g', '', null]
    .forEach(n => assert.equal(saborDe(n), null, String(n)));
});

test('referencia con día/mes como en MOV STOCK', () => {
  assert.equal(diaMes('2026-12-11'), '11/12');
  assert.equal(diaMes('2026-12-05'), '5/12');
});

test('pedido de Miguel Querol: Muzzarella x5 → una salida de 5', () => {
  const p = { id: '#EDS-36518', fecha: '2026-12-11', cliente: 'Miguel Querol', estado: 'Entregado',
    items_detalle: [{ name: 'Muzzarella x5', qty: 1, price: 49500 }] };
  assert.deepEqual(filasStock(p, '16/12/2026'),
    [['16/12/2026', 'Pedido semanal', 'Muzza', -5, 'MIGUEL QUEROL 11/12', 'Web', 'Pedido web #EDS-36518']]);
});

test('suma por sabor, saltea empanadas y SIN TACC, marca los packs a elección', () => {
  const p = { id: '#EDS-1', fecha: '2026-12-06', cliente: 'Alexia Fourcade', estado: 'Entregado',
    items: 'Pizza Muzzarella x2, Muzzarella x5 x1, Pizza Provolone x2, Empanadas Capresse x1, Pizza Muzzarella SIN TACC x1, 10 pizzas a elección x1' };
  const filas = filasStock(p, '16/12/2026');
  assert.deepEqual(filas.map(f => [f[2], f[3]]), [['Muzza', -7], ['Provo', -2], ['A definir', -10]]);
  assert.match(filas[0][6], /Pizza Muzzarella x2, Muzzarella x5 x1/);
  assert.match(filas[2][6], /cambiar el sabor/);
});

test('solo Entregado y una sola vez', () => {
  const pedidos = [{ id: '#A', estado: 'Entregado' }, { id: '#B', estado: 'Recibido' }, { id: '#C', estado: 'Entregado' }];
  assert.deepEqual(pendientes(pedidos, new Set(['#C'])).map(p => p.id), ['#A']);
});

test('pack de 10 armado: descuenta por gusto con items_detalle[].gustos', () => {
  const p = { id: '#EDS-2', fecha: '2026-12-16', cliente: 'Ana', estado: 'Entregado',
    items_detalle: [
      { name: '10 pizzas a elección', qty: 2, gustos: [{ id: 4, name: 'Pizza Muzzarella', qty: 6 }, { id: 10, name: 'Pizza 4 quesos', qty: 4 }] },
      { name: 'Pizza Muzzarella', qty: 1 },
    ] };
  const filas = filasStock(p, '16/12/2026');
  assert.deepEqual(filas.map(f => [f[2], f[3]]), [['Muzza', -13], ['4Q', -8]]);
  assert.ok(filas.every(f => !/cambiar el sabor/.test(f[6])));
});
