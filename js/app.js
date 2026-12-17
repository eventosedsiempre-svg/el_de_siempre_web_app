// ===== CATEGORÍAS =====
const CATS_DEF = [
  { name: 'PROMOCIONES', emoji: '🔥', label: 'Promos' },
  { name: 'PIZZAS',      emoji: '🍕', label: 'Pizzas' },
  { name: 'EMPANADAS',   emoji: '🥟', label: 'Empanadas' },
  { name: 'TARTAS',      emoji: '🥧', label: 'Tartas' },
  { name: 'SIN TACC',    emoji: '🌾', label: 'Sin TACC' },
  { name: 'MILANESAS',   emoji: '🥩', label: 'Milanesas' },
  { name: 'CATERING',    emoji: '🎉', label: 'Eventos' },
];

// ===== ESTADO GLOBAL =====
let sb;
let products = [];
let ZONES = {};
let COUPONS = {};
let cart = [];
let currentFilter = 'Todos';
let modalQtyVal = 1;
let selectedZoneKey = '';
let appliedCoupon = null;
let appliedCouponPromo = null;   // el cupón aplicado con sus reglas (del panel o de CUPONES en js/data.js)
let PROMOS = [];                 // promos automáticas y cupones anunciados (tabla promociones, ver supabase/promociones.sql)
let currentVideoSlot = 0;
let currentUser = null;
let myOrders = [];
let myAddresses = [];
let addressesAvailable = true;   // false si la tabla addresses todavía no existe en Supabase
let editingAddressId = null;
let selectedAddressId = null;    // dirección guardada elegida en el checkout (null = nueva)

let isAdmin = false;              // el usuario con sesión está en la tabla admins (ver supabase/seguridad.sql)
let packProduct = null;           // pack que se está armando en el modal (ver armar en js/data.js)
let packGustos = {};              // id del gusto → cantidad elegida en el pack

// El carrito y el último pedido se guardan en este navegador (no hace falta cuenta)
const CART_STORAGE_KEY = 'eds_carrito';
const LAST_ORDER_KEY   = 'eds_ultimo_pedido';
const CART_MAX_AGE_MS  = 30 * 24 * 60 * 60 * 1000;   // un carrito de hace más de 30 días se descarta

