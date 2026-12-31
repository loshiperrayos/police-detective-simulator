# Police Detective Rewards

Backend para códigos de recompensa de un solo uso entre Roblox y Discord.

## Estado y despliegue

La API está desplegada en Render:
- URL: https://police-detective-rewards-yeyk.onrender.com
- Health: GET /health
- Render service: plan Free
- PostgreSQL: plan Free

**Aviso importante sobre el plan gratuito:** la base de datos PostgreSQL gratuita de este despliegue tiene fecha de expiración configurada por Render para el 30 de enero de 2027. El servicio web gratuito también puede suspenderse por inactividad. Antes de esa fecha hay que migrar a una opción gratuita que no tenga esa expiración o aceptar que el sistema deje de funcionar. No se debe cambiar a un plan de pago sin autorización.

## Funcionamiento

1. El servidor de Roblox pide un código mediante POST /api/roblox/create-code.
2. El jugador publica ese código en el modal del panel de Discord.
3. Discord envía la interacción firmada a POST /api/discord/interactions.
4. La API verifica el código y lo marca como canjeado una sola vez.
5. Roblox consulta POST /api/roblox/claim y entrega la recompensa una sola vez.

Los códigos se almacenan como hashes y vencen a los 15 minutos por defecto.

## Configuración de Discord

La integración usa Discord Interactions directamente; no depende de un flow de Bond.

1. Crea una aplicación de Discord y añade un bot.
2. En la página General Information copia el **Public Key** y configúralo en Render como `DISCORD_PUBLIC_KEY`.
3. Configura el endpoint de interacciones de la aplicación como:
   `https://police-detective-rewards-yeyk.onrender.com/api/discord/interactions`
4. Copia el Application ID y el Bot Token. No los publiques ni los pegues en el repositorio.
5. Ejecuta el script de registro de comandos con `DISCORD_APPLICATION_ID` y `DISCORD_BOT_TOKEN` en variables locales. En Windows PowerShell, define esas variables solo en la sesión actual y ejecuta `npm run register:discord`.
6. Invita el bot al servidor **Police Detective SImulator** (ID `1588186534589497520`) con los permisos necesarios para usar comandos y publicar mensajes.
7. En el canal deseado, un administrador ejecuta `/panel-canje`. El comando publica el botón **Verificar código**.

El endpoint verifica la firma de Discord y solo acepta interacciones del servidor configurado. El comando de panel queda limitado a administradores.

**Nota:** Render Free puede suspenderse cuando no recibe tráfico. Las interacciones de Discord requieren respuestas rápidas, así que habrá que probar el endpoint después de configurar la aplicación. Para uso fiable y gratuito a largo plazo, conviene migrar el endpoint y la base de datos a una plataforma gratuita sin suspensión antes de darlo por terminado.

## Rutas

- `GET /health` — estado de la API.
- `POST /api/roblox/create-code` — header `x-roblox-secret`, body `{"userId":"123"}`.
- `POST /api/roblox/claim` — header `x-roblox-secret`, body `{"userId":"123"}`.
- `POST /api/discord/redeem` — integración alternativa, header `x-bond-secret`.
- `POST /api/discord/interactions` — endpoint firmado para los botones y modales de Discord.

## Roblox

Las peticiones deben salir de scripts del servidor con HTTP Requests habilitado. Nunca pongas secretos en LocalScripts, mensajes de Discord ni el repositorio. La recompensa concreta debe configurarse en el script del juego.

## Seguridad

- No compartas `ROBLOX_API_SECRET`, `BOND_API_SECRET` ni `DISCORD_BOT_TOKEN`.
- No guardes secretos en el repositorio.
- Los códigos solo pueden canjearse y reclamarse una vez.
