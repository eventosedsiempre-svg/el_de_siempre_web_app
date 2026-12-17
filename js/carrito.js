// ============================================================
// CARRITO — funciones de ayuda sin pantalla (se prueban con `npm test`)
// Packs para armar, carrito guardado en el navegador y barra de envío gratis.
// ============================================================

// Clave de cada línea del carrito. Un pack armado lleva sus gustos en la clave,
// así dos packs con los mismos gustos se suman y con gustos distintos quedan separados.
function cartKey(id, gustos) {
  if (!Array.isArray(gustos) || !gustos.length) return String(id);
  const partes = gustos
    .filter(g => Number(g.qty) > 0)
    .map(g => `${g.id}:${Number(g.qty)}`)
    .sort();
  return `${id}|${partes.join(',')}`;
}

// "Pizza Muzzarella" → "Muzzarella" (en la lista de gustos no hace falta repetir "Pizza")
function nombreGusto(nombre) {
  return String(nombre || '').replace(/^Pizza\s+/i, '').trim();
}

// [{ name: 'Pizza Muzzarella', qty: 4 }, ...] → "Muzzarella x4, Provolone x6"
function gustosTexto(gustos) {
  if (!Array.isArray(gustos) || !gustos.length) return '';
  return gustos.filter(g => Number(g.qty) > 0).map(g => `${nombreGusto(g.name)} x${Number(g.qty)}`).join(', ');
}

// Gustos que se pueden elegir para un pack: los productos activos de la categoría que indica product.armar
function gustosDisponibles(product, activeProducts) {
  if (!product || !product.armar) return [];
  return activeProducts.filter(p => p.cat === product.armar.cat && !p.armar);
}

// Revisa una elección de gustos. Devuelve { ok, total, faltan, gustos } con gustos limpios
// (solo los que existen hoy, con cantidad > 0 y el nombre actual del producto).
function validarGustos(product, gustos, activeProducts) {
  const cantidad   = product?.armar?.cantidad || 0;
  const permitidos = gustosDisponibles(product, activeProducts);
  const limpios    = [];
  let invalido     = false;
  (Array.isArray(gustos) ? gustos : []).forEach(g => {
    const qty = Math.floor(Number(g.qty) || 0);
    if (qty <= 0) return;
    const p = g.id != null
      ? permitidos.find(x => x.id === Number(g.id))
      : permitidos.find(x => nombreGusto(x.name).toLowerCase() === nombreGusto(g.name).toLowerCase());
    if (!p) { invalido = true; return; }
    const ex = limpios.find(x => x.id === p.id);
    if (ex) ex.qty += qty;
    else limpios.push({ id: p.id, name: p.name, qty });
  });
  const total = limpios.reduce((a, g) => a + g.qty, 0);
  return { ok: !invalido && cantidad > 0 && total === cantidad, total, faltan: cantidad - total, gustos: limpios };
}

// Lo que se guarda en el navegador: solo id, cantidad y gustos (el precio se toma de nuevo al volver)
function serializeCart(cart) {
  return cart.map(i => {
    const linea = { id: i.id, qty: i.qty };
    if (Array.isArray(i.gustos) && i.gustos.length) linea.gustos = i.gustos.map(g => ({ id: g.id, qty: g.qty }));
    return linea;
  });
}

// Arma el carrito a partir de lo guardado, con los productos y precios de hoy.
// Devuelve { cart, skipped } donde skipped son los nombres (o ids) que ya no se pueden agregar.
function restoreCart(saved, activeProducts) {
  const cart    = [];
  const skipped = [];
  (Array.isArray(saved) ? saved : []).forEach(linea => {
    const p   = activeProducts.find(x => x.id === Number(linea?.id));
    const qty = Math.floor(Number(linea?.qty) || 0);
    if (!p || qty <= 0) { skipped.push(p ? p.name : String(linea?.id ?? '')); return; }
    let gustos = null;
    if (p.armar) {
      const v = validarGustos(p, linea.gustos, activeProducts);
      if (!v.ok) { skipped.push(p.name); return; }
      gustos = v.gustos;
    }
    const key = cartKey(p.id, gustos);
    const ex  = cart.find(x => x.key === key);
    if (ex) ex.qty += qty;
    else cart.push({ ...p, key, qty, ...(gustos ? { gustos } : {}) });
  });
  return { cart, skipped };
}