// ===== UTILIDADES =====
// TRANSICIÓN: mientras no se corra supabase/seguridad.sql, la base puede aceptar pedidos solo con la clave
// anónima. Estas funciones prueban primero con la sesión del usuario y, si falla, como antes.
// Una vez corrido el SQL se pueden simplificar a usar solo `sb`.
// Cliente de mentira para la vista de prueba: responde vacío a todo y no escribe nada
function clientePrueba() {
  const vacio = { data: [], error: null, count: 0 };
  const cadena = () => new Proxy(function () {}, {
    get: (_, k) => k === 'then' ? (ok => Promise.resolve(vacio).then(ok)) : cadena,
    apply: () => cadena(),
  });
  const authVacio = async () => ({ data: { session: null, user: null }, error: { message: 'Vista de prueba: las cuentas no funcionan acá' } });
  return {
    from: () => cadena(),
    rpc: async () => ({ data: false, error: null }),
    auth: {
      getSession: async () => ({ data: { session: null }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signInWithPassword: authVacio, signUp: authVacio, resetPasswordForEmail: authVacio, updateUser: authVacio,
      signOut: async () => ({ error: null }),
    },
  };
}

function anonFetch(path, opts = {}) {
  if (MODO_PRUEBA) return Promise.resolve(new Response(opts.method && opts.method !== 'GET' ? '' : '[]', { status: 200 }));
  return fetch(SUPABASE_URL + '/rest/v1/' + path, {
    ...opts,
    headers: { 'apikey': SUPABASE_ANON_KEY, 'Authorization': 'Bearer ' + SUPABASE_ANON_KEY, 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
}

async function insertOrder(order) {
  const { error } = await sb.from('orders').insert(order);
  if (!error) return null;
  console.warn('Insert con sesión falló, reintento con clave anónima:', error.message);
  const res = await anonFetch('orders', { method: 'POST', headers: { 'Prefer': 'return=minimal' }, body: JSON.stringify(order) });
  return res.ok ? null : (await res.text()) || 'Error al guardar';
}

async function selectOrders(query) {
  const build = q => Object.entries(query).reduce((acc, [k, v]) => acc.eq(k, v), q);
  const { data, error } = await build(sb.from('orders').select('*')).order('created_at', { ascending: false });
  if (!error && data?.length) return data;
  const qs = Object.entries(query).map(([k, v]) => k + '=eq.' + encodeURIComponent(v)).join('&');
  const old = await anonFetch('orders?' + qs + '&order=created_at.desc').then(r => r.ok ? r.json() : []).catch(() => []);
  return Array.isArray(old) ? old : [];
}

async function checkIsAdmin() {
  const { data, error } = await sb.rpc('is_admin');
  if (error) { console.warn('is_admin no disponible:', error.message); return null; }
  return data === true;
}

// ===== INICIALIZACIÓN =====
async function init() {
  // El link de "olvidé mi contraseña" vuelve con #...type=recovery (o #error=... si venció).
  // Lo leemos antes de crear el cliente porque Supabase limpia la URL al procesarlo.
  const urlHash      = new URLSearchParams(location.hash.slice(1));
  const isRecovery   = urlHash.get('type') === 'recovery';
  const recoveryFail = !!urlHash.get('error_code');

  if (MODO_PRUEBA) {
    document.body.classList.add('modo-prueba');
    const aviso = document.createElement('div');
    aviso.className = 'prueba-banner';
    aviso.innerHTML = 'Vista de prueba: los pedidos no se cargan · <a href="#cliente" onclick="verComoCliente();return false">Ver como cliente</a>';
    document.body.prepend(aviso);
    const robots = document.createElement('meta');
    robots.name = 'robots'; robots.content = 'noindex, nofollow';
    document.head.appendChild(robots);
  }
  sb = MODO_PRUEBA ? clientePrueba() : window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      storage: window.sessionStorage,
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: true,
    },
  });

  products = PRODUCTOS.filter(p => p.activo !== false);
  // Ocultar links a categorías que quedaron sin productos activos
  document.querySelectorAll('[data-cat]').forEach(el => {
    if (!catHasProducts(el.dataset.cat)) el.style.display = 'none';
  });
  ZONES    = ZONAS;
  COUPONS  = CUPONES;
  loadSavedCart();

  document.getElementById('loadingScreen').style.display = 'none';
  if (MODO_PRUEBA && location.hash === '#cliente') setTimeout(verComoCliente, 0);

  const sel = document.getElementById('zoneSelect');
  sel.innerHTML = '<option value="">Seleccioná tu zona de entrega...</option>';
  Object.entries(ZONES).forEach(([key, z]) => {
    const label = z.pickup ? z.name + ' — GRATIS' : z.name + ' — $' + z.cost.toLocaleString('es-AR');
    sel.innerHTML += `<option value="${key}">${label}</option>`;
  });

  const regSel = document.getElementById('regZone');
  regSel.innerHTML = '<option value="">Seleccioná tu zona...</option>';
  Object.entries(ZONES).forEach(([, z]) => {
    regSel.innerHTML += `<option value="${z.name}">${z.name}</option>`;
  });
  regSel.innerHTML += '<option value="Otra zona">Otra zona (especificar abajo)</option>';

  const promos = products.filter(p => p.cat === 'PROMOCIONES');
  if (promos.length) {
    document.getElementById('promoBar').innerHTML =
      '🔥 Promociones: ' + promos.map(p => `<span>${p.name} $${p.price.toLocaleString('es-AR')}</span>`).join('');
  }

  renderHomeCats();
  renderFeaturedProducts();
  renderZoneList();
  const year = document.getElementById('footerYear');
  if (year) year.textContent = new Date().getFullYear();
  ['ckName', 'ckLast', 'ckEmail', 'ckPhone'].forEach(id => document.getElementById(id)?.addEventListener('input', e => {
    e.target.classList.remove('input-error');
    const err = e.target.parentElement.querySelector('.field-error');
    if (err) err.textContent = '';
  }));
  renderShopCats();
  renderShopProducts(products);
  renderProductEditList();
  renderWeeklyChart();
  loadPromos();

  document.getElementById('regZone').addEventListener('change', function () {
    document.getElementById('otherZoneGroup').style.display = this.value === 'Otra zona' ? 'block' : 'none';
  });

  // Restaurar sesión al recargar
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (session?.user) await loadCurrentUser(session.user);
    if (isRecovery && session) showResetPage(false);
    else if (recoveryFail || isRecovery) showResetPage(true);
    if (isRecovery || recoveryFail) history.replaceState(null, '', location.pathname + location.search);
  } catch (e) {
    console.error('getSession error:', e);
  }

  // Escuchar cambios de auth en tiempo real
  sb.auth.onAuthStateChange(async (event, session) => {
    try {
      if (event === 'PASSWORD_RECOVERY') {
        showResetPage(false);
      } else if (event === 'SIGNED_IN' && session?.user) {
        await loadCurrentUser(session.user);
      } else if (event === 'SIGNED_OUT') {
        currentUser = null;
        isAdmin = false;
        resetNav();
      }
    } catch (e) {
      console.error('onAuthStateChange error:', e);
    }
  });
}

async function loadCurrentUser(authUser) {
  let { data: profile } = await sb.from('profiles').select('*').eq('id', authUser.id).single();
  if (!profile) {
    // El trigger no creó el perfil — lo creamos ahora
    const meta      = authUser.user_metadata || {};
    const fullName  = (meta.full_name || meta.name || '').trim();
    const nameParts = fullName.split(' ');
    const firstName = meta.name_given || nameParts[0] || authUser.email.split('@')[0];
    const lastName  = meta.name_family || nameParts.slice(1).join(' ') || meta.last || '';
    await sb.from('profiles').insert({
      id:    authUser.id,
      email: authUser.email,
      name:  firstName,
      last:  lastName,
      phone: meta.phone || '',
      zone:  meta.zone  || '',
    });
    const { data: created } = await sb.from('profiles').select('*').eq('id', authUser.id).single();
    profile = created;
  }
  currentUser = profile ? { ...profile, email: authUser.email } : { id: authUser.id, email: authUser.email, name: authUser.email.split('@')[0], last: '', phone: '', zone: '' };
  updateNavForUser();
  loadAddresses();
  isAdmin = (await checkIsAdmin()) === true;
}

// ===== PROMOCIONES =====
// Si la tabla todavía no existe en Supabase la tienda sigue igual, sin promos
async function loadPromos() {
  const { data, error } = await sb.from('promociones').select('*');
  if (error) { console.warn('promociones no disponible:', error.message); return; }
  PROMOS = data || [];
  refreshPromoViews();
}

// Vuelve a dibujar todo lo que muestra precios con promo
function refreshPromoViews() {
  renderPromoBanner();
  renderFeaturedProducts();
  filterProducts(document.getElementById('searchInput')?.value || '');
  updateCartUI();
}

function cartTotals() {
  return calcularCarrito(cart, PROMOS, appliedCouponPromo, argentinaHoy());
}

function money(n) { return '$' + Math.round(n).toLocaleString('es-AR'); }

// Cartel de la home: promos automáticas vigentes y cupones que el admin marcó para anunciar
function renderPromoBanner() {
  const section = document.getElementById('promoBannerSection');
  const hoy     = argentinaHoy();
  const activas = PROMOS.filter(p => promoVigente(p, hoy) && (!p.codigo || p.anunciar));
  section.style.display = activas.length ? 'block' : 'none';
  document.getElementById('promoBanner').innerHTML = activas.map(p => {
    const detalle = [
      p.codigo ? `Cupón <strong>${escapeHtml(p.codigo)}</strong>` : '',
      p.dias?.length ? 'Solo ' + textoDias(p.dias) : '',
      p.hasta ? 'Hasta el ' + fechaCorta(p.hasta).replace(/\/\d{4}$/, '') : '',
      Number(p.minimo) > 0 ? 'Comprando desde ' + money(p.minimo) : '',
    ].filter(Boolean).join(' · ');
    return `
      <div class="promo-banner-item" onclick="showPromoProducts('${p.id}')">
        <div class="promo-banner-title">🔥 ${escapeHtml(p.texto || p.nombre)}</div>
        ${detalle ? `<div class="promo-banner-detail">${detalle}</div>` : ''}
      </div>`;
  }).join('');
}

// Click en el cartel: muestra los productos de esa promo (o todo, si es para el pedido entero)
function showPromoProducts(id) {
  const p = PROMOS.find(x => x.id === id);
  if (!p) return;
  if (p.codigo) {
    document.getElementById('couponInput').value = p.codigo;
    showToast('🏷️ Usá el código ' + p.codigo + ' en el carrito', 4000);
  }
  showPage('shop');
  currentFilter = 'Todos';
  renderShopCats();
  document.getElementById('shopTitle').textContent = p.texto || p.nombre;
  renderShopProducts(p.aplica === 'pedido' ? products : products.filter(x => promoAplicaA(p, x)));
}

// Etiqueta PROMO y precio para catálogo y modal. Si la promo pide un mínimo de compra, se avisa en vez de tachar el precio.
function productPromoInfo(p) {
  const m = mejorPromoProducto(p, PROMOS, argentinaHoy());
  if (!m) return { badge: '', price: money(p.price) };
  const minimo = Number(m.promo.minimo) || 0;
  return {
    badge: `<span class="badge badge-eds-promo" title="${escapeHtml(m.promo.texto || m.promo.nombre)}">PROMO</span>`,
    price: minimo > 0
      ? `${money(p.price)} <span class="promo-min">${money(m.precio)} comprando desde ${money(minimo)}</span>`
      : `<s class="price-old">${money(p.price)}</s> <span class="price-promo">${money(m.precio)}</span>`,
  };
}

// ===== RENDER =====
function catHasProducts(cat) { return products.some(p => p.cat === cat); }

function renderHomeCats() {
  document.getElementById('homeCats').innerHTML = CATS_DEF.filter(c => c.name === 'CATERING' || catHasProducts(c.name)).map(c => `
    <div class="cat-card" onclick="${c.name === 'CATERING' ? "showPage('catering')" : `filterAndShow('${c.name}')`}">
      <div class="cat-emoji">${c.emoji}</div>
      <div class="cat-name">${c.label}</div>
      <div class="cat-count">${c.name === 'CATERING' ? 'Consultar' : cantidadTexto(products.filter(p => p.cat === c.name).length, 'producto', 'productos')}</div>
    </div>`).join('');
}

function renderFeaturedProducts() {
  // Se muestran los primeros 4 activos: si las milanesas (28) están desactivadas entra la tarta (22)
  const ids = [1, 19, 4, 28, 22];
  document.getElementById('featuredProducts').innerHTML = ids
    .map(id => products.find(p => p.id === id))
    .filter(Boolean)
    .slice(0, 4)
    .map(productCard)
    .join('');
}

function renderShopCats() {
  const all = [{ name: 'Todos', emoji: '🛒', label: 'Todos' }, ...CATS_DEF.filter(c => c.name !== 'CATERING' && catHasProducts(c.name))];
  document.getElementById('shopCats').innerHTML = all.map(c => `
    <div class="cat-card${c.name === currentFilter ? ' active' : ''}" onclick="setFilter('${c.name}',this)">
      <div class="cat-emoji">${c.emoji}</div>
      <div class="cat-name">${c.label || c.name}</div>
      <div class="cat-count">${c.name === 'Todos' ? cantidadTexto(products.length, 'producto', 'productos') : c.name === 'CATERING' ? 'Consultar' : products.filter(p => p.cat === c.name).length}</div>
    </div>`).join('');
}

function productCard(p) {
  const imgHtml = p.img
    ? `<img src="${p.img}" alt="${p.name}" onerror="this.style.display='none';this.nextElementSibling.style.display='block'"><div class="efb" style="display:none">${p.emoji}</div>`
    : `<div class="efb">${p.emoji}</div>`;
  let badge = '';
  if      (p.badge === 'promo')   badge = '<span class="badge badge-promo">🔥 Oferta</span>';
  else if (p.badge === 'top')     badge = '<span class="badge badge-top">⭐ Top</span>';
  else if (p.badge === 'sintacc') badge = '<span class="badge badge-sintacc">Sin TACC</span>';
  const promo = productPromoInfo(p);
  return `
    <div class="product-card" onclick="openModal(${p.id})">
      <div class="product-img">${imgHtml}</div>
      <div class="product-info">
        ${promo.badge}${badge}
        <div class="product-name">${p.name}</div>
        <div class="product-desc">${p.desc || ''}</div>
        <div class="product-footer">
          <div class="product-price">${promo.price}</div>
          <div class="card-qty" data-pid="${p.id}" onclick="event.stopPropagation()">${cardQtyHtml(p)}</div>
        </div>
      </div>
    </div>`;
}

// Botón de la tarjeta: "+" si no está en el carrito, "− n +" si ya está (los packs para armar siempre abren el modal)
function cardQtyHtml(p) {
  const n = p.armar ? 0 : (cart.find(x => x.key === String(p.id))?.qty || 0);
  if (!n) return `<button class="add-btn" onclick="addToCart(${p.id})" aria-label="Sumar ${escapeHtml(p.name)}">+</button>`;
  return `<button class="add-btn add-btn-light" onclick="changeQty('${p.id}',-1)" aria-label="Sacar uno">−</button><span class="card-qty-num">${n}</span><button class="add-btn" onclick="changeQty('${p.id}',1)" aria-label="Sumar uno">+</button>`;
}

function refreshCardSteppers() {
  document.querySelectorAll('.card-qty[data-pid]').forEach(el => {
    const p = products.find(x => x.id === Number(el.dataset.pid));
    if (p) el.innerHTML = cardQtyHtml(p);
  });
}

// Barra fija de abajo "Ver carrito · n · $X" (solo en la tienda y el inicio, con algo en el carrito)
function renderCartBar() {
  const bar = document.getElementById('cartBar');
  if (!bar) return;
  const n = cart.reduce((a, b) => a + b.qty, 0);
  const page = document.querySelector('.page.active')?.id;
  const mostrar = n > 0 && (page === 'page-home' || page === 'page-shop');
  bar.style.display = mostrar ? 'flex' : 'none';
  document.body.classList.toggle('has-cart-bar', mostrar);
  if (!mostrar) return;
  document.getElementById('cartBarCount').textContent = cantidadTexto(n, 'producto', 'productos');
  document.getElementById('cartBarTotal').textContent = money(cartTotals().totalSinEnvio);
}

function renderShopProducts(list) {
  const el = document.getElementById('shopProducts');
  if (!list || !list.length) {
    el.innerHTML = '<div style="grid-column:1/-1;text-align:center;padding:44px;color:var(--gray)"><div style="font-size:44px;margin-bottom:8px">🔍</div><p>No encontramos productos</p></div>';
    return;
  }
  el.innerHTML = list.map(productCard).join('');
  document.getElementById('productCount').textContent = list.length + ' producto' + (list.length !== 1 ? 's' : '');
}

function renderWeeklyChart() {
  const data = [
    { l: 'Lun', v: 18500 }, { l: 'Mar', v: 24200 }, { l: 'Mié', v: 21000 },
    { l: 'Jue', v: 31400 }, { l: 'Vie', v: 42800 }, { l: 'Sáb', v: 58600 }, { l: 'Dom', v: 38900 },
  ];
  const max = Math.max(...data.map(d => d.v));
  const el  = document.getElementById('weeklyChart');
  if (!el) return;
  el.innerHTML = data.map(d => `
    <div class="chart-bar-col">
      <div class="chart-val">$${Math.round(d.v / 1000)}k</div>
      <div class="chart-bar" style="height:${Math.round((d.v / max) * 100)}%"></div>
      <div class="chart-label">${d.l}</div>
    </div>`).join('');
}

function renderProductEditList() {
  const el = document.getElementById('productEditList');
  if (!el) return;
  el.innerHTML = products.map(p => `
    <div class="product-edit-row">
      <div class="prod-thumb" id="et${p.id}">${p.img ? `<img src="${p.img}">` : `<span>${p.emoji}</span>`}</div>
      <div class="prod-info">
        <div class="prod-name">${p.name}</div>
        <div class="prod-cat">${p.cat}</div>
      </div>
      <div class="prod-actions">
        <div style="font-family:'Fraunces',serif;font-weight:700;font-size:14px">$${p.price.toLocaleString('es-AR')}</div>
        <label class="edit-btn" style="cursor:pointer">📷<input type="file" accept="image/*" style="display:none" onchange="updatePhoto(${p.id},this)"></label>
      </div>
    </div>`).join('');
}

async function renderCustomersTable() {
  const tbody = document.getElementById('customersBody');
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:16px;color:var(--gray)">Cargando...</td></tr>';
  const { data: users } = await sb.from('profiles').select('*').order('created_at', { ascending: false });
  tbody.innerHTML = users && users.length
    ? users.map(u => `<tr><td><b>${u.name} ${u.last || ''}</b></td><td>${u.email || '—'}</td><td>${u.phone || '—'}</td><td>${u.zone || '—'}</td><td>${new Date(u.created_at).toLocaleDateString('es-AR')}</td></tr>`).join('')
    : '<tr><td colspan="5" style="color:var(--gray);text-align:center;padding:16px">Sin usuarios todavía</td></tr>';
}

function renderOrdersInTable(orders) {
  [document.getElementById('allOrdersTbody'), document.getElementById('adminOrdersTbody')].forEach(tbody => {
    if (!tbody) return;
    tbody.innerHTML = orders && orders.length
      ? orders.map(o => `
        <tr${esCancelado(o.status) ? ' class="order-row-cancelled"' : ''}>
          <td>${o.id}</td>
          <td>${o.date}</td>
          <td>
            <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">
              <span style="font-weight:500">${o.user_name || '—'}</span>
              ${o.user_id ? '<span style="background:#dcfce7;color:#16a34a;border-radius:4px;padding:1px 5px;font-size:10px;font-weight:600">✓ Registrado</span>' : '<span style="background:#f1f5f9;color:#64748b;border-radius:4px;padding:1px 5px;font-size:10px;font-weight:600">Invitado</span>'}
            </div>
            <div style="font-size:11px;color:var(--gray);margin-top:2px">${o.email || ''}${o.phone ? ' · ' + o.phone : ''}</div>
          </td>
          <td>${o.zone || '—'}${o.direccion && o.direccion !== 'Retiro en local' ? ' — ' + o.direccion : ''}</td>
          <td>$${o.total.toLocaleString('es-AR')}${o.coupon ? ` <span style="display:inline-block;margin-left:4px;background:#dcfce7;color:#16a34a;border-radius:6px;padding:2px 6px;font-size:10px;font-weight:600">🏷️ ${o.coupon}</span>` : ''}${o.promo_descuento > 0 ? ` <span style="display:inline-block;margin-left:4px;background:#fef9c3;color:#854d0e;border-radius:6px;padding:2px 6px;font-size:10px;font-weight:600">🔥 Promo</span>` : ''}</td>
          <td><span class="order-status ${statusClass(o.status)}">${statusLabel(o.status)}</span></td>
          <td style="display:flex;gap:6px;align-items:center">
            <button onclick="openOrderDetail(${JSON.stringify(o).replace(/"/g,'&quot;')})" style="background:none;border:1px solid var(--border);border-radius:50%;width:26px;height:26px;cursor:pointer;font-size:13px;display:flex;align-items:center;justify-content:center" title="Ver detalle">ⓘ</button>
            <select onchange="updateOrderStatus('${o.id}',this.value)" style="font-size:11px;border:1px solid var(--border);border-radius:var(--rs);padding:3px 6px">
              ${ORDER_STATUSES.map(s => `<option ${statusLabel(o.status) === s ? 'selected' : ''}>${s}</option>`).join('')}
            </select>
          </td>
        </tr>`).join('')
      : '<tr><td colspan="7" style="color:var(--gray);text-align:center;padding:16px">Sin pedidos todavía</td></tr>';
  });
}

// forCustomer: vista de "Mis pedidos" (sin datos de contacto, con estado destacado)
function openOrderDetail(o, forCustomer = false) {
  const disc  = o.discount || 0;
  const promoDisc = o.promo_descuento || 0;
  const sub   = o.total - (o.ship || 0) + disc + promoDisc;
  const items = parseOrderItems(o);
  document.getElementById('odTitle').textContent = 'Pedido ' + o.id;
  if (forCustomer) {
    document.getElementById('odMeta').innerHTML = `${escapeHtml(o.date)} · <span class="order-status ${statusClass(o.status)}">${statusLabel(o.status)}</span>`;
  } else {
    const registradoBadge = o.user_id ? ' <span style="background:#dcfce7;color:#16a34a;border-radius:4px;padding:1px 5px;font-size:10px;font-weight:600">✓ Registrado</span>' : ' <span style="background:#f1f5f9;color:#64748b;border-radius:4px;padding:1px 5px;font-size:10px;font-weight:600">Invitado</span>';
    const cancelo = o.status === CANCELADO_CLIENTE && o.cancelado_en
      ? `<br><span style="font-size:11px;color:#c2410c">El cliente lo canceló el ${new Date(o.cancelado_en).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}${o.motivo_cancelacion ? ': ' + escapeHtml(o.motivo_cancelacion) : ''}</span>`
      : '';
    document.getElementById('odMeta').innerHTML  = `${o.date} · ${o.user_name || '—'}${registradoBadge} · ${statusLabel(o.status)}` + (o.email || o.phone ? `<br><span style="font-size:11px">${o.email || ''}${o.phone ? ' · ' + o.phone : ''}</span>` : '') + cancelo;
  }
  document.getElementById('odItems').innerHTML   = items.map(item => `
    <div style="display:flex;justify-content:space-between;gap:10px;padding:7px 0;border-bottom:1px solid var(--border);font-size:13px">
      <span>${escapeHtml(item.name)} <span style="font-weight:600;color:var(--black)">x${item.qty}</span>${item.gustos ? `<br><span class="cart-item-gustos">${escapeHtml(gustosTexto(item.gustos))}</span>` : ''}${item.price != null ? `<span style="color:var(--gray);font-size:11px"> · ${item.precio_original > item.price ? `<s>${money(item.precio_original)}</s> ` : ''}$${item.price.toLocaleString('es-AR')} c/u</span>` : ''}${item.promo ? `<br><span class="promo-tag">🔥 ${escapeHtml(item.promo)}</span>` : ''}</span>
      <span style="font-weight:600;white-space:nowrap">${item.price != null ? '$' + (item.price * item.qty).toLocaleString('es-AR') : ''}</span>
    </div>`).join('') || '<p style="font-size:13px;color:var(--gray)">Sin detalle de productos</p>';
  document.getElementById('odSubtotal').textContent = '$' + sub.toLocaleString('es-AR');
  document.getElementById('odShip').textContent     = o.ship ? '$' + Number(o.ship).toLocaleString('es-AR') : 'Gratis';
  const promoRow = document.getElementById('odPromoRow');
  if (promoDisc > 0) {
    promoRow.style.display = 'flex';
    document.getElementById('odPromoLabel').textContent = '🔥 ' + (o.promos || 'Promo');
    document.getElementById('odPromoAmt').textContent   = '-' + money(promoDisc);
  } else {
    promoRow.style.display = 'none';
  }
  const couponRow = document.getElementById('odCouponRow');
  if (o.coupon && disc > 0) {
    couponRow.style.display = 'flex';
    document.getElementById('odCouponLabel').textContent = '🏷️ Cupón ' + o.coupon;
    document.getElementById('odCouponAmt').textContent   = '-$' + disc.toLocaleString('es-AR');
  } else {
    couponRow.style.display = 'none';
  }
  document.getElementById('odTotal').textContent    = '$' + Number(o.total).toLocaleString('es-AR');
  const addr = [o.zone, o.direccion].filter(x => x && x !== 'Retiro en local').join(' — ');
  document.getElementById('odAddress').innerHTML    = o.direccion === 'Retiro en local'
    ? '📍 Retiro en local'
    : addr ? '📍 ' + escapeHtml(addr) : '';
  document.getElementById('odActions').style.display = 'none';
  const modal = document.getElementById('orderDetailModal');
  modal.style.display = 'flex';
}

function closeOrderDetail() {
  document.getElementById('orderDetailModal').style.display = 'none';
}

async function renderAllOrdersTable() {
  const { data: orders } = await sb.from('orders').select('*').order('created_at', { ascending: false });
  renderOrdersInTable(orders || []);
}

// ===== FILTROS =====
function filterProducts(q) {
  const query = q.toLowerCase().trim();
  let list = currentFilter === 'Todos' ? products : products.filter(p => p.cat === currentFilter);
  if (query) list = list.filter(p => p.name.toLowerCase().includes(query));
  renderShopProducts(list);
}

function setFilter(cat, el) {
  currentFilter = cat;
  document.querySelectorAll('#shopCats .cat-card').forEach(c => c.classList.remove('active'));
  el.classList.add('active');
  const c = CATS_DEF.find(x => x.name === cat);
  document.getElementById('shopTitle').textContent = cat === 'Todos' ? 'Todos los productos' : (c ? c.label : cat);
  filterProducts(document.getElementById('searchInput')?.value || '');
}

function filterAndShow(cat) {
  showPage('shop');
  currentFilter = cat;
  renderShopCats();
  const c = CATS_DEF.find(x => x.name === cat);
  document.getElementById('shopTitle').textContent = c ? c.label : cat;
  filterProducts('');
}

// ===== CARRITO =====
// Suma un producto al carrito. Un pack para armar (armar en js/data.js) necesita sus gustos:
// sin gustos válidos abre el modal para elegirlos (o, si es silencioso, no lo suma). Devuelve true si lo sumó.
function addToCart(id, qty = 1, silent = false, gustos = null) {
  const p  = products.find(x => x.id === id);
  if (!p) return false;
  if (p.armar) {
    const v = validarGustos(p, gustos, products);
    if (!v.ok) { if (!silent) openModal(id); return false; }
    gustos = v.gustos;
  } else {
    gustos = null;
  }
  const key = cartKey(p.id, gustos);
  const ex  = cart.find(x => x.key === key);
  if (ex) ex.qty += qty;
  else cart.push({ ...p, key, qty, ...(gustos ? { gustos } : {}) });
  updateCartUI();
  if (!silent) showToast('✓ Sumaste ' + p.name);
  return true;
}

// Carga al carrito los productos de un pedido anterior, con los precios de hoy
function addRepeatItems(toAdd, skipped) {
  const sinGustos = toAdd.filter(item => !addToCart(item.id, item.qty, true, item.gustos || null));
  if (sinGustos.length === toAdd.length) {
    if (sinGustos.length) {
      showToast('Elegí los gustos del pack para sumarlo', 4500);
      openModal(sinGustos[0].id);
    } else {
      showToast('❌ Los productos de este pedido ya no están disponibles', 4500);
    }
    return;
  }
  openCart();
  if (sinGustos.length) showToast('El pack no se sumó: tocalo en la tienda y elegí los gustos de nuevo', 6000);
  else if (skipped.length) showToast('Algunos productos ya no están disponibles y no se agregaron', 5000);
  else showToast('✓ Agregamos los productos al carrito');
}

function repeatOrder(i) {
  const o = myOrders[i];
  if (!o) return;
  const { toAdd, skipped } = buildRepeatItems(parseOrderItems(o), products);
  closeOrderDetail();
  addRepeatItems(toAdd, skipped);
}

// ===== CARRITO GUARDADO EN EL NAVEGADOR =====
function storageGet(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; }
}

