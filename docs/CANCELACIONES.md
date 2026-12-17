# Cancelación de pedidos por el cliente

El cliente puede cancelar su pedido desde la web solo si está **Recibido** o **En preparación**.
Cuando pasa a En camino o Entregado el botón desaparece. Solo aplica a pedidos nuevos (hechos después
de publicar esto): los viejos que quedaron en Recibido aunque ya se entregaron no muestran el botón. En el panel queda con el estado
**Cancelado por el cliente** (naranja), la fila se ve apagada y en el detalle dice cuándo lo canceló.
"Cancelado" sigue siendo el estado para cuando cancela el negocio.

Dónde cancela el cliente:
- **Con cuenta:** Mi cuenta → Mis pedidos → abrir el pedido → Cancelar pedido.
- **Sin cuenta:** en la pantalla de "¡Pedido confirmado!" y en el carrito vacío ("Ver estado o cancelar ese pedido").
  Funciona en el mismo celular o compu donde hizo el pedido (ahí queda guardada la clave del pedido).
- Si no se puede desde la web (pedido viejo sin clave, otro navegador, sin conexión), le aparece un botón para pedirlo por WhatsApp.

Qué pasa con el resto:
- **Motivo:** el cliente elige uno de una lista corta (`MOTIVOS_CANCELACION` en `js/pedidos.js`) y sale en el detalle del panel.
- **Aviso:** al cancelar le aparece "Avisanos por WhatsApp así no preparamos tu pedido", con el mensaje ya escrito.
- **Ventas del panel:** no suman los pedidos cancelados.
- **Stock:** no se descuenta nada (la planilla CONGELADOS EDS solo descuenta los Entregado).
- **Planilla de pedidos:** el estado nuevo se copia solo, como los demás.

## Para activarlo (una sola vez, antes de publicar)

1. Supabase → SQL Editor → pegar todo `supabase/cancelaciones.sql` → Run.
2. Tiene que mostrar 3 filas: `cancelado_en`, `clave_cliente`, `motivo_cancelacion`.

Si la web se publica antes de correr el SQL no se rompe nada: los pedidos se guardan igual (sin clave)
y el botón de cancelar manda al cliente a WhatsApp.

## Cambiar hasta cuándo se puede cancelar

En `supabase/cancelaciones.sql`, función `estados_cancelables()`: sacar estados de la lista
(por ejemplo dejar solo `'Pendiente', 'Recibido'`) y volver a correr el archivo.
Cambiar lo mismo en `ESTADOS_CANCELABLES` de `js/pedidos.js` (un test avisa si no coinciden).