// Barra de envío gratis: cuánto falta y qué porcentaje del mínimo ya se alcanzó
function envioGratisInfo(totalSinEnvio, minimo) {
  const total = Math.max(0, Number(totalSinEnvio) || 0);
  if (!minimo || minimo <= 0) return { gratis: true, falta: 0, pct: 100 };
  const falta = Math.max(0, minimo - total);
  return { gratis: falta === 0, falta, pct: Math.min(100, Math.round((total / minimo) * 100)) };
}

// Mensaje que el cliente manda por WhatsApp al confirmar: número, total, zona y qué pidió (con los gustos del pack)
function mensajeWhatsappPedido(num, total, zona, items) {
  const lineas = (items || []).map(i => {
    const gustos = gustosTexto(i.gustos);
    return '- ' + i.name + ' x' + i.qty + (gustos ? ': ' + gustos : '');
  });
  return 'Hola! Confirmé mi pedido ' + num + ' por $' + Number(total).toLocaleString('es-AR') + ' (' + zona + ').' +
    (lineas.length ? '\nMi pedido:\n' + lineas.join('\n') : '') + '\n¡Gracias!';
}

// Viernes de entrega para un pedido hecho en `fecha`: de lunes a jueves, el viernes de esa semana;
// viernes, sábado o domingo, el viernes siguiente. (Hora de corte: a definir.)
function proximoViernes(fecha) {
  const d = new Date(fecha.getFullYear(), fecha.getMonth(), fecha.getDate());
  const dia = d.getDay(); // 0 domingo … 5 viernes … 6 sábado
  let suma = (5 - dia + 7) % 7;
  if (dia === 5 || dia === 6 || dia === 0) suma = suma === 0 ? 7 : suma;
  d.setDate(d.getDate() + suma);
  return d;
}

// "viernes 19/12"
function fechaEntregaTexto(fecha) {
  const dd = String(fecha.getDate()).padStart(2, '0');
  const mm = String(fecha.getMonth() + 1).padStart(2, '0');
  return `viernes ${dd}/${mm}`;
}

// Revisa los datos del paso "Datos" del checkout. Devuelve { campo: 'mensaje' } con lo que falta.
function validarDatosCliente({ nombre, apellido, email, telefono } = {}) {
  const errores = {};
  if (!String(nombre || '').trim())   errores.nombre   = 'Ingresá tu nombre';
  if (!String(apellido || '').trim()) errores.apellido = 'Ingresá tu apellido';
  const mail = String(email || '').trim();
  if (!mail) errores.email = 'Ingresá tu email';
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(mail)) errores.email = 'Revisá el email, parece incompleto';
  const digitos = String(telefono || '').replace(/\D/g, '');
  if (!digitos) errores.telefono = 'Ingresá tu celular, te escribimos por WhatsApp';
  else if (digitos.length < 8 || digitos.length > 15) errores.telefono = 'Revisá el número de celular';
  return errores;
}

// "1 producto" / "5 productos"
function cantidadTexto(n, singular, plural) {
  return `${n} ${n === 1 ? singular : plural}`;
}

if (typeof module !== 'undefined') {
  module.exports = { mensajeWhatsappPedido, cartKey, nombreGusto, gustosTexto, gustosDisponibles, validarGustos, serializeCart, restoreCart, envioGratisInfo, proximoViernes, fechaEntregaTexto, validarDatosCliente, cantidadTexto };
}