function storageSet(key, value) {
  try {
    if (value == null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch (e) { /* navegador sin espacio o en modo privado: el carrito sigue andando sin guardarse */ }
}

function saveCart() {
  storageSet(CART_STORAGE_KEY, cart.length ? { at: Date.now(), items: serializeCart(cart) } : null);
}

function loadSavedCart() {
  const saved = storageGet(CART_STORAGE_KEY);
  if (!saved || !Array.isArray(saved.items)) return;
  if (Date.now() - (Number(saved.at) || 0) > CART_MAX_AGE_MS) { storageSet(CART_STORAGE_KEY, null); return; }
  const { cart: restored, skipped } = restoreCart(saved.items, products);
  cart = restored;
  updateCartUI();
  if (skipped.length) showToast('Algunos productos de tu carrito ya no están disponibles', 4500);
}

// Último pedido hecho desde este navegador (sirve también para los que compran sin cuenta)
function lastOrderSaved() {
  const o = storageGet(LAST_ORDER_KEY);
  return o && Array.isArray(o.items) && o.items.length ? o : null;
}

function repeatLastOrder() {
  const o = lastOrderSaved();
  if (!o) return;
  const { cart: lineas, skipped } = restoreCart(o.items, products);
  const toAdd = lineas.map(l => ({ id: l.id, qty: l.qty, gustos: l.gustos || null }));
  addRepeatItems(toAdd, skipped);
}

function updateCartUI() {
  document.getElementById('cartCount').textContent = cart.reduce((a, b) => a + b.qty, 0);
  const el = document.getElementById('cartItems');
  if (!cart.length) {
    const ultimo = lastOrderSaved();
    const resumen = ultimo ? String(ultimo.texto || '') : '';
    el.innerHTML = `
      <div class="empty-cart">
        <div style="font-size:44px;margin-bottom:9px">🛒</div>
        <p>Tu carrito está vacío</p>
        <button class="repeat-last-btn empty-cta" onclick="closeCart();showPage('shop')">Ver productos →</button>
        ${ultimo ? `
          <button class="repeat-last-btn" onclick="repeatLastOrder()">↻ Repetir mi último pedido</button>
          <div class="repeat-last-meta">${escapeHtml(ultimo.fecha || '')}${resumen ? ' · ' + escapeHtml(resumen.length > 90 ? resumen.slice(0, 90) + '…' : resumen) : ''}</div>
          ${ultimo.pedido ? `<button class="confirm-cancel-link" onclick="abrirUltimoPedido()">Ver estado o cancelar ese pedido</button>` : ''}` : ''}
      </div>`;
  } else {
    el.innerHTML = cartTotals().items.map(item => {
      const img = item.img ? `<img src="${item.img}" alt="">` : item.emoji;
      return `
        <div class="cart-item">
          <div class="cart-item-img">${img}</div>
          <div style="flex:1">
            <div class="cart-item-name">${item.name}</div>
            ${item.gustos ? `<div class="cart-item-gustos">${escapeHtml(gustosTexto(item.gustos))}</div>` : ''}
            <div class="cart-item-price">${item.promo ? `<s class="price-old">${money(item.precioOriginal)}</s> <span class="price-promo">${money(item.precio)}</span>` : money(item.precio)} c/u</div>
            ${item.promo ? `<div class="promo-tag">🔥 ${escapeHtml(item.promo.texto || item.promo.nombre)}</div>` : ''}
            <div class="cart-qty">
              <button class="qty-btn" onclick="changeQty('${item.key}',-1)" aria-label="Sacar uno">−</button>
              <span class="qty-num">${item.qty}</span>
              <button class="qty-btn" onclick="changeQty('${item.key}',1)" aria-label="Sumar uno">+</button>
            </div>
          </div>
          <button class="remove-btn" onclick="removeFromCart('${item.key}')" aria-label="Quitar del carrito">×</button>
        </div>`;
    }).join('');
  }
  const t = cartTotals();
  document.getElementById('cartSubtotal').textContent    = money(t.subtotalOriginal);
  renderTotalsDiscounts(t, 'cart');
  document.getElementById('cartShipDisplay').textContent = !cart.length ? '—' : selectedZoneKey === '' ? 'Seleccioná zona en checkout' : getShipCostDisplay(t.totalSinEnvio);
  document.getElementById('cartTotal').textContent       = !cart.length ? '$0' : selectedZoneKey === '' ? 'Ver en checkout' : money(getTotal(t));
  renderFreeShipBar(t);
  updateOrderSummary();
  refreshCardSteppers();
  renderCartBar();
  if (!cart.length && document.getElementById('page-checkout')?.classList.contains('active')) checkoutSinProductos();
  saveCart();
}

// Barra "Te faltan $X para el envío gratis" (no se muestra si eligió retiro, que ya es gratis)
function renderFreeShipBar(t) {
  const bar = document.getElementById('freeShipBar');
  if (!bar) return;
  const zona = ZONES[selectedZoneKey];
  if (!cart.length || zona?.pickup) { bar.style.display = 'none'; return; }
  const info = envioGratisInfo(t.totalSinEnvio, FREE_SHIPPING_MIN);
  bar.style.display = 'block';
  bar.classList.toggle('done', info.gratis);
  document.getElementById('freeShipText').innerHTML = info.gratis
    ? '🎉 Tenés envío gratis'
    : `Te faltan <strong>${money(info.falta)}</strong> para el envío gratis`;
  document.getElementById('freeShipFill').style.width = info.pct + '%';
}

// Filas de promo y cupón del carrito ('cart') o del resumen del checkout ('summary')
function renderTotalsDiscounts(t, where) {
  const ids = where === 'cart'
    ? { promoRow: 'promoRow', promoLabel: 'promoLabel', promoAmt: 'promoAmt', discRow: 'discountRow', discLabel: 'discountLabel', discAmt: 'discountAmt' }
    : { promoRow: 'summaryPromoRow', promoLabel: 'summaryPromoLabel', promoAmt: 'summaryPromoAmt', discRow: 'summaryDiscountRow', discLabel: 'summaryDiscountLabel', discAmt: 'summaryDiscountAmt' };
  const el = id => document.getElementById(id);
  if (!el(ids.promoRow)) return;
  el(ids.promoRow).style.display = t.descuentoPromos > 0 ? 'flex' : 'none';
  if (t.descuentoPromos > 0) {
    el(ids.promoLabel).textContent = '🔥 ' + (t.promosAplicadas.length === 1 ? t.promosAplicadas[0] : 'Promos');
    el(ids.promoAmt).textContent   = '-' + money(t.descuentoPromos);
  }
  el(ids.discRow).style.display = t.cupon.descuento > 0 ? 'flex' : 'none';
  if (t.cupon.descuento > 0) {
    el(ids.discLabel).textContent = '🏷️ Cupón ' + appliedCoupon;
    el(ids.discAmt).textContent   = '-' + money(t.cupon.descuento);
  }
}

// El envío gratis se decide con el precio final (con promos y cupón, sin el envío)
function getShipCost(totalSinEnvio) {
  if (!selectedZoneKey) return 0;
  const zone = ZONES[selectedZoneKey];
  if (!zone) return 0;
  if (zone.pickup) return 0;
  if (totalSinEnvio >= FREE_SHIPPING_MIN) return 0;
  return zone.cost;
}

function getShipCostDisplay(totalSinEnvio) {
  if (!selectedZoneKey) return '—';
  const zone = ZONES[selectedZoneKey];
  if (!zone) return '—';
  if (zone.pickup) return 'Gratis (retiro)';
  if (totalSinEnvio >= FREE_SHIPPING_MIN) return 'Gratis 🎉';
  return '$' + zone.cost.toLocaleString('es-AR');
}

function getTotal(t) { return t.totalSinEnvio + getShipCost(t.totalSinEnvio); }

function changeQty(key, d) {
  const i = cart.find(x => x.key === key);
  if (!i) return;
  i.qty += d;
  if (i.qty <= 0) cart = cart.filter(x => x.key !== key);
  updateCartUI();
}

function removeFromCart(key) {
  cart = cart.filter(x => x.key !== key);
  updateCartUI();
}

async function applyCoupon() {
  const code = document.getElementById('couponInput').value.trim().toUpperCase();
  const clear = msg => { appliedCoupon = null; appliedCouponPromo = null; updateCartUI(); showToast('❌ ' + msg, 4000); };
  if (!code) return;

  try {
    // Primero los cupones del panel; si no está, los fijos de js/data.js
    let cupon = null;
    const { data, error } = await sb.rpc('validar_cupon', { p_codigo: code });
    if (error) console.warn('validar_cupon no disponible:', error.message);
    else if (data?.length) cupon = data[0];
    if (!cupon && COUPONS[code]) cupon = cuponDesdeFijo(code, COUPONS[code]);
    if (!cupon) return clear('Cupón no válido');

    if (!currentUser) return clear('Iniciá sesión para usar este cupón');

    const noVigente = motivoCuponNoVigente(cupon);
    if (noVigente) return clear(noVigente);

    if (cupon.un_uso !== false) {
      const used = await selectOrders({ user_id: currentUser.id, coupon: code });
      if (used?.length) return clear('Ya usaste este cupón antes');
    }

    const t = calcularCarrito(cart, PROMOS, cupon, argentinaHoy());
    if (!t.cupon.descuento) return clear(t.cupon.motivo || 'Este cupón no aplica a tu carrito');

    appliedCoupon      = code;
    appliedCouponPromo = cupon;
    updateCartUI();
    showToast('🎉 Cupón aplicado: -' + money(t.cupon.descuento));
  } catch (e) {
    console.error('applyCoupon error:', e);
    showToast('❌ Error al validar el cupón, intentá de nuevo');
  }
}

function openCart()  { document.getElementById('cartOverlay').classList.add('open'); document.getElementById('cartSidebar').classList.add('open'); }
function closeCart() { document.getElementById('cartOverlay').classList.remove('open'); document.getElementById('cartSidebar').classList.remove('open'); }

function goCheckout() {
  if (!cart.length) { showToast('❌ Tu carrito está vacío'); return; }
  closeCart();

  // Resetear pasos al estado inicial
  selectedZoneKey = '';
  setCkStep(2);
  mostrarErroresDatos({});
  document.getElementById('ckGuestNote').style.display = currentUser ? 'none' : 'block';
  document.getElementById('zoneInfo').style.display    = 'none';
  document.getElementById('addressCard').style.display = 'none';

  showPage('checkout');
  updateOrderSummary();

  if (currentUser) {
    const f = (id, val) => { const el = document.getElementById(id); if (el) el.value = val || ''; };
    f('ckName',  currentUser.name);
    f('ckLast',  currentUser.last);
    f('ckEmail', currentUser.email);
    f('ckPhone', currentUser.phone);
    if (currentUser.zone) {
      const zoneKey = Object.keys(ZONES).find(k => ZONES[k].name === currentUser.zone);
      if (zoneKey) {
        selectedZoneKey = zoneKey;
        const sel = document.getElementById('zoneSelect');
        if (sel) { sel.value = zoneKey; onZoneChange(); }
      }
    }
    // Prellenar el formulario con la dirección vieja del perfil (por si elige "otra dirección")
    const legacy = splitStreetNumber(currentUser.street);
    f('ckStreet', legacy.calle);
    f('ckNumber', legacy.numero);
    f('ckCity',   currentUser.city);
    f('ckDepto',  currentUser.depto);
    f('ckNotes',  currentUser.delivery_notes);
  }

  // Si tiene direcciones guardadas, arranca con la predeterminada (y su zona)
  selectedAddressId = null;
  const def = currentUser && addressesAvailable ? (myAddresses.find(a => a.predeterminada) || myAddresses[0]) : null;
  if (def) selectCheckoutAddress(def.id);
  else renderCheckoutAddresses();
}

function updateOrderSummary() {
  const el = document.getElementById('orderSummaryItems');
  if (!el) return;
  const t = cartTotals();
  el.innerHTML = t.items.map(item => {
    const img = item.img ? `<img src="${item.img}" alt="">` : item.emoji;
    return `
      <div class="oi-row">
        <div class="oi-name"><div class="oi-emoji">${img}</div><span>${item.name} x${item.qty}${item.gustos ? `<br><span class="cart-item-gustos">${escapeHtml(gustosTexto(item.gustos))}</span>` : ''}${item.promo ? `<br><span class="promo-tag">🔥 ${escapeHtml(item.promo.texto || item.promo.nombre)}</span>` : ''}</span></div>
        <span style="text-align:right;white-space:nowrap">${item.promo ? `<s class="price-old">${money(item.precioOriginal * item.qty)}</s><br><span class="price-promo">${money(item.precio * item.qty)}</span>` : money(item.precio * item.qty)}</span>
      </div>`;
  }).join('');
  if (document.getElementById('summarySubtotal')) document.getElementById('summarySubtotal').textContent = money(t.subtotalOriginal);
  if (document.getElementById('summaryShip'))     document.getElementById('summaryShip').textContent     = getShipCostDisplay(t.totalSinEnvio);
  renderTotalsDiscounts(t, 'summary');
  if (document.getElementById('summaryTotal'))    document.getElementById('summaryTotal').textContent    = selectedZoneKey ? money(getTotal(t)) : 'Seleccioná zona';
}

// ===== CHECKOUT =====
function onZoneChange() {
  const sel         = document.getElementById('zoneSelect');
  selectedZoneKey   = sel.value;
  const zoneInfo    = document.getElementById('zoneInfo');
  const addressCard = document.getElementById('addressCard');
  if (!selectedZoneKey) { zoneInfo.style.display = 'none'; addressCard.style.display = 'none'; return; }
  const zone = ZONES[selectedZoneKey];
  if (!zone) return;
  const isFree = cartTotals().totalSinEnvio >= FREE_SHIPPING_MIN;
  document.getElementById('zoneInfoName').textContent = zone.name;
  if (zone.pickup) {
    document.getElementById('zoneInfoDesc').textContent = `Retirás en Rincón de Milberg desde el ${fechaEntregaTexto(proximoViernes(new Date()))}. Te confirmamos el horario por WhatsApp.`;
    document.getElementById('zoneInfoCost').innerHTML   = 'Gratis <span class="free-badge">GRATIS</span>';
    addressCard.style.display = 'none';
  } else {
    document.getElementById('zoneInfoDesc').textContent = `Te lo llevamos el ${fechaEntregaTexto(proximoViernes(new Date()))}. Coordinamos el horario por WhatsApp.`;
    document.getElementById('zoneInfoCost').innerHTML   = isFree
      ? `<span style="text-decoration:line-through;color:var(--gray);font-size:14px">$${zone.cost.toLocaleString('es-AR')}</span> <span class="free-badge">GRATIS 🎉</span>`
      : '$' + zone.cost.toLocaleString('es-AR');
    addressCard.style.display = 'block';
  }
  zoneInfo.style.display = 'block';
  updateOrderSummary();
  updateCartUI();
}

// Si el carrito queda vacío durante el checkout, se vuelve a la tienda
function checkoutSinProductos() {
  closeCart();
  showPage('shop');
  showToast('Tu carrito quedó vacío. Elegí tus productos y volvé a finalizar.', 4500);
}

function mostrarErroresDatos(errores) {
  const campos = { nombre: ['ckName', 'errNombre'], apellido: ['ckLast', 'errApellido'], email: ['ckEmail', 'errEmail'], telefono: ['ckPhone', 'errTelefono'] };
  let primero = null;
  Object.entries(campos).forEach(([k, [inputId, errId]]) => {
    const input = document.getElementById(inputId), err = document.getElementById(errId);
    if (input) input.classList.toggle('input-error', !!errores[k]);
    if (err) err.textContent = errores[k] || '';
    if (errores[k] && !primero) primero = input;
  });
  if (primero) primero.focus();
}

function datosCliente() {
  const v = id => (document.getElementById(id)?.value || '').trim();
  return { nombre: v('ckName'), apellido: v('ckLast'), email: v('ckEmail'), telefono: v('ckPhone') };
}

function setCkStep(step) {
  [2, 3, 4].forEach(n => {
    document.getElementById('ck' + n).className = 'ck-step' + (n < step ? ' done' : n === step ? ' active' : '');
    document.getElementById('ckStep' + n).style.display = n === step ? 'block' : 'none';
  });
  window.scrollTo(0, 0);
}

function ckBack(step) { setCkStep(step); }

// "Revisá tu pedido" del último paso
function renderCheckoutReview() {
  const d = datosCliente();
  const zone = ZONES[selectedZoneKey];
  const set = (id, html) => { const el = document.getElementById(id); if (el) el.innerHTML = html; };
  set('revDatos', escapeHtml(`${d.nombre} ${d.apellido}`.trim()) + '<br>' + escapeHtml(d.email) + ' · ' + escapeHtml(d.telefono));
  set('revEntrega', zone?.pickup ? 'Retirás en Rincón de Milberg (Tigre)' : escapeHtml(formatAddress(getCheckoutAddress())) + '<br>Zona ' + escapeHtml(zone?.name || '') + ' · envío ' + escapeHtml(getShipCostDisplay(cartTotals().totalSinEnvio)));
  set('revDiaLabel', zone?.pickup ? 'Retirás desde' : 'Llega');
  set('revDia', fechaEntregaTexto(proximoViernes(new Date())).replace(/^v/, 'V'));
  set('revItems', cartTotals().items.map(i => escapeHtml(`${i.name} x${i.qty}`)).join('<br>'));
}

function ckNext(step) {
  if (step === 2) {
    const errores = validarDatosCliente(datosCliente());
    mostrarErroresDatos(errores);
    if (Object.keys(errores).length) return;
    setCkStep(3);
  } else if (step === 3) {
    if (!selectedZoneKey) { showToast('❌ Seleccioná tu zona de entrega'); return; }
    const zone = ZONES[selectedZoneKey];
    if (zone && !zone.pickup && !selectedAddressId) {
      if (!document.getElementById('ckStreet').value.trim()) { showToast('❌ Ingresá la calle'); return; }
      if (!document.getElementById('ckNumber').value.trim()) { showToast('❌ Ingresá el número'); return; }
    }
    // Mientras no exista la tabla de direcciones, se sigue guardando la última dirección en el perfil como antes
    if (currentUser && zone && !zone.pickup && !addressesAvailable) {
      const a      = getCheckoutAddress();
      const street = [a.calle, a.numero].filter(Boolean).join(' ');
      const city   = a.localidad;
      const depto  = a.piso_depto;
      const notes  = a.referencia;
      sb.from('profiles').update({ street, city, depto, delivery_notes: notes }).eq('id', currentUser.id).then(() => {});
      currentUser.street = street;
      currentUser.city   = city;
      currentUser.depto  = depto;
      currentUser.delivery_notes = notes;
    }
    renderCheckoutReview();
    setCkStep(4);
  }
}

function selectPay(el) {
  document.querySelectorAll('#ckStep4 .pay-opt').forEach(x => x.classList.remove('selected'));
  el.classList.add('selected');
}

async function confirmOrder() {
  if (!cart.length) { checkoutSinProductos(); return; }
  const btn = document.querySelector('#ckStep4 .checkout-btn');
  if (btn) { btn.disabled = true; btn.textContent = 'Procesando...'; }

  try {
    const num           = '#EDS-' + String(Math.floor(Math.random() * 89999) + 10000);
    const t             = cartTotals();
    const ship          = getShipCost(t.totalSinEnvio);
    const disc          = t.cupon.descuento;
    const total         = t.totalSinEnvio + ship;
    const zoneName      = selectedZoneKey ? ZONES[selectedZoneKey]?.name : '—';
    const itemsList     = cart.map(i => (i.gustos ? `${i.name} (${gustosTexto(i.gustos)})` : i.name) + ' x' + i.qty).join(', ');
    const clienteNombre = (document.getElementById('ckName').value + ' ' + document.getElementById('ckLast').value).trim();
    const esRetiro      = ZONES[selectedZoneKey]?.pickup;
    const addr          = esRetiro ? null : getCheckoutAddress();
    const direccion     = esRetiro ? 'Retiro en local' : formatAddress(addr);
    const fecha         = new Date().toLocaleDateString('es-AR');
    let   clave         = nuevaClavePedido();

    const order = {
      id:        num,
      user_id:   currentUser?.id || null,
      user_name: currentUser ? currentUser.name + (currentUser.last ? ' ' + currentUser.last : '') : clienteNombre,
      email:     currentUser?.email || document.getElementById('ckEmail').value.trim(),
      phone:     currentUser?.phone || document.getElementById('ckPhone')?.value.trim() || '',
      date:      fecha,
      items:     itemsList,
      total:     Math.round(total),
      ship:      Math.round(ship),
      zone:      zoneName,
      direccion,
      status:    'Recibido',
      coupon:    disc > 0 ? appliedCoupon : null,
      discount:  Math.round(disc),
      items_detalle: t.items.map(i => ({ id: i.id, name: i.name, qty: i.qty, price: i.precio, precio_original: i.precioOriginal, promo: i.promo ? (i.promo.texto || i.promo.nombre) : null, ...(i.gustos ? { gustos: i.gustos.map(g => ({ id: g.id, name: g.name, qty: g.qty })) } : {}) })),
      promo_descuento: Math.round(t.descuentoPromos),
      promos:    t.promosAplicadas.join(' · ') || null,
      clave_cliente: clave,
    };

    let insertError = await insertOrder(order);
    // Si todavía no se corrió supabase/cancelaciones.sql, se guarda sin la clave (ese pedido se cancela por WhatsApp)
    const { clave_cliente, ...sinClave } = order;
    if (insertError) {
      console.warn('Insert con clave falló, reintento sin clave:', insertError);
      insertError = await insertOrder(sinClave);
      clave = null;
    }
    // Si todavía no se corrió supabase/promociones.sql, se guarda sin las columnas de promo (el total ya trae el descuento)
    const { promo_descuento, promos, ...sinPromo } = sinClave;
    if (insertError) {
      console.warn('Insert con promos falló, reintento sin columnas de promo:', insertError);
      insertError = await insertOrder(sinPromo);
    }
    if (insertError) {
      // Si la base todavía no tiene la columna items_detalle (o no acepta el estado nuevo),
      // guardamos el pedido como antes para no perder la venta
      console.warn('Insert con detalle falló, reintento sin detalle:', insertError);
      const { items_detalle, ...legacy } = sinPromo;
      insertError = await insertOrder({ ...legacy, status: 'Pendiente' });
    }

    if (insertError) {
      showToast('❌ Error al guardar el pedido');
      console.error('Insert error:', insertError);
      return;
    }

    if (addr) await saveCheckoutAddress(addr);

    document.getElementById('orderNum').textContent = num;
    const transferencia = !document.querySelector('#ckStep4 .pay-opt.selected')?.textContent.includes('Efectivo');
    const diaEntrega    = fechaEntregaTexto(proximoViernes(new Date()));
    document.getElementById('confirmTotal').textContent = money(total);
    document.getElementById('confirmDia').textContent   = diaEntrega.replace(/^v/, 'V');
    document.getElementById('confirmDiaLabel').textContent = esRetiro ? 'Retirás desde' : 'Llega';
    document.getElementById('confirmCashText').textContent = esRetiro ? 'Pagás en efectivo cuando retirás.' : 'Pagás en efectivo cuando te entregamos.';
    document.getElementById('confirmZona').textContent  = esRetiro ? 'Retiro en Rincón de Milberg' : zoneName;
    document.getElementById('confirmTransfer').style.display = transferencia ? 'flex' : 'none';
    document.getElementById('confirmCash').style.display     = transferencia ? 'none' : 'block';
    const msg = encodeURIComponent(mensajeWhatsappPedido(num, total, zoneName, cart) +
      (transferencia ? '\nPago por transferencia, te mando el comprobante.' : '\nPago en efectivo al recibir.'));
    const waBtn = document.getElementById('waConfirmBtn');
    waBtn.href = 'https://wa.me/' + WA_NUMBER + '?text=' + msg;
    waBtn.textContent = transferencia ? '💬 Mandar comprobante por WhatsApp' : '💬 Seguir por WhatsApp';
    waBtn.onclick = MODO_PRUEBA ? (e => { e.preventDefault(); showToast('En la web real esto abre WhatsApp con el pedido cargado', 4000); }) : null;

    // Copia del pedido en este navegador: sirve para repetirlo y para ver su estado o cancelarlo sin cuenta
    const { email: _e, phone: _p, clave_cliente: _c, ...copia } = order;
    storageSet(LAST_ORDER_KEY, { id: num, fecha, items: serializeCart(cart), texto: itemsList, clave, pedido: copia });
    cart = [];
    selectedZoneKey = '';
    appliedCoupon = null;
    appliedCouponPromo = null;
    showPage('confirm');
    updateCartUI();
    if (isAdmin) updateAdminStats();

  } catch (e) {
    console.error('confirmOrder error:', e);
    showToast('❌ ' + (e?.message || 'Error inesperado, intentá de nuevo'));
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '✓ Confirmar pedido'; }
  }
}

// ===== MODAL DE PRODUCTO =====
function openModal(id) {
  const p = products.find(x => x.id === id);
  if (!p) return;
  modalQtyVal = 1;
  const modalImgEl = document.getElementById('modalImg');
  if (p.img) {
    const img = new Image();
    img.alt = p.name;
    img.onload  = () => { modalImgEl.innerHTML = ''; modalImgEl.appendChild(img); };
    img.onerror = () => { modalImgEl.textContent = p.emoji; };
    img.src = p.img;
  } else {
    modalImgEl.textContent = p.emoji;
  }
  document.getElementById('modalTitle').textContent = p.name;
  document.getElementById('modalDesc').textContent  = p.desc || (p.armar ? `Elegí ${p.armar.cantidad} pizzas entre nuestros gustos. Podés repetir el gusto que quieras.` : '');
  const promo = productPromoInfo(p);
  document.getElementById('modalPrice').innerHTML   = promo.price;
  document.getElementById('modalQty').textContent   = 1;
  let badge = '';
  if      (p.badge === 'promo')   badge = '<span class="badge badge-promo" style="margin-bottom:8px;display:inline-block">🔥 Oferta especial</span>';
  else if (p.badge === 'sintacc') badge = '<span class="badge badge-sintacc" style="margin-bottom:8px;display:inline-block">Sin TACC</span>';
  document.getElementById('modalBadge').innerHTML   = promo.badge + badge;
  const addBtn  = document.getElementById('modalAddBtn');
  const builder = document.getElementById('packBuilder');
  const qtyRow  = document.getElementById('modalQtyRow');
  if (p.armar) {
    packProduct = p;
    packGustos  = {};
    builder.style.display = 'block';
    qtyRow.style.display  = 'none';
    addBtn.onclick = () => {
      const gustos = Object.entries(packGustos).map(([id, qty]) => ({ id: Number(id), qty }));
      if (addToCart(p.id, 1, false, gustos)) closeModal();
    };
    renderPackBuilder();
  } else {
    packProduct = null;
    builder.style.display = 'none';
    qtyRow.style.display  = '';
    addBtn.disabled    = false;
    addBtn.textContent = 'Agregar al carrito';
    addBtn.onclick = () => { addToCart(p.id, modalQtyVal); closeModal(); };
  }
  document.getElementById('productModal').classList.add('open');
}

// Lista de gustos del pack con − y +, el contador "7 de 10" y el botón que se habilita al completar
function renderPackBuilder() {
  const p = packProduct;
  if (!p) return;
  const n     = p.armar.cantidad;
  const total = Object.values(packGustos).reduce((a, b) => a + b, 0);
  const count = document.getElementById('packCount');
  count.textContent = `${total} de ${n}`;
  count.classList.toggle('done', total === n);
  document.getElementById('packList').innerHTML = gustosDisponibles(p, products).map(g => {
    const q      = packGustos[g.id] || 0;
    const nombre = escapeHtml(nombreGusto(g.name));
    return `
      <div class="pack-row${q ? ' on' : ''}">
        <span class="pack-name">${nombre}</span>
        <div class="cart-qty">
          <button class="qty-btn" onclick="changePackGusto(${g.id},-1)" ${q ? '' : 'disabled'} aria-label="Sacar una de ${nombre}">−</button>
          <span class="qty-num">${q}</span>
          <button class="qty-btn" onclick="changePackGusto(${g.id},1)" ${total >= n ? 'disabled' : ''} aria-label="Sumar una de ${nombre}">+</button>
        </div>
      </div>`;
  }).join('');
  const btn = document.getElementById('modalAddBtn');
  btn.disabled    = total !== n;
  btn.textContent = total === n ? 'Agregar pack al carrito' : `Elegí ${n - total} ${n - total === 1 ? 'pizza' : 'pizzas'} más`;
}

function changePackGusto(id, d) {
  if (!packProduct) return;
  const total = Object.values(packGustos).reduce((a, b) => a + b, 0);
  if (d > 0 && total >= packProduct.armar.cantidad) return;
  const q = Math.max(0, (packGustos[id] || 0) + d);
  if (q) packGustos[id] = q;
  else delete packGustos[id];
  renderPackBuilder();
}

function closeModal()      { document.getElementById('productModal').classList.remove('open'); }
function changeModalQty(d) { modalQtyVal = Math.max(1, modalQtyVal + d); document.getElementById('modalQty').textContent = modalQtyVal; }

// ===== CATERING =====
async function submitCatering() {
  const name   = document.getElementById('ctName').value.trim();
  const phone  = document.getElementById('ctPhone').value.trim();
  const zone   = document.getElementById('ctZone').value.trim();
  const guests = document.getElementById('ctGuests').value.trim();
  const type   = document.getElementById('ctType').value;
  const labels = { pizza_party: 'Pizza party', pizza_premium: 'Pizza premium', asado: 'Asado', menu_medida: 'Menú a medida' };
  if (!name || !phone || !zone || !guests || !type) { showToast('❌ Completá todos los campos'); return; }
  const fecha = new Date().toLocaleDateString('es-AR');
  // Abrir WhatsApp antes del await para que el navegador no bloquee el popup
  const msg = encodeURIComponent('Hola El de Siempre! Quiero consultar por un evento.\nNombre: ' + name + '\nZona: ' + zone + '\nPersonas: ' + guests + '\nTipo: ' + labels[type] + '\nTel: ' + phone);
  window.open('https://wa.me/' + WA_NUMBER + '?text=' + msg, '_blank');
  const lead  = { name, phone, zone, guests, type: labels[type], date: fecha };
  const { error } = await sb.from('catering_leads').insert(lead);
  if (error) console.error('Catering insert error:', error);
  ['ctName', 'ctPhone', 'ctZone', 'ctGuests'].forEach(id => document.getElementById(id).value = '');
  document.getElementById('ctType').value = '';
  showToast('✓ Consulta enviada!');
  setTimeout(() => showPage('home'), 1800);
}

async function loadAdminCatering() {
  const tbody = document.getElementById('cateringBody');
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:16px;color:var(--gray)">Cargando...</td></tr>';
  const { data: leads } = await sb.from('catering_leads').select('*').order('created_at', { ascending: false });
  tbody.innerHTML = leads && leads.length
    ? leads.map(l => `<tr><td><b>${l.name}</b></td><td>${l.phone}</td><td>${l.zone}</td><td>${l.guests}</td><td><span class="tag-catering">${l.type}</span></td><td>${l.date || '—'}</td></tr>`).join('')
    : '<tr><td colspan="6" style="color:var(--gray);text-align:center;padding:18px">Sin consultas todavía</td></tr>';
}

// ===== REVENDEDORES (página mayorista) =====
async function submitMayorista() {
  const name     = document.getElementById('mwName').value.trim();
  const phone    = document.getElementById('mwPhone').value.trim();
  const business = document.getElementById('mwBusiness').value;
  const zone     = document.getElementById('mwZone').value.trim();
  const type     = document.getElementById('mwType').value;
  const perfiles = { negocio: 'Negocio', empresa: 'Empresa', persona: 'Persona' };
  const labels = { kiosco: 'Kiosco / Almacén', rotiseria: 'Rotisería / Vianditas', restaurante: 'Restaurante / Bar', revendedor: 'Revendedor', otro: 'Otro' };
  if (!name || !phone || !business || !zone || !type) { showToast('❌ Completá todos los campos'); return; }
  const fecha = new Date().toLocaleDateString('es-AR');
  // Abrir WhatsApp antes del await para que el navegador no bloquee el popup
  const msg = encodeURIComponent('Hola El de Siempre! Quiero ser revendedor.\nNombre: ' + name + '\nSoy: ' + perfiles[business] + '\nZona: ' + zone + '\nTipo: ' + labels[type] + '\nTel: ' + phone);
  window.open('https://wa.me/' + WA_NUMBER + '?text=' + msg, '_blank');
  const lead  = { name, phone, business: perfiles[business], zone, type: labels[type], date: fecha };
  const { error } = await sb.from('mayorista_leads').insert(lead);
  if (error) console.error('Mayorista insert error:', error);
  ['mwName', 'mwPhone', 'mwBusiness', 'mwZone'].forEach(id => document.getElementById(id).value = '');
  document.getElementById('mwType').value = '';
  showToast('✓ Consulta enviada!');
  setTimeout(() => showPage('home'), 1800);
}

async function loadAdminMayorista() {
  const tbody = document.getElementById('mayoristaBody');
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:16px;color:var(--gray)">Cargando...</td></tr>';
  const { data: leads } = await sb.from('mayorista_leads').select('*').order('created_at', { ascending: false });
  tbody.innerHTML = leads && leads.length
    ? leads.map(l => `<tr><td><b>${l.name}</b></td><td>${l.phone}</td><td>${l.business}</td><td>${l.zone}</td><td><span class="tag-catering">${l.type}</span></td><td>${l.date || '—'}</td></tr>`).join('')
    : '<tr><td colspan="6" style="color:var(--gray);text-align:center;padding:18px">Sin consultas todavía</td></tr>';
}

// ===== AUTH =====
function switchAuth(type, btn) {
  document.querySelectorAll('.auth-tab').forEach(x => x.classList.remove('active'));
  btn.classList.add('active');
  document.getElementById('authLogin').style.display    = type === 'login'    ? 'block' : 'none';
  document.getElementById('authRegister').style.display = type === 'register' ? 'block' : 'none';
  document.getElementById('authForgot').style.display   = 'none';
}

function showForgot() {
  document.querySelector('.auth-toggle').style.display  = 'none';
  document.getElementById('authLogin').style.display    = 'none';
  document.getElementById('authRegister').style.display = 'none';
  document.getElementById('authForgot').style.display   = 'block';
  document.getElementById('forgotForm').style.display   = 'block';
  document.getElementById('forgotSent').style.display   = 'none';
  const email = document.getElementById('loginEmail').value.trim();
  if (email) document.getElementById('forgotEmail').value = email;
}

function hideForgot() {
  document.querySelector('.auth-toggle').style.display = 'flex';
  switchAuth('login', document.querySelector('.auth-tab'));
}

async function doForgotPassword() {
  const email = document.getElementById('forgotEmail').value.trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) { showToast('❌ Ingresá un email válido'); return; }
  const btn = document.getElementById('forgotBtn');
  btn.disabled = true; btn.textContent = 'Enviando...';
  try {
    // Siempre mostramos el mismo mensaje, exista o no el mail (por seguridad)
    const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
    if (error) console.error('resetPasswordForEmail error:', error);
  } catch (e) {
    console.error('doForgotPassword error:', e);
  } finally {
    btn.disabled = false; btn.textContent = 'Enviarme el link →';
  }
  document.getElementById('forgotForm').style.display = 'none';
  document.getElementById('forgotSent').style.display = 'block';
}

