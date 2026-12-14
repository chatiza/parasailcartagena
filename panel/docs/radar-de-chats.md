# Radar de chats (Copiloto)

De **todos** los chats de WhatsApp de la línea, el radar encuentra los clientes que todavía pueden comprar:

| Filtro | Qué es |
|---|---|
| 🔴 **Sin responder** | El cliente escribió de último hace más de 2 h y nadie le contestó (lo dejamos en visto). |
| 🟡 **Me dejaron en visto** | Le escribimos de último hace más de 20 h y no respondió, y la IA ya leyó el chat y le vio intención alta o media. |
| 🏝️ **En Cartagena** | Según el chat, está en el destino hoy (entre su llegada y su salida). |
| ✈️ **Llegan** | Según el chat, llega en los próximos 7 días. |

**No salen:** los que ya se fueron, los que ya compraron, los que no tienen interés, los chats de más de 30 días sin fechas y los que el equipo marcó «Ya no importa» (vuelven si el cliente escribe otra vez).

## Dónde se usa

- **Panel → Vender → Radar de chats** (`#/admin/radar`): cifras, filtros, el chat en Superchat y «Ya no importa».
- **Copiloto** en el panel, Telegram y WhatsApp: «¿a quién dejé en visto?», «¿quién me dejó en visto y llega esta semana?», «¿quién está en Cartagena con intención alta?». Herramienta `get_chat_radar`.
- **Resumen de la mañana / «/hoy»**: «N chats sin responder» y «N clientes te dejaron en visto», con la pregunta lista para Copiloto.

El administrador ve todo; cada asesor ve **solo** los chats asignados a él en Superchat (los que no tienen asesor los ve solo el administrador). El dueño se cruza por el correo: el del panel tiene que ser el mismo con que la persona entra a Superchat.

## «Ya no importa»: cierra la conversación en Superchat

Al tocar **«Ya no importa»** el panel pide confirmar y luego, en Superchat:

1. **Cierra la conversación** en la bandeja (estado «done»).
2. **Le quita todas las etiquetas.**
3. **Le pone la etiqueta de «No compró»** que elija el administrador al final de la pantalla del radar («Etiqueta de «No compró»»). Si no hay ninguna elegida, queda sin etiquetas.

Después vuelve a leer la conversación en Superchat y muestra lo que de verdad quedó. Si algo no salió completo, lo avisa en pantalla y queda en el registro de integraciones. Las conversaciones de otras marcas del workspace compartido no se tocan. Si el cliente vuelve a escribir, regresa al radar.

**La etiqueta** se crea primero en Superchat, dentro de la carpeta de etiquetas de la marca, y luego se elige en el panel.

## Cómo funciona

1. Cada 15 minutos, `/api/chat-radar` (Vercel Cron) siembra los chats de la línea desde `superchat_leads` (últimos 45 días).
2. Lee en Superchat (solo lectura) las conversaciones que tocan: estado, asesor asignado y cuándo escribió el cliente o el equipo por última vez.
3. Si hubo mensajes nuevos, **Claude Haiku 5.5** lee el chat y devuelve intención, fechas de llegada y salida, personas, interés, objeción, resumen y siguiente paso. Cuesta unos centavos de dólar al día (tope de 40 chats por corrida).
4. Con los avisos de Superchat (`message_inbound` / `message_outbound`), el chat queda marcado al instante y se vuelve a leer en la siguiente corrida.

**Privacidad:** no se guardan los mensajes, solo el resumen corto. Cuando el cliente se va, o el chat lleva 45 días sin movimiento, se borran el nombre y el resumen (`chat_radar_purge`).

## Puesta en marcha

1. Aplicar las migraciones `supabase/migrations/*_chat_radar.sql` y `*_chat_radar_close.sql` en Supabase.
2. Desplegar en Vercel: el cron `/api/chat-radar` queda programado solo. Usa `SUPERCHAT_API_KEY`, `ANTHROPIC_API_KEY` y `CRON_SECRET`, que ya existen.
3. **Volver a conectar los avisos de Superchat:** en Campañas → Ajustes, tocar «Conectar avisos de Superchat» otra vez. Así se suma `message_outbound` y el radar sabe al instante cuándo el equipo respondió. Sin este paso el radar igual funciona, pero se actualiza cada 15 a 30 minutos.
4. Opcional: `CHAT_RADAR_AI=off` apaga la IA. Se siguen viendo los «sin responder» y «en visto», sin intención ni fechas.

Prueba manual (con `CRON_SECRET`): `GET /api/chat-radar` devuelve `{ seeded, scanned, classified, cost_usd, … }`.
