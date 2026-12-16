# Stock de pizzas: descuento automático al entregar

Cuando marcás un pedido como **Entregado** en el panel de admin, la planilla **CONGELADOS EDS** carga sola la salida en **MOV STOCK**, y **STOCK AL DIA** queda al día. No hay que cargar nada a mano para los pedidos de la web.

Cómo funciona:
- Una fila por sabor: Fecha = el día que se marcó Entregado, Tipo **Pedido semanal** (lo suma STOCK AL DIA), Cantidad en negativo, Referencia = **CLIENTE día/mes del pedido** (ej. `MIGUEL QUEROL 11/12`), Cargado por **Web**, y en Notas el número de pedido.
- Los packs cuentan las pizzas: *Muzzarella x5* descuenta 5 Muzza.
- **10 pizzas a elección**: si el pedido trae los gustos elegidos (packs armados con el carrito nuevo), se descuenta por gusto. Si no los trae, va como sabor **A definir** (−10) y hay que cambiarle el sabor a mano (o partir la fila por gusto) para que lo cuente STOCK AL DIA.
- Empanadas, tartas, milanesas y pizzas **SIN TACC** no se cargan (no están en este stock).
- Cada pedido se descuenta **una sola vez**, aunque lo marques Entregado dos veces: los ya descontados quedan en la hoja **PEDIDOS WEB DESCONTADOS**.
- La web avisa al instante; además la planilla revisa sola cada 15 minutos, por si el aviso no llegó.

> A partir de que esto esté activo, los pedidos de la **web** ya no se cargan a mano en MOV STOCK (se duplicarían). Los pedidos que entran por otro lado (WhatsApp, mayoristas) se siguen cargando como siempre.

## Activarlo (una sola vez)

Necesitás la **clave** de `supabase/planilla.sql` (la misma de la planilla de pedidos). Si no la tenés: Supabase → SQL Editor → `select clave from planilla_config;`. Si da error porque no existe la tabla, correr antes todo `supabase/planilla.sql`.

### 1. Apps Script en CONGELADOS EDS
1. Abrir **CONGELADOS EDS** → **Extensiones → Apps Script**.
2. Pegar todo `apps-script/stock-pedidos.js` en `Código.gs` y guardar (💾).
3. **Configuración del proyecto** (engranaje) → **Propiedades del script → Agregar propiedad**: `CLAVE_PLANILLA` = la clave. Guardar.
4. Volver al editor, elegir **`instalar`** → **Ejecutar** y dar los permisos (cuenta → *Configuración avanzada* → *Ir a … (no seguro)* → **Permitir**).
   Crea la hoja **PEDIDOS WEB DESCONTADOS** y anota ahí los pedidos que **ya** figuran Entregado, para no descontarlos de nuevo. Desde ese momento revisa cada 15 minutos.

### 2. Aviso instantáneo desde la web (opcional pero recomendado)
1. En el mismo Apps Script: **Implementar → Nueva implementación** → tipo **Aplicación web**.
   - Ejecutar como: **Yo**
   - Quién tiene acceso: **Cualquier usuario**
2. **Implementar** y copiar la **URL de la aplicación web** (termina en `/exec`).
3. Pegarla en `js/config.js` → `STOCK_WEBHOOK_URL = '…/exec';` y publicar la web.

"Cualquier usuario" es necesario para que la web pueda avisar. El aviso no lleva datos ni puede cargar nada inventado: solo dispara la misma revisión de cada 15 minutos, que lee los pedidos de Supabase con la clave.

## Si algo falla
Apps Script → **Ejecuciones** muestra cada corrida y el error:
- *Falta la propiedad CLAVE_PLANILLA*: repetir el paso 1.3.
- *Supabase respondió 404*: no se corrió `supabase/planilla.sql`.

Menú **El de Siempre → Descontar pedidos entregados ahora** para correrlo a mano.

Si marcaste Entregado por error y ya se descontó: borrá a mano esas filas de MOV STOCK (o cargá un "Ajuste conteo"). Si después lo volvés a marcar Entregado no se descuenta de nuevo, porque sigue en PEDIDOS WEB DESCONTADOS; si querés que se vuelva a descontar, borrá su fila de esa hoja.

Para apagarlo: Apps Script → **Activadores** → borrar el de `descontarEntregados`, y dejar `STOCK_WEBHOOK_URL = ''`.