function showResetPage(expired) {
  showPage('reset');
  document.getElementById('resetForm').style.display    = expired ? 'none' : 'block';
  document.getElementById('resetExpired').style.display = expired ? 'block' : 'none';
}

async function doResetPassword() {
  const pass  = document.getElementById('resetPass').value;
  const pass2 = document.getElementById('resetPass2').value;
  if (pass.length < 8) { showToast('❌ La contraseña debe tener al menos 8 caracteres'); return; }
  if (pass !== pass2)  { showToast('❌ Las contraseñas no coinciden'); return; }
  const btn = document.getElementById('resetBtn');
  btn.disabled = true; btn.textContent = 'Guardando...';
  try {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) { showResetPage(true); return; }
    const { error } = await sb.auth.updateUser({ password: pass });
    if (error) {
      console.error('updateUser error:', error);
      showToast(error.message.toLowerCase().includes('different')
        ? '❌ La contraseña nueva tiene que ser distinta a la anterior'
        : '❌ No pudimos guardar la contraseña, intentá de nuevo');
      return;
    }
    document.getElementById('resetPass').value  = '';
    document.getElementById('resetPass2').value = '';
    showToast('✓ Contraseña actualizada');
    showPage('account');
  } catch (e) {
    console.error('doResetPassword error:', e);
    showToast('❌ Error inesperado, intentá de nuevo');
  } finally {
    btn.disabled = false; btn.textContent = 'Guardar contraseña →';
  }
}

