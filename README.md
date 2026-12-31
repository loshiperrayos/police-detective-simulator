# Police Detective Rewards

Backend de códigos de un solo uso entre Roblox y Discord/Bond.

## Estado
El backend está preparado en el repositorio y tiene un blueprint para Render. Todavía requiere desplegarse en una cuenta Render y configurar la integración de Bond y el script de Roblox.

## Despliegue
1. Conecta la cuenta Render a GitHub.
2. En Render, crea un **Blueprint** desde este repositorio y selecciona `render.yaml`.
3. Render provisionará el servicio Node y PostgreSQL y generará dos secretos distintos.
4. Comprueba que `GET /health` devuelve `{"ok":true,...}`.
5. Conserva los valores de `ROBLOX_API_SECRET` y `BOND_API_SECRET` como secretos. No los publiques.

## Rutas
- `POST /api/roblox/create-code` — Roblox server, header `x-roblox-secret`, body `{"userId":"123"}`.
- `POST /api/discord/redeem` — Bond/backend, header `x-bond-secret`, body `{"code":"ABCDE-12345","discordUserId":"123456789012345678"}`.
- `POST /api/roblox/claim` — Roblox server, header `x-roblox-secret`, body `{"userId":"123"}`.

Los códigos se guardan como hashes, expiran a los 15 minutos por defecto y solo pueden canjearse y reclamarse una vez.

## Limitación de Bond
La conexión actual de Bond no ofrece una acción HTTP genérica para llamar a esta API externa. Por tanto, no se debe publicar un botón que diga que verifica códigos hasta conectar una integración compatible que pueda ejecutar el POST de forma segura.

## Seguridad
Nunca pongas secretos en LocalScripts, mensajes de Discord ni el repositorio. Las peticiones de Roblox deben salir de scripts del servidor con HTTP Requests habilitado.
