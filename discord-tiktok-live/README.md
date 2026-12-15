# Bot de avisos de TikTok LIVE

El bot publica un mensaje con el enlace al directo cuando detecta que un streamer pasó de estar desconectado a estar en vivo. Si agregas a alguien que ya está en vivo, espera a su próximo directo.

## Activar en Discord

1. Crea una aplicación en el [portal de desarrolladores de Discord](https://discord.com/developers/applications) y copia el token de su bot.
2. Instálala en tu servidor con los ámbitos `bot` y `applications.commands`. El bot necesita **Ver canal** y **Enviar mensajes** en cada canal de avisos.
3. Con Node.js 24 o superior, abre una terminal en esta carpeta y ejecuta:

   ```powershell
   npm ci
   Copy-Item .env.example .env
   ```

4. Pon el token en `DISCORD_TOKEN` dentro de `.env`. Para registrar los comandos en un solo servidor, rellena también `DISCORD_GUILD_ID`. Ejecuta `npm start` y mantén el proceso encendido.

## Comandos

| Comando | Función |
| --- | --- |
| `/directos agregar usuario:@streamer canal:#avisos` | Añade un streamer o cambia su canal. |
| `/directos quitar usuario:@streamer` | Deja de vigilar esa cuenta. |
| `/directos listar` | Muestra los streamers del servidor. |
| `/bandos heroe:@Héroe villano:@Villano` | Publica los botones de bando, muestra las reglas en privado y otorga el rol tras aceptarlas. Los cambios posteriores los hace un moderador. |
| `/bienvenida canal:#bienvenida` | Publica la guía de LMØ FAM como tarjeta. Si omites el canal, usa el actual. |
| `/reglas canal:#reglas` | Publica las siete reglas de LauGamer como tarjeta. Si omites el canal, usa el actual. |
| `/guerra configurar heroe:@Héroe villano:@Villano chats:True` | Activa los puntos para esos roles y prepara un chat privado por bando. |
| `/marcador` | Muestra el marcador del mes y el resultado del mes anterior. |
| `/nivel` y `/top` | Muestran tu nivel y el ranking de XP, respectivamente. |
| `/pedir cancion:` | Recibe un enlace de YouTube o busca por título y artista. Publica el video elegido con un botón de voto en #pedidos-de-canciones. |
| `/canciones top` | Muestra el top 5. |
| `/canciones quitar` | Retira tu propio pedido y sus votos. Puedes volver a recomendar con `/pedir`. |
| `/canciones reiniciar confirmar:True` | Abre una nueva ronda. Requiere Gestionar servidor. |

Cada miembro puede recomendar una canción por ronda y cambiar su único voto tocando otro botón. Los empates conservan el orden de pedido. Al detectar el inicio del directo, LauBot publica el ranking de Discord junto al aviso. El envío adicional al chat de TikTok requiere configurar las variables `TIKTOK_CHAT_*`, la sesión de TikTok y una clave del proveedor con [permiso de envío de mensajes](https://ttlc.docs.isaackogan.com/guides/send-chat/). Guarda esas credenciales solo en `.env`.

La búsqueda por nombre muestra hasta cinco videos y solo publica el que el usuario selecciona. Para habilitarla, guarda una clave de [YouTube Data API v3](https://developers.google.com/youtube/data/getting-started) en `YOUTUBE_API_KEY` dentro de `.env`. Pegar un enlace público de YouTube permite que el bot consulte su título sin configurar esa clave.

Para mostrar el top en el video, inicia LauBot con `DISCORD_GUILD_ID` configurado en el mismo equipo que OBS. Agrega una fuente **Navegador** con `http://127.0.0.1:3039/obs/top-canciones` y un tamaño inicial de **600 × 360**. La fuente actualiza el ranking cada tres segundos y se puede mostrar u ocultar desde OBS. No necesita acceso a TikTok.

Cada mensaje de un miembro con exactamente uno de los roles de bando suma 1 XP y 1 punto mensual. El cambio de mes sigue la hora de Santiago. El marcador mensual comienza en cero y la XP se conserva. El primer nivel se alcanza con 25 XP. La opción `chats` necesita que LauBot pueda gestionar roles y canales.

Se requiere **Gestionar servidor**. El bot guarda los ajustes y el último estado de cada streamer en `data/streamers.json`. Usa un único proceso por archivo y conserva esa carpeta si lo migras a otro equipo.

Para `/bandos`, el administrador y LauBot necesitan **Gestionar roles**. Coloca el rol de LauBot por encima de Héroe y Villano y dale **Insertar enlaces** en el canal de bienvenida para mostrar la tarjeta. Para pedir una elección al entrar, deja el canal del panel visible para `@everyone` y permite **Ver canal** a ambos bandos en las categorías que quieras desbloquear, denegándolo allí a `@everyone`. El comando publica el panel y los botones administran los dos roles elegidos.

`/bienvenida` requiere **Gestionar servidor**. LauBot necesita **Ver canal**, **Enviar mensajes** e **Insertar enlaces** en el canal elegido. La tarjeta presenta las funciones de la comunidad y enlaza los canales que coincidan con sus nombres.

La frecuencia por defecto es una ronda por minuto. Se usa el conector no oficial [TikTok-Live-Connector](https://github.com/zerodytrash/TikTok-Live-Connector) para consultar el estado público. Si TikTok limita las consultas o cambia su servicio, los avisos pueden retrasarse. Los errores de consulta no se tratan como fin del directo.

Pruebas locales: `npm test`.