async function doLogin() {
  const email = document.getElementById('loginEmail').value.trim().toLowerCase();
  const pass  = document.getElementById('loginPass').value;
  if (!email || !pass) { showToast('❌ Ingresá tu email y contraseña'); return; }
  if (!sb) { showToast('❌ Error de conexión, recargá la página'); return; }
  try {
    const { data, error } = await sb.auth.signInWithPassword({ email, password: pass });
    if (error) {
      const msg = error.status === 422 || error.message.toLowerCase().includes('confirm')
        ? '❌ Confirmá tu email antes de ingresar'
        : '❌ Email o contraseña incorrectos';
      showToast(msg);
      return;
    }
    if (data?.user) await loadCurrentUser(data.user);
    showToast('✓ Sesión iniciada');
    showPage('account');
  } catch (e) {
    console.error('doLogin error:', e);
    showToast('❌ Error inesperado, intentá de nuevo');
  }
}

async function doRegister() {
  const name      = document.getElementById('regName').value.trim();
  const last      = document.getElementById('regLast').value.trim();
  const email     = document.getElementById('regEmail').value.trim().toLowerCase();
  const phone     = document.getElementById('regPhone').value.trim();
  const zone      = document.getElementById('regZone').value;
  const zoneOther = document.getElementById('regZoneOther').value.trim();
  const pass      = document.getElementById('regPass').value;
  const errEl     = document.getElementById('emailError');
  errEl.style.display = 'none';
  if (!name || !email || !zone || !pass)  { showToast('❌ Completá los campos obligatorios'); return; }
  if (pass.length < 8)                    { showToast('❌ La contraseña debe tener al menos 8 caracteres'); return; }
  const finalZone = zone === 'Otra zona' ? zoneOther || 'Otra zona' : zone;
  const { data, error } = await sb.auth.signUp({
    email,
    password: pass,
    options: { data: { name, last, phone, zone: finalZone } },
  });
  if (error) {
    if (error.message.toLowerCase().includes('already')) errEl.style.display = 'block';
    showToast('❌ ' + error.message);
    return;
  }
  if (data.session) {
    // Crear perfil con los datos exactos del formulario (evita race condition con onAuthStateChange)
    await sb.from('profiles').upsert({
      id:    data.user.id,
      email: data.user.email,
      name,
      last,
      phone,
      zone:  finalZone,
    });
    currentUser = { id: data.user.id, email: data.user.email, name, last, phone, zone: finalZone };
    updateNavForUser();
    showToast('✓ Cuenta creada exitosamente');
    setTimeout(() => showPage('account'), 500);
  } else {
    showToast('✓ Revisá tu email para confirmar la cuenta');
    setTimeout(() => showPage('home'), 2500);
  }
}

function updateNavForUser() {
  if (!currentUser) return;
  const nameVal  = currentUser.name  || '';
  const lastVal  = currentUser.last  || '';
  const emailVal = currentUser.email || '';
  const phoneVal = currentUser.phone || '';
  const zoneVal  = currentUser.zone  || '';

  // Actualizar botón de nav
  const navBtn = document.getElementById('navAuthBtn');
  if (navBtn) {
    navBtn.textContent = nameVal || 'Mi cuenta';
    navBtn.onclick = () => showPage('account');
  }

  const avatar = document.getElementById('acctAvatar');
  if (avatar) avatar.textContent = (nameVal[0] || 'U').toUpperCase();
  const acctName = document.getElementById('acctName');
  if (acctName) acctName.textContent = nameVal;
  const acctZone = document.getElementById('acctZone');
  if (acctZone) acctZone.textContent = zoneVal || 'Sin zona';
  ['profName', 'profLast', 'profEmail', 'profPhone', 'profZone'].forEach((id, i) => {
    const el = document.getElementById(id);
    if (el) el.value = [nameVal, lastVal, emailVal, phoneVal, zoneVal][i];
  });
}

function resetNav() {
  const navBtn = document.getElementById('navAuthBtn');
  if (navBtn) {
    navBtn.textContent = 'Ingresar';
    navBtn.onclick = () => showPage('auth');
  }
}

async function logout() {
  await sb.auth.signOut();
  currentUser = null;
  isAdmin = false;
  myAddresses = [];
  myOrders = [];
  resetNav();
  showPage('home');
  showToast('Sesión cerrada');
}

async function saveProfile() {
  if (!currentUser) return;
  const name  = document.getElementById('profName').value.trim();
  const last  = document.getElementById('profLast').value.trim();
  const phone = document.getElementById('profPhone').value.trim();
  if (!name) { showToast('❌ El nombre no puede estar vacío'); return; }
  const { error } = await sb.from('profiles').update({ name, last, phone }).eq('id', currentUser.id);
  if (error) { showToast('❌ Error al guardar'); return; }
  currentUser.name  = name;
  currentUser.last  = last;
  currentUser.phone = phone;
  showToast('✓ Perfil actualizado');
}

async function showAccountTab(tab, el) {
  document.querySelectorAll('.account-nav-item').forEach(x => x.classList.remove('active'));
  el.classList.add('active');
  document.querySelectorAll('#accountContent>div').forEach(x => x.style.display = 'none');
  document.getElementById('tab-' + tab).style.display = 'block';
  if (tab === 'addresses') {
    document.getElementById('addressForm').style.display = 'none';
    document.getElementById('addressList').innerHTML = '<p style="color:var(--gray);font-size:14px">Cargando...</p>';
    await loadAddresses();
    renderAddresses();
  }
  if (tab === 'favorites') {
    document.getElementById('favoritesGrid').innerHTML = products.slice(0, 4).map(productCard).join('');
  }
  if (tab === 'orders') {
    const el2 = document.getElementById('myOrdersList');
    el2.innerHTML = '<p style="color:var(--gray);font-size:14px">Cargando...</p>';
    if (!currentUser) {
      el2.innerHTML = '<p style="color:var(--gray);font-size:14px">Iniciá sesión para ver tus pedidos.</p>';
      return;
    }
    // Solo los pedidos de esta cuenta (antes también buscaba por nombre y podía mostrar pedidos de otra persona)
    myOrders = currentUser.demo ? pedidosDeEjemplo : await selectOrders({ user_id: currentUser.id });
    renderMyOrders();
  }
}

function renderMyOrders() {
  const el = document.getElementById('myOrdersList');
  el.innerHTML = myOrders.length
    ? myOrders.map((o, i) => `
      <div class="order-row order-row-click" onclick="openMyOrder(${i})">
        <div style="min-width:0">
          <div style="font-weight:500">${escapeHtml(o.id)}</div>
          <div class="order-row-items">${escapeHtml(parseOrderItems(o).map(it => it.name + ' x' + it.qty).join(', '))}</div>
          <div style="font-size:12px;color:var(--gray)">${escapeHtml(o.date)} · ${escapeHtml(o.zone || '—')}</div>
        </div>
        <div style="text-align:right;flex-shrink:0">
          <div class="order-status ${statusClass(o.status)}">${statusLabel(o.status)}</div>
          <div style="font-weight:600;font-size:13px;margin-top:3px">$${Number(o.total).toLocaleString('es-AR')}</div>
          <div class="order-row-more">Ver detalle ›</div>
          <button class="order-repeat-btn" onclick="event.stopPropagation();repeatOrder(${i})">↻ Repetir pedido</button>
          ${pedidoCancelable(o) ? `<button class="order-cancel-link" onclick="event.stopPropagation();cancelarDesdeLista(${i})">Cancelar pedido</button>` : ''}
        </div>
      </div>`).join('')
    : '<p style="color:var(--gray);font-size:14px">Todavía no tenés pedidos.</p>';
}

function openMyOrder(i) {
  if (!myOrders[i]) return;
  openOrderDetail(myOrders[i], true);
  const actions = document.getElementById('odActions');
  actions.innerHTML = `<button class="btn-full" onclick="repeatOrder(${i})">↻ Repetir pedido</button>`;
  actions.style.display = 'block';
  const o = myOrders[i];
  if (pedidoCancelable(o)) mostrarCancelar(o, o.clave_cliente);
}

// ===== CANCELAR UN PEDIDO (el cliente, hasta que se entrega) =====
// La base decide si se puede (supabase/cancelaciones.sql): con cuenta, por ser su pedido; sin cuenta, con la clave
// que guardó este navegador al confirmar. Si el SQL no está corrido o algo falla, se ofrece cancelar por WhatsApp.
function nuevaClavePedido() {
  try { if (crypto.randomUUID) return crypto.randomUUID(); } catch (e) { /* navegador viejo */ }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

let pedidoACancelar = null;   // { pedido, clave }

async function consultarEstadoPedido(id, clave) {
  if (MODO_PRUEBA) return null;
  const { data, error } = await sb.rpc('estado_pedido', { p_id: id, p_clave: clave });
  if (error || !data) return null;
  return data;
}

async function abrirUltimoPedido() {
  const u = storageGet(LAST_ORDER_KEY);
  if (!u || !u.pedido) return;
  closeCart();
  const pedido = { ...u.pedido };
  const estado = await consultarEstadoPedido(u.id, u.clave || null);
  if (estado && estado.estado) pedido.status = estado.estado;
  openOrderDetail(pedido, true);
  const actions = document.getElementById('odActions');
  actions.innerHTML = '';
  actions.style.display = 'block';
  if (u.clave && puedeCancelar(pedido.status)) mostrarCancelar(pedido, u.clave);
  else actions.style.display = 'none';
}

function mostrarCancelar(pedido, clave) {
  pedidoACancelar = { pedido, clave };
  const actions = document.getElementById('odActions');
  actions.querySelector('#odCancel')?.remove();
  const box = document.createElement('div');
  box.id = 'odCancel';
  box.innerHTML = `<button class="order-cancel-btn" onclick="pedirConfirmacionCancelar()">Cancelar pedido</button>`;
  actions.appendChild(box);
  actions.style.display = 'block';
}

function cancelarDesdeLista(i) {
  openMyOrder(i);
  if (pedidoCancelable(myOrders[i])) pedirConfirmacionCancelar();
}

function pedirConfirmacionCancelar() {
  const box = document.getElementById('odCancel');
  if (!box || !pedidoACancelar) return;
  box.innerHTML = `
    <div class="order-cancel-confirm">
      ¿Cancelamos el pedido <b>${escapeHtml(pedidoACancelar.pedido.id)}</b>? Contanos por qué:
      <div class="cancel-motivos">
        ${MOTIVOS_CANCELACION.map((m, i) => `<label class="cancel-motivo"><input type="radio" name="cancelMotivo" value="${i}" onchange="elegirMotivo()"> ${escapeHtml(m)}</label>`).join('')}
      </div>
      <input class="form-input" id="cancelMotivoOtro" placeholder="Contanos brevemente" maxlength="200" style="display:none;margin-top:6px">
      <button class="order-cancel-btn" id="odCancelYes" onclick="cancelarPedidoCliente()" disabled>Sí, cancelar el pedido</button>
      <button class="btn-nav" style="width:100%;margin-top:8px" onclick="mostrarCancelar(pedidoACancelar.pedido, pedidoACancelar.clave)">No, dejarlo como está</button>
    </div>`;
}

function elegirMotivo() {
  const i = Number(document.querySelector('input[name="cancelMotivo"]:checked')?.value);
  const otro = document.getElementById('cancelMotivoOtro');
  if (otro) otro.style.display = MOTIVOS_CANCELACION[i] === 'Otro motivo' ? 'block' : 'none';
  const btn = document.getElementById('odCancelYes');
  if (btn) btn.disabled = isNaN(i);
}

function motivoElegido() {
  const i = Number(document.querySelector('input[name="cancelMotivo"]:checked')?.value);
  const m = MOTIVOS_CANCELACION[i];
  if (!m) return null;
  if (m !== 'Otro motivo') return m;
  const txt = document.getElementById('cancelMotivoOtro')?.value.trim();
  return txt ? 'Otro: ' + txt : m;
}

// Después de cancelar: botón para que el cliente nos avise por WhatsApp con el pedido ya escrito
function botonAvisoWhatsapp(pedido, motivo) {
  const total = pedido.total != null ? ' (' + money(pedido.total) + ')' : '';
  const msg = encodeURIComponent(`Hola! Cancelé mi pedido ${pedido.id}${total} desde la web.${motivo ? '\nMotivo: ' + motivo : ''}\nNo lo preparen, gracias!`);
  const clickPrueba = MODO_PRUEBA ? ` onclick="event.preventDefault();showToast('En la web real esto abre WhatsApp con el mensaje escrito', 4000)"` : '';
  return `<a class="wa-confirm-btn cancel-wa-btn" href="https://wa.me/${WA_NUMBER}?text=${msg}" target="_blank" rel="noopener"${clickPrueba}>💬 Avisanos por WhatsApp así no preparamos tu pedido</a>`;
}

// ----- Vista de prueba: entrar como un cliente de ejemplo para ver "Mis pedidos" -----
const pedidosDeEjemplo = [
  { id: '#EDS-10421', clave_cliente: 'ejemplo', date: '17/12/2026', status: 'Recibido', zone: 'Nordelta', direccion: 'Av. de los Lagos 7000 - Nordelta', total: 63500, ship: 3500, discount: 0,
    items: 'Pizza Muzzarella x3, Pizza Provolone x2', items_detalle: [{ id: 4, name: 'Pizza Muzzarella', qty: 3, price: 11000 }, { id: 8, name: 'Pizza Provolone', qty: 2, price: 12500 }] },
  { id: '#EDS-10388', clave_cliente: 'ejemplo', date: '16/12/2026', status: 'En preparación', zone: 'Retiro en local', direccion: 'Retiro en local', total: 49500, ship: 0, discount: 0,
    items: 'Muzzarella x5 x1', items_detalle: [{ id: 1, name: 'Muzzarella x5', qty: 1, price: 49500 }] },
  { id: '#EDS-10395', clave_cliente: 'ejemplo', date: '16/12/2026', status: 'En camino', zone: 'Tigre', direccion: 'Liniers 1200 - Tigre', total: 26500, ship: 3500, discount: 0,
    items: 'Pizza Jamón y morrón x1, Pizza Muzzarella x1', items_detalle: [{ id: 9, name: 'Pizza Jamón y morrón', qty: 1, price: 12500 }, { id: 4, name: 'Pizza Muzzarella', qty: 1, price: 11000 }] },
  { id: '#EDS-10102', date: '11/12/2026', status: 'Entregado', zone: 'Nordelta', direccion: 'Av. de los Lagos 7000 - Nordelta', total: 41180, ship: 3500, discount: 0,
    items: 'Empanadas Carne a cuchillo x1, Pizza 4 quesos x2', items_detalle: [{ id: 19, name: 'Empanadas Carne a cuchillo', qty: 1, price: 15180 }, { id: 10, name: 'Pizza 4 quesos', qty: 2, price: 12500 }] },
  { id: '#EDS-09876', date: '04/12/2026', status: CANCELADO_CLIENTE, zone: 'Nordelta', direccion: 'Av. de los Lagos 7000 - Nordelta', total: 26500, ship: 3500, discount: 0,
    items: 'Pizza Fugazzeta x2', items_detalle: [{ id: 6, name: 'Pizza Fugazzeta', qty: 2, price: 11500 }] },
];

function verComoCliente() {
  if (!MODO_PRUEBA) return;
  currentUser = { id: 'demo', demo: true, name: 'Cliente', last: 'de ejemplo', email: 'cliente@ejemplo.com', phone: '', zone: 'Nordelta' };
  showPage('account');
}

async function cancelarPedidoCliente() {
  if (!pedidoACancelar) return;
  const { pedido, clave } = pedidoACancelar;
  const motivo = motivoElegido();
  const btn = document.getElementById('odCancelYes');
  if (btn) { btn.disabled = true; btn.textContent = 'Cancelando...'; }
  let res;
  if (MODO_PRUEBA) {
    res = { ok: true, estado: CANCELADO_CLIENTE };
  } else {
    const { data, error } = await sb.rpc('cancelar_pedido', { p_id: pedido.id, p_clave: clave, p_motivo: motivo });
    if (error) console.warn('cancelar_pedido falló:', error.message);
    res = error ? null : data;
  }
  const box = document.getElementById('odCancel');
  if (res && res.ok) {
    pedido.status = CANCELADO_CLIENTE;
    const enLista = myOrders.find(o => o.id === pedido.id);
    if (enLista) enLista.status = CANCELADO_CLIENTE;
    const u = storageGet(LAST_ORDER_KEY);
    if (u && u.id === pedido.id && u.pedido) { u.pedido.status = CANCELADO_CLIENTE; storageSet(LAST_ORDER_KEY, u); }
    document.getElementById('odMeta').innerHTML = `${escapeHtml(pedido.date || '')} · <span class="order-status ${statusClass(CANCELADO_CLIENTE)}">${CANCELADO_CLIENTE}</span>`;
    if (box) box.innerHTML = `<div class="order-cancel-note">Listo, cancelaste el pedido ${escapeHtml(pedido.id)}.</div>${botonAvisoWhatsapp(pedido, motivo)}`;
    pedido.motivo_cancelacion = motivo;
    if (document.getElementById('myOrdersList')?.offsetParent) renderMyOrders();
    showToast('✓ Pedido cancelado');
    return;
  }
  if (res && res.estado && !puedeCancelar(res.estado)) {
    // Mientras lo miraba, el negocio lo pasó a Entregado (o lo canceló)
    pedido.status = res.estado;
    document.getElementById('odMeta').innerHTML = `${escapeHtml(pedido.date || '')} · <span class="order-status ${statusClass(res.estado)}">${statusLabel(res.estado)}</span>`;
    if (box) box.innerHTML = `<div class="order-cancel-note">Este pedido ya está ${escapeHtml(statusLabel(res.estado).toLowerCase())}, así que no se puede cancelar desde acá.</div>`;
    return;
  }
  // Sin clave, sin el SQL corrido o sin conexión: que lo pida por WhatsApp
  const msg = encodeURIComponent(`Hola! Quiero cancelar mi pedido ${pedido.id}.`);
  if (box) box.innerHTML = `<div class="order-cancel-note">No pudimos cancelarlo desde acá. Escribinos y lo cancelamos nosotros:</div>
    <a class="wa-confirm-btn" style="display:block;text-align:center;margin-top:8px" href="https://wa.me/${WA_NUMBER}?text=${msg}" target="_blank" rel="noopener">💬 Cancelar por WhatsApp</a>`;
}

// ===== DIRECCIONES =====
async function loadAddresses() {
  if (!currentUser) { myAddresses = []; return; }
  const { data, error } = await sb.from('addresses').select('*').eq('user_id', currentUser.id)
    .order('predeterminada', { ascending: false }).order('created_at', { ascending: true });
  if (error) {
    console.warn('addresses no disponible:', error.message);
    addressesAvailable = false;
    myAddresses = [];
    return;
  }
  addressesAvailable = true;
  myAddresses = data || [];
}

function deliveryZoneOptions(selected) {
  return '<option value="">Seleccioná la zona...</option>' + Object.entries(ZONES)
    .filter(([, z]) => !z.pickup)
    .map(([key, z]) => `<option value="${key}" ${key === selected ? 'selected' : ''}>${z.name}</option>`).join('');
}

function renderAddresses() {
  const list = document.getElementById('addressList');
  const addBtn = document.getElementById('addAddressBtn');
  if (!addressesAvailable) {
    list.innerHTML = '<p style="color:var(--gray);font-size:14px">Las direcciones guardadas todavía no están disponibles. Probá más tarde.</p>';
    addBtn.style.display = 'none';
    return;
  }
  addBtn.style.display = document.getElementById('addressForm').style.display === 'none' ? 'block' : 'none';
  if (!myAddresses.length) {
    const legacy = currentUser?.street ? formatAddress({ ...splitStreetNumber(currentUser.street), piso_depto: currentUser.depto, localidad: currentUser.city, referencia: currentUser.delivery_notes }) : '';
    list.innerHTML = legacy
      ? `<div class="address-card">
          <div class="address-card-sub">Usaste esta dirección en una compra anterior:</div>
          <div class="address-card-text" style="margin-top:4px">${escapeHtml(legacy)}</div>
          <div class="address-card-actions"><button onclick="openAddressForm(null, true)">Guardarla en Mis direcciones</button></div>
        </div>`
      : '<p style="color:var(--gray);font-size:14px;margin-bottom:12px">Todavía no guardaste direcciones.</p>';
    return;
  }
  list.innerHTML = myAddresses.map(a => `
    <div class="address-card${a.predeterminada ? ' is-default' : ''}">
      <div class="address-card-text">${escapeHtml(formatAddress({ ...a, referencia: '' }))}${a.predeterminada ? '<span class="default-badge">Predeterminada</span>' : ''}</div>
      <div class="address-card-sub">${escapeHtml(ZONES[a.zona]?.name || 'Sin zona')}${a.referencia ? ' · Ref: ' + escapeHtml(a.referencia) : ''}</div>
      <div class="address-card-actions">
        <button onclick="openAddressForm('${a.id}')">Editar</button>
        ${a.predeterminada ? '' : `<button onclick="setDefaultAddress('${a.id}')">Marcar como predeterminada</button>`}
        <button class="danger" onclick="deleteAddress('${a.id}')">Borrar</button>
      </div>
    </div>`).join('');
}

function openAddressForm(id = null, fromLegacy = false) {
  editingAddressId = id;
  const a = id ? myAddresses.find(x => x.id === id)
    : fromLegacy ? { ...splitStreetNumber(currentUser?.street), piso_depto: currentUser?.depto, localidad: currentUser?.city, referencia: currentUser?.delivery_notes,
                     zona: Object.keys(ZONES).find(k => ZONES[k].name === currentUser?.zone && !ZONES[k].pickup) || '' }
    : {};
  const zonaDefault = a?.zona || Object.keys(ZONES).find(k => ZONES[k].name === currentUser?.zone && !ZONES[k].pickup) || '';
  document.getElementById('addressFormTitle').textContent = id ? 'Editar dirección' : 'Nueva dirección';
  document.getElementById('adCalle').value     = a?.calle || '';
  document.getElementById('adNumero').value    = a?.numero || '';
  document.getElementById('adDepto').value     = a?.piso_depto || '';
  document.getElementById('adLocalidad').value = a?.localidad || '';
  document.getElementById('adRef').value       = a?.referencia || '';
  document.getElementById('adZona').innerHTML  = deliveryZoneOptions(zonaDefault);
  document.getElementById('adDefault').checked = id ? !!a?.predeterminada : !myAddresses.length;
  document.getElementById('addressForm').style.display = 'block';
  document.getElementById('addAddressBtn').style.display = 'none';
  document.getElementById('addressForm').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function closeAddressForm() {
  editingAddressId = null;
  document.getElementById('addressForm').style.display = 'none';
  renderAddresses();
}

// Deja una sola predeterminada por usuario
async function clearDefaultAddress() {
  return sb.from('addresses').update({ predeterminada: false }).eq('user_id', currentUser.id).eq('predeterminada', true);
}

async function saveAddress() {
  if (!currentUser) return;
  const data = {
    calle:      document.getElementById('adCalle').value.trim(),
    numero:     document.getElementById('adNumero').value.trim(),
    piso_depto: document.getElementById('adDepto').value.trim(),
    localidad:  document.getElementById('adLocalidad').value.trim(),
    referencia: document.getElementById('adRef').value.trim(),
    zona:       document.getElementById('adZona').value,
    predeterminada: document.getElementById('adDefault').checked || !myAddresses.length,
  };
  if (!data.calle || !data.numero) { showToast('❌ Completá calle y número'); return; }
  if (!data.zona)                   { showToast('❌ Elegí la zona de entrega'); return; }
  const btn = document.getElementById('adSaveBtn');
  btn.disabled = true; btn.textContent = 'Guardando...';
  try {
    if (data.predeterminada) await clearDefaultAddress();
    const { error } = editingAddressId
      ? await sb.from('addresses').update(data).eq('id', editingAddressId)
      : await sb.from('addresses').insert({ ...data, user_id: currentUser.id });
    if (error) { console.error('saveAddress error:', error); showToast('❌ No pudimos guardar la dirección'); return; }
    await loadAddresses();
    showToast('✓ Dirección guardada');
    closeAddressForm();
  } finally {
    btn.disabled = false; btn.textContent = 'Guardar dirección';
  }
}

async function setDefaultAddress(id) {
  await clearDefaultAddress();
  const { error } = await sb.from('addresses').update({ predeterminada: true }).eq('id', id);
  if (error) { showToast('❌ No pudimos actualizar la dirección'); return; }
  await loadAddresses();
  renderAddresses();
  showToast('✓ Dirección predeterminada actualizada');
}

async function deleteAddress(id) {
  if (!confirm('¿Borrar esta dirección?')) return;
  const wasDefault = myAddresses.find(a => a.id === id)?.predeterminada;
  const { error } = await sb.from('addresses').delete().eq('id', id);
  if (error) { showToast('❌ No pudimos borrar la dirección'); return; }
  await loadAddresses();
  // Si borró la predeterminada, pasa a serlo la primera que quede
  if (wasDefault && myAddresses.length) {
    await sb.from('addresses').update({ predeterminada: true }).eq('id', myAddresses[0].id);
    await loadAddresses();
  }
  renderAddresses();
  showToast('✓ Dirección borrada');
}

// ----- Direcciones en el checkout -----
function renderCheckoutAddresses() {
  const wrap   = document.getElementById('savedAddresses');
  const fields = document.getElementById('newAddressFields');
  const saved  = currentUser && addressesAvailable ? myAddresses : [];
  document.getElementById('ckSaveAddressRow').style.display = currentUser && addressesAvailable ? 'flex' : 'none';
  if (!saved.length) {
    wrap.style.display = 'none';
    fields.style.display = 'block';
    return;
  }
  wrap.style.display = 'flex';
  wrap.innerHTML = saved.map(a => `
    <div class="pay-opt${selectedAddressId === a.id ? ' selected' : ''}" onclick="selectCheckoutAddress('${a.id}')">
      <span style="font-size:17px">${selectedAddressId === a.id ? '🔘' : '⚪'}</span>
      <div class="addr-opt-text">
        <div style="font-weight:500">${escapeHtml(formatAddress({ ...a, referencia: '' }))}</div>
        <div style="font-size:11px;color:var(--gray)">${escapeHtml(ZONES[a.zona]?.name || 'Sin zona')}${a.predeterminada ? ' · Predeterminada' : ''}</div>
      </div>
    </div>`).join('') + `
    <div class="pay-opt${selectedAddressId === null ? ' selected' : ''}" onclick="selectCheckoutAddress(null)">
      <span style="font-size:17px">${selectedAddressId === null ? '🔘' : '⚪'}</span>
      <div style="font-weight:500">＋ Usar otra dirección</div>
    </div>`;
  fields.style.display = selectedAddressId === null ? 'block' : 'none';
}

function selectCheckoutAddress(id) {
  selectedAddressId = id;
  const a = id ? myAddresses.find(x => x.id === id) : null;
  // La dirección guardada trae su zona: el costo de envío se calcula solo
  if (a?.zona && ZONES[a.zona] && a.zona !== selectedZoneKey) {
    document.getElementById('zoneSelect').value = a.zona;
    onZoneChange();
  }
  renderCheckoutAddresses();
}

function getCheckoutAddress() {
  if (selectedAddressId) {
    const a = myAddresses.find(x => x.id === selectedAddressId);
    if (a) return a;
  }
  return {
    calle:      document.getElementById('ckStreet').value.trim(),
    numero:     document.getElementById('ckNumber').value.trim(),
    piso_depto: document.getElementById('ckDepto').value.trim(),
    localidad:  document.getElementById('ckCity').value.trim(),
    referencia: document.getElementById('ckNotes').value.trim(),
  };
}

// Después de confirmar: guarda la dirección nueva si el usuario lo pidió (sin duplicar)
async function saveCheckoutAddress(addr) {
  if (!currentUser || !addressesAvailable || selectedAddressId) return;
  if (!document.getElementById('ckSaveAddress').checked) return;
  if (myAddresses.some(a => sameAddress(a, addr))) return;
  try {
    const { error } = await sb.from('addresses').insert({ ...addr, zona: selectedZoneKey, user_id: currentUser.id, predeterminada: !myAddresses.length });
    if (error) console.error('saveCheckoutAddress error:', error);
    await loadAddresses();
  } catch (e) {
    console.error('saveCheckoutAddress error:', e);
  }
}

// ===== ADMIN =====
// El admin entra con un usuario de Supabase que esté en la tabla admins (ver supabase/seguridad.sql)
async function doAdminLogin() {
  const email = document.getElementById('adminEmail').value.trim().toLowerCase();
  const pass  = document.getElementById('adminPass').value;
  if (!email || !pass) { showToast('❌ Ingresá email y contraseña'); return; }
  const btn = document.getElementById('adminLoginBtn');
  btn.disabled = true; btn.textContent = 'Ingresando...';
  try {
    const { data, error } = await sb.auth.signInWithPassword({ email, password: pass });
    if (error) { showToast('❌ Email o contraseña incorrectos'); return; }
    const admin = await checkIsAdmin();
    if (admin !== true) {
      await sb.auth.signOut();
      currentUser = null; isAdmin = false; resetNav();
      showToast(admin === null ? '❌ El acceso de admin todavía no está activado' : '❌ Esta cuenta no tiene acceso al panel');
      return;
    }
    if (data?.user) await loadCurrentUser(data.user);
    isAdmin = true;
    document.getElementById('adminPass').value = '';
    showToast('✓ Bienvenido al panel');
    showPage('admin');
  } catch (e) {
    console.error('doAdminLogin error:', e);
    showToast('❌ Error inesperado, intentá de nuevo');
  } finally {
    btn.disabled = false; btn.textContent = 'Acceder →';
  }
}

async function showAdminTab(tab, el) {
  document.querySelectorAll('.admin-nav-item').forEach(x => x.classList.remove('active'));
  el.classList.add('active');
  ['Dashboard', 'Products', 'Promos', 'Orders', 'Customers', 'Catering', 'Mayorista', 'Videos'].forEach(t => {
    const e = document.getElementById('admin' + t);
    if (e) e.style.display = 'none';
  });
  const target = document.getElementById('admin' + tab.charAt(0).toUpperCase() + tab.slice(1));
  if (target) target.style.display = 'block';
  if (tab === 'customers')  renderCustomersTable();
  if (tab === 'orders')     renderAllOrdersTable();
  if (tab === 'promos')     loadAdminPromos();
  if (tab === 'catering')   loadAdminCatering();
  if (tab === 'mayorista')  loadAdminMayorista();
}

// ===== ADMIN: PROMOCIONES =====
let adminPromos = [];
let editingPromoId = null;
const DIAS_ORDEN = [1, 2, 3, 4, 5, 6, 0];   // en el formulario la semana arranca el lunes

async function loadAdminPromos() {
  const el = document.getElementById('promoAdminList');
  const { data, error } = await sb.from('promociones').select('*').order('created_at', { ascending: false });
  if (error) {
    el.innerHTML = '<div class="section-card" style="font-size:13px;color:var(--gray)">Las promociones todavía no están activadas: falta correr <strong>supabase/promociones.sql</strong> en Supabase (ver docs/PROMOCIONES.md).</div>';
    return;
  }
  adminPromos = data || [];
  renderAdminPromos();
}

function promoResumen(p) {
  const valor  = p.tipo === 'porcentaje' ? p.valor + '% OFF' : p.tipo === 'monto' ? '-' + money(p.valor) : 'Precio especial ' + money(p.valor);
  const aplica = p.aplica === 'pedido' ? 'todo el pedido'
    : p.aplica === 'categoria' ? 'categoría ' + ((CATS_DEF.find(c => c.name === p.categoria) || {}).label || p.categoria)
    : (p.productos || []).map(id => (PRODUCTOS.find(x => x.id === Number(id)) || {}).name).filter(Boolean).join(', ');
  const fechas = p.desde && p.hasta ? `del ${fechaCorta(p.desde)} al ${fechaCorta(p.hasta)}`
    : p.desde ? 'desde el ' + fechaCorta(p.desde) : p.hasta ? 'hasta el ' + fechaCorta(p.hasta) : '';
  return [
    valor + ' en ' + aplica,
    p.codigo ? 'Cupón ' + p.codigo + (p.un_uso !== false ? ' (un uso por cliente)' : '') + (p.anunciar ? ', anunciado en la home' : '') : 'Automática',
    fechas,
    p.dias?.length ? 'solo ' + textoDias(p.dias) : '',
    Number(p.minimo) > 0 ? 'compra mínima ' + money(p.minimo) : '',
  ].filter(Boolean).join(' · ');
}

function renderAdminPromos() {
  const el = document.getElementById('promoAdminList');
  if (!adminPromos.length) {
    el.innerHTML = '<div class="section-card" style="font-size:13px;color:var(--gray);text-align:center">Todavía no cargaste promociones</div>';
    return;
  }
  const estados = {
    'Activa':     ['Activa ahora', 'status-delivered'],
    'Hoy no':     ['Hoy no es su día', 'status-processing'],
    'Programada': ['Programada', 'status-processing'],
    'Vencida':    ['Vencida', 'status-cancelled'],
    'Pausada':    ['Pausada', 'status-cancelled'],
  };
  el.innerHTML = adminPromos.map(p => {
    const [label, cls] = estados[promoEstado(p)];
    return `
      <div class="section-card promo-admin-card">
        <div style="display:flex;justify-content:space-between;gap:10px;align-items:flex-start">
          <div style="font-weight:600;font-size:14px">${escapeHtml(p.nombre)}</div>
          <span class="order-status ${cls}" style="white-space:nowrap">${label}</span>
        </div>
        ${p.texto ? `<div style="font-size:13px;margin-top:4px">“${escapeHtml(p.texto)}”</div>` : ''}
        <div style="font-size:12px;color:var(--gray);margin-top:6px">${escapeHtml(promoResumen(p))}</div>
        <div style="display:flex;gap:6px;margin-top:10px;flex-wrap:wrap">
          <button class="edit-btn" onclick="openPromoForm('${p.id}')">Editar</button>
          <button class="edit-btn" onclick="togglePromoPause('${p.id}')">${p.pausada ? 'Reanudar' : 'Pausar'}</button>
          <button class="edit-btn" onclick="deletePromo('${p.id}')">Borrar</button>
        </div>
      </div>`;
  }).join('');
}

function openPromoForm(id = null) {
  const p = id ? adminPromos.find(x => x.id === id) : null;
  editingPromoId = p ? p.id : null;
  document.getElementById('promoFormTitle').textContent = p ? 'Editar promo' : 'Nueva promo';
  const f = (fid, val) => { document.getElementById(fid).value = val ?? ''; };
  f('pfNombre', p?.nombre);
  f('pfTexto',  p?.texto);
  f('pfTipo',   p?.tipo || 'porcentaje');
  f('pfValor',  p?.valor);
  f('pfAplica', p?.aplica || 'productos');
  f('pfDesde',  p?.desde);
  f('pfHasta',  p?.hasta);
  f('pfMinimo', Number(p?.minimo) > 0 ? p.minimo : '');
  f('pfCodigo', p?.codigo);
  document.getElementById('pfUnUso').checked    = p ? p.un_uso !== false : true;
  document.getElementById('pfAnunciar').checked = !!p?.anunciar;

  const elegidos = (p?.productos || []).map(Number);
  document.getElementById('pfProductos').innerHTML = products.map(x => `
    <label class="check-row"><input type="checkbox" value="${x.id}"${elegidos.includes(x.id) ? ' checked' : ''}> ${escapeHtml(x.name)} <span style="color:var(--gray);font-size:11px">${money(x.price)}</span></label>`).join('');
  document.getElementById('pfCategoria').innerHTML = '<option value="">Elegí una categoría...</option>' +
    CATS_DEF.filter(c => c.name !== 'CATERING' && catHasProducts(c.name)).map(c => `<option value="${c.name}">${c.label}</option>`).join('');
  f('pfCategoria', p?.categoria);
  const dias = (p?.dias || []).map(Number);
  document.getElementById('pfDias').innerHTML = DIAS_ORDEN.map(d => `
    <label class="promo-day"><input type="checkbox" value="${d}"${dias.includes(d) ? ' checked' : ''}><span>${DIAS_SEMANA[d].slice(0, 3)}</span></label>`).join('');

  updatePromoForm();
  const form = document.getElementById('promoForm');
  form.style.display = 'block';
  form.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function closePromoForm() {
  document.getElementById('promoForm').style.display = 'none';
  editingPromoId = null;
}

// Muestra solo los campos que corresponden a lo elegido
function updatePromoForm() {
  const tipo   = document.getElementById('pfTipo').value;
  const aplica = document.getElementById('pfAplica').value;
  document.getElementById('pfValorLabel').innerHTML = (tipo === 'porcentaje' ? 'Porcentaje' : tipo === 'monto' ? 'Monto a descontar ($)' : 'Precio especial ($)') + ' <span class="req">*</span>';
  document.getElementById('pfProductosWrap').style.display = aplica === 'productos' ? 'block' : 'none';
  document.getElementById('pfCategoriaWrap').style.display = aplica === 'categoria' ? 'block' : 'none';
  document.getElementById('pfCuponOpts').style.display     = document.getElementById('pfCodigo').value.trim() ? 'block' : 'none';
}

function readPromoForm() {
  const v = id => document.getElementById(id).value.trim();
  const aplica = v('pfAplica');
  const codigo = v('pfCodigo').toUpperCase();
  return {
    nombre:    v('pfNombre'),
    texto:     v('pfTexto'),
    tipo:      v('pfTipo'),
    valor:     Number(v('pfValor')),
    aplica,
    productos: aplica === 'productos' ? [...document.querySelectorAll('#pfProductos input:checked')].map(x => Number(x.value)) : [],
    categoria: aplica === 'categoria' ? v('pfCategoria') : '',
    desde:     v('pfDesde') || null,
    hasta:     v('pfHasta') || null,
    dias:      [...document.querySelectorAll('#pfDias input:checked')].map(x => Number(x.value)),
    minimo:    Number(v('pfMinimo')) || 0,
    codigo:    codigo || null,
    un_uso:    document.getElementById('pfUnUso').checked,
    anunciar:  !!codigo && document.getElementById('pfAnunciar').checked,
  };
}

async function savePromo() {
  const promo = readPromoForm();
  const err = validarPromo(promo);
  if (err) { showToast('❌ ' + err, 4000); return; }
  const btn = document.getElementById('pfGuardarBtn');
  btn.disabled = true;
  try {
    const { error } = editingPromoId
      ? await sb.from('promociones').update(promo).eq('id', editingPromoId)
      : await sb.from('promociones').insert(promo);
    if (error) {
      console.error('savePromo error:', error);
      showToast(error.code === '23505' ? '❌ Ya hay otra promo con ese código' : '❌ No se pudo guardar la promo', 4000);
      return;
    }
    showToast(editingPromoId ? '✓ Promo actualizada' : '✓ Promo creada');
    closePromoForm();
    await loadAdminPromos();
    loadPromos();
  } finally {
    btn.disabled = false;
  }
}

async function togglePromoPause(id) {
  const p = adminPromos.find(x => x.id === id);
  if (!p) return;
  const { error } = await sb.from('promociones').update({ pausada: !p.pausada }).eq('id', id);
  if (error) { showToast('❌ No se pudo cambiar la promo'); return; }
  showToast(p.pausada ? '✓ Promo reanudada' : '✓ Promo pausada');
  await loadAdminPromos();
  loadPromos();
}

async function deletePromo(id) {
  const p = adminPromos.find(x => x.id === id);
  if (!p) return;
  if (!confirm(`¿Borrar la promo "${p.nombre}"? No se puede deshacer. Los pedidos que ya la usaron no cambian.`)) return;
  const { error } = await sb.from('promociones').delete().eq('id', id);
  if (error) { showToast('❌ No se pudo borrar la promo'); return; }
  if (editingPromoId === id) closePromoForm();
  showToast('✓ Promo borrada');
  await loadAdminPromos();
  loadPromos();
}

async function updateAdminStats() {
  const [
    { count: userCount },
    { count: orderCount },
    { count: cateringCount },
    { count: mayoristaCount },
    { data: orders },
    { data: users },
  ] = await Promise.all([
    sb.from('profiles').select('*', { count: 'exact', head: true }),
    sb.from('orders').select('*', { count: 'exact', head: true }),
    sb.from('catering_leads').select('*', { count: 'exact', head: true }),
    sb.from('mayorista_leads').select('*', { count: 'exact', head: true }),
    sb.from('orders').select('*').order('created_at', { ascending: false }),
    sb.from('profiles').select('created_at').order('created_at', { ascending: false }),
  ]);

  const totalSales = (orders || []).filter(o => !esCancelado(o.status)).reduce((a, o) => a + (o.total || 0), 0);
  const today      = new Date().toLocaleDateString('es-AR');

  ['adminUserCount', 'cusTotal'].forEach(id => { const e = document.getElementById(id); if (e) e.textContent = userCount || 0; });
  const oc = document.getElementById('adminOrderCount');    if (oc) oc.textContent = orderCount || 0;
  const cc = document.getElementById('adminCateringCount'); if (cc) cc.textContent = cateringCount || 0;
  const mc = document.getElementById('adminMayoristaCount'); if (mc) mc.textContent = mayoristaCount || 0;
  const sm = document.getElementById('adminSalesMonth');    if (sm) sm.textContent = '$' + totalSales.toLocaleString('es-AR');
  if (document.getElementById('cusLast'))  document.getElementById('cusLast').textContent  = users && users.length ? new Date(users[0].created_at).toLocaleDateString('es-AR') : '—';
  if (document.getElementById('cusToday')) document.getElementById('cusToday').textContent = (users || []).filter(u => new Date(u.created_at).toLocaleDateString('es-AR') === today).length;

  renderOrdersInTable(orders || []);
}

async function updateOrderStatus(id, status) {
  const { error } = await sb.from('orders').update({ status }).eq('id', id);
  if (error) {
    showToast('❌ Error: ' + error.message);
    console.error('updateOrderStatus error:', error);
  } else {
    showToast('✓ Estado actualizado');
    if (status === 'Entregado') avisarStock();
  }
}

// Le avisa a la planilla CONGELADOS EDS que descuente el stock (docs/STOCK-PEDIDOS.md).
// Si el aviso falla no pasa nada: la planilla igual revisa sola cada 15 minutos.
function avisarStock() {
  if (typeof STOCK_WEBHOOK_URL === 'undefined' || !STOCK_WEBHOOK_URL || MODO_PRUEBA) return;
  fetch(STOCK_WEBHOOK_URL, { mode: 'no-cors' }).catch(e => console.warn('Aviso de stock no llegó:', e));
}

// ===== MEDIA =====
function updatePhoto(id, input) {
  if (!input.files[0]) return;
  const r = new FileReader();
  r.onload = e => {
    const p  = products.find(x => x.id === id);
    if (!p)  return;
    p.img    = e.target.result;
    const el = document.getElementById('et' + id);
    if (el)  el.innerHTML = `<img src="${e.target.result}">`;
    showToast('🖼️ Foto actualizada');
  };
  r.readAsDataURL(input.files[0]);
}

function uploadVideo(slot) {
  currentVideoSlot = slot;
  document.getElementById('videoFileInput').click();
}

function handleVideoUpload(input) {
  if (!input.files[0]) return;
  const r = new FileReader();
  r.onload = e => {
    const slot = document.getElementById('vslot' + currentVideoSlot);
    if (slot) {
      slot.innerHTML = `<video src="${e.target.result}" autoplay muted loop playsinline></video><div class="video-label">Video ${currentVideoSlot + 1}</div>`;
      slot.onclick = null;
    }
    showToast('🎬 Video subido');
  };
  r.readAsDataURL(input.files[0]);
  input.value = '';
}

function embedVideo(slot) {
  const url = document.getElementById('vidUrl' + slot)?.value.trim();
  if (!url) { showToast('❌ Ingresá una URL'); return; }
  const vslot = document.getElementById('vslot' + slot);
  if (vslot) {
    vslot.innerHTML = `<iframe src="${url}" frameborder="0" allow="autoplay;encrypted-media" allowfullscreen></iframe><div class="video-label">Video ${slot + 1}</div>`;
    vslot.onclick = null;
    showToast('✓ Video integrado');
  }
}

// ===== NAVEGACIÓN =====
function copyAlias(btn) {
  const listo = () => { btn.textContent = '✓ Copiado'; setTimeout(() => { btn.textContent = 'Copiar alias'; }, 2500); };
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText('eds.eventos').then(listo, () => showToast('Alias: eds.eventos'));
  else showToast('Alias: eds.eventos');
}

function renderZoneList() {
  const el = document.getElementById('zoneList');
  if (!el) return;
  el.innerHTML = Object.values(ZONES).filter(z => !z.pickup)
    .map(z => `<li><span>${escapeHtml(z.name)}</span><span>${money(z.cost)}</span></li>`).join('') +
    `<li class="zone-list-free"><span>Pedidos desde ${money(FREE_SHIPPING_MIN)}</span><span>Gratis</span></li>`;
}

function showPage(page) {
  if (page === 'admin' && !isAdmin) page = 'adminlogin';
  if (page === 'adminlogin' && isAdmin) page = 'admin';
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.getElementById('page-' + page).classList.add('active');
  window.scrollTo(0, 0);
  if (page === 'shop') {
    currentFilter = 'Todos';
    const title = document.getElementById('shopTitle');
    if (title) title.textContent = 'Todos los productos';
    renderShopCats(); renderShopProducts(products);
  }
  renderCartBar();
  if (page === 'admin')   { renderProductEditList(); renderAllOrdersTable(); updateAdminStats(); }
  if (page === 'account') {
    updateNavForUser();
    const firstTab = document.querySelector('.account-nav-item');
    if (firstTab) showAccountTab('orders', firstTab);
  }
}

function showToast(msg, duration = 2800) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.toggle('toast-wrap', msg.length > 38);
  t.classList.add('show');
  clearTimeout(t._t);
  t._t = setTimeout(() => t.classList.remove('show'), duration);
}

init();
