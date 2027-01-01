/**
 * Spanish UI messages for the Lounge apps.
 *
 * Typed against the English catalog in `index.ts`: a missing or extra key stops
 * typecheck instead of silently falling back at runtime.
 */
const es = {
  "about.close": "Cerrar",
  "about.detail":
    "Versión {version}\n{repository}\n\nSponsorBlock es un programa independiente de Ajay Ramachandran y sus colaboradores, con licencia GPL-3.0. Cuando su complemento está habilitado, Lounge Watch descarga la versión oficial y la comprueba con el hash de confianza de la aplicación. No se incluye nada de SponsorBlock.",
  "about.detailMusic": "Versión {version}\n{repository}",
  "about.openRepository": "Abrir repositorio",
  "about.sponsorBlock": "SponsorBlock en GitHub",
  "about.title": "Acerca de {name}",

  "context.backToYouTube": "Volver a YouTube",
  "context.backToYouTubeMusic": "Volver a YouTube Music",
  "context.copy": "Copiar",
  "context.copyAudioAddress": "Copiar dirección del audio",
  "context.copyImage": "Copiar imagen",
  "context.copyImageAddress": "Copiar dirección de la imagen",
  "context.copyLinkAddress": "Copiar dirección del enlace",
  "context.copyVideoAddress": "Copiar dirección del vídeo",
  "context.cut": "Cortar",
  "context.openLinkInBrowser": "Abrir enlace en el navegador",
  "context.paste": "Pegar",
  "context.pictureInPicture": "Imagen en imagen",
  "context.redo": "Rehacer",
  "context.reload": "Recargar",
  "context.resetZoom": "Restablecer zoom",
  "context.saveAudioAs": "Guardar audio como…",
  "context.saveImageAs": "Guardar imagen como…",
  "context.saveVideoAs": "Guardar vídeo como…",
  "context.selectAll": "Seleccionar todo",
  "context.settings": "Configuración…",
  "context.undo": "Deshacer",
  "context.zoomIn": "Acercar",
  "context.zoomOut": "Alejar",
  "menu.about": "Acerca de {name}",
  "menu.backToYouTube": "Volver a YouTube",
  "menu.backToYouTubeMusic": "Volver a YouTube Music",
  "menu.file": "Archivo",
  "menu.installUpdate": "Descargar e instalar la actualización {version}",
  "menu.settings": "Configuración…",
  "menu.view": "Ver",

  "plugins.debloat.description":
    "Oculta partes del diseño del sitio que prefieras no ver, empezando por la estantería de Shorts.",
  "plugins.debloat.hideShortsShelf": "Ocultar la estantería de Shorts",
  "plugins.debloat.name": "Limpieza visual",

  "plugins.dimViewed.description":
    "Atenúa las miniaturas de los vídeos que el sitio marca como vistos.",
  "plugins.dimViewed.level": "Nivel de atenuación",
  "plugins.dimViewed.level.medium": "Media",
  "plugins.dimViewed.level.slight": "Ligera",
  "plugins.dimViewed.level.strong": "Fuerte",
  "plugins.dimViewed.name": "Atenuar vídeos vistos",

  "plugins.disableAutoplay.applyOnce": "Solo una vez por sesión",
  "plugins.disableAutoplay.blockOnLoad":
    "Bloquear la reproducción automática al abrir la página",
  "plugins.disableAutoplay.blockOnNavigation":
    "Pausar vídeos que empiezan tras una navegación no solicitada",
  "plugins.disableAutoplay.description":
    "Evita que los vídeos se reproduzcan solos: mantiene desactivado el conmutador de reproducción automática del sitio y pausa la reproducción no solicitada.",
  "plugins.disableAutoplay.enforceAutonav":
    "Mantener desactivado el conmutador de reproducción automática del sitio",
  "plugins.disableAutoplay.name": "Desactivar reproducción automática",

  "plugins.gestures.description":
    "Arrastra con el botón derecho sobre el reproductor para cambiar el volumen o la posición, Mayús + botón derecho para la velocidad y rueda con botón derecho para el volumen.",
  "plugins.gestures.name": "Gestos con el ratón",
  "plugins.gestures.seek":
    "Arrastrar con el botón derecho izquierda/derecha busca en el vídeo",
  "plugins.gestures.seekSecondsPer100Px":
    "Segundos por cada 100 px arrastrados",
  "plugins.gestures.speed":
    "Mayús + arrastrar con el botón derecho arriba/abajo cambia la velocidad",
  "plugins.gestures.speedPer100Px":
    "Cambio de velocidad por cada 100 px arrastrados",
  "plugins.gestures.volume":
    "Arrastrar con el botón derecho arriba/abajo cambia el volumen",
  "plugins.gestures.volumePer100Px": "% de volumen por cada 100 px arrastrados",
  "plugins.gestures.wheelVolume": "Botón derecho + rueda cambia el volumen",
  "plugins.gestures.wheelVolumeStep": "% de volumen por muesca de rueda",

  "plugins.shortcuts.autoOpenPanel":
    "Abrir el panel de control automáticamente",
  "plugins.shortcuts.description":
    "Teclas multimedia globales para reproducir/pausar, siguiente y anterior.",
  "plugins.shortcuts.name": "Atajos multimedia",
  "plugins.shortcuts.next": "Tecla siguiente pista",
  "plugins.shortcuts.panel.active":
    "Los atajos se aplican mientras el complemento está habilitado.",
  "plugins.shortcuts.panel.next": "Siguiente pista",
  "plugins.shortcuts.panel.noKeys":
    "Este entorno no tiene un registro de atajos globales: no se ha asignado ninguna tecla.",
  "plugins.shortcuts.panel.noTransport":
    "Este entorno no tiene el canal de transporte: no se ha asignado ninguna tecla.",
  "plugins.shortcuts.panel.playPause": "Reproducir/pausar",
  "plugins.shortcuts.panel.previous": "Pista anterior",
  "plugins.shortcuts.panel.title": "Atajos multimedia",
  "plugins.shortcuts.playPause": "Tecla reproducir/pausar",
  "plugins.shortcuts.previous": "Tecla pista anterior",

  "plugins.sponsorblock.category.interaction": "Recordatorio de interacción",
  "plugins.sponsorblock.category.intro": "Introducción",
  "plugins.sponsorblock.category.musicOfftopic": "Sección no musical",
  "plugins.sponsorblock.category.outro": "Final",
  "plugins.sponsorblock.category.selfpromo": "Autopromoción",
  "plugins.sponsorblock.category.sponsor": "Patrocinador",
  "plugins.sponsorblock.consent.buttons.decline": "Ahora no",
  "plugins.sponsorblock.consent.buttons.download": "Descargar y habilitar",
  "plugins.sponsorblock.consent.buttons.releasePage":
    "Abrir página de versiones",
  "plugins.sponsorblock.consent.detail":
    "Lounge Watch descargará la versión {tag} desde {url} y la comparará con el hash SHA-256 {sha256} que incluye la aplicación. No se instalará nada si no coinciden.\n\nSponsorBlock es un programa independiente de Ajay Ramachandran y sus colaboradores, con licencia GPL-3.0. Su propia página de ajustes no se puede abrir desde esta aplicación; los ajustes de este complemento son los que están disponibles.",
  "plugins.sponsorblock.consent.message":
    "SponsorBlock no forma parte de Lounge Watch: se descarga desde su propia página de versiones.",
  "plugins.sponsorblock.consent.title": "¿Habilitar SponsorBlock?",
  "plugins.sponsorblock.description":
    "Salta automáticamente las partes no musicales, como introducciones, finales o secciones de vídeos musicales en las que no suena la canción.",
  "plugins.sponsorblock.failed.buttons.close": "Cerrar",
  "plugins.sponsorblock.failed.buttons.retry": "Reintentar",
  "plugins.sponsorblock.failed.download":
    "No se pudo descargar la versión. Comprueba la conexión de red de esta máquina e inténtalo de nuevo.",
  "plugins.sponsorblock.failed.hash":
    "El archivo descargado no coincide con el hash SHA-256 de confianza de la aplicación, así que no se escribió nada en disco. Esto debería comunicarse en lugar de sortearse.",
  "plugins.sponsorblock.failed.load":
    "La versión está en disco, pero Electron se negó a cargarla en esta sesión. El registro de la aplicación tiene los detalles.",
  "plugins.sponsorblock.failed.message":
    "La versión {tag} de {url} no está instalada, así que no se saltará nada. El complemento sigue activado: inténtalo de nuevo desde sus ajustes (desactívalo y actívalo) o la próxima vez que se inicie la aplicación.",
  "plugins.sponsorblock.failed.title": "No se pudo instalar SponsorBlock",
  "plugins.sponsorblock.failed.unpack":
    "No se pudo descomprimir el archivo descargado; lo más probable es que la descarga se haya truncado. Inténtalo de nuevo.",
  "plugins.sponsorblock.name": "SponsorBlock",
  "plugins.sponsorblock.settings.apiURL":
    "URL de la API de SponsorBlock (cliente integrado)",
  "plugins.sponsorblock.settings.categories": "Categorías que saltar",
  "plugins.sponsorblock.settings.mode": "Modo de SponsorBlock",
  "plugins.sponsorblock.settings.modeExtension":
    "Extensión oficial de SponsorBlock (descargada al ejecutarse)",
  "plugins.sponsorblock.settings.modeNative":
    "Cliente integrado (API pública de SponsorBlock)",

  "plugins.watchLater.button.remove": "Quitar de Ver más tarde",
  "plugins.watchLater.button.removeFailed":
    "No se pudo quitar de Ver más tarde; inténtalo de nuevo",
  "plugins.watchLater.button.save": "Guardar en Ver más tarde",
  "plugins.watchLater.button.saveFailed":
    "No se pudo guardar en Ver más tarde; inténtalo de nuevo",
  "plugins.watchLater.button.signedOut":
    "No has iniciado sesión en YouTube; inicia sesión para usar Ver más tarde",
  "plugins.watchLater.description":
    "Refleja tu lista Ver más tarde en una base de datos local: búscala, fíltrala y agrúpala según lo que hayas visto",
  "plugins.watchLater.filter.all": "Todos ({count})",
  "plugins.watchLater.filter.inProgress": "Seguir viendo",
  "plugins.watchLater.filter.label": "Filtrar Ver más tarde",
  "plugins.watchLater.filter.unwatched": "Sin ver",
  "plugins.watchLater.filter.watched": "Vistos",
  "plugins.watchLater.name": "Ver más tarde",
  "plugins.watchLater.row.inProgress": "Seguir viendo",
  "plugins.watchLater.row.percent": "{percent}% visto",
  "plugins.watchLater.row.saved": "guardado el {date}",
  "plugins.watchLater.row.title":
    "Progreso de reproducción según el seguimiento de la app y la barra de reanudación del sitio",
  "plugins.watchLater.row.unwatched": "Sin ver",
  "plugins.watchLater.row.watched": "Visto",
  "plugins.watchLater.search.clear": "Borrar búsqueda",
  "plugins.watchLater.search.label": "Buscar en Ver más tarde",
  "plugins.watchLater.search.placeholder":
    "Buscar título, canal o descripción…",
  "plugins.watchLater.settings.dimSaved":
    "Atenuar los vídeos que ya están en Ver más tarde",
  "plugins.watchLater.settings.enhancePage": "Mejorar la página Ver más tarde",
  "plugins.watchLater.settings.enrichMetadata":
    "Obtener descripciones y etiquetas",
  "plugins.watchLater.settings.interval": "Sincronizar cada",
  "plugins.watchLater.settings.interval.0": "Solo manualmente",
  "plugins.watchLater.settings.interval.1440": "24 horas",
  "plugins.watchLater.settings.interval.15": "15 minutos",
  "plugins.watchLater.settings.interval.360": "6 horas",
  "plugins.watchLater.settings.interval.60": "1 hora",
  "plugins.watchLater.settings.level.medium": "Notablemente",
  "plugins.watchLater.settings.level.slight": "Ligeramente",
  "plugins.watchLater.settings.level.strong": "Mucho",
  "plugins.watchLater.settings.requestsPerSecond":
    "Solicitudes por segundo durante la sincronización",
  "plugins.watchLater.settings.savedOpacity":
    "Cuánto se atenúan los vídeos guardados",
  "plugins.watchLater.settings.showHoverButton":
    "Mostrar el botón de guardar en las miniaturas",
  "plugins.watchLater.settings.syncOnStart":
    "Sincronizar al iniciar la aplicación",
  "plugins.watchLater.status.emptyPage":
    "YouTube devolvió una lista vacía; vuelve a sincronizar",
  "plugins.watchLater.status.failed": "No se pudo leer el índice local",
  "plugins.watchLater.status.lastError":
    "Falló la última sincronización: {error}",
  "plugins.watchLater.status.mirrored": "{count} reflejados",
  "plugins.watchLater.status.mirroredOf": "{items} de {total} reflejados",
  "plugins.watchLater.status.signedOut":
    "No has iniciado sesión en YouTube; inicia sesión para leer o guardar en Ver más tarde",
  "plugins.watchLater.sync.now": "Sincronizar ahora",
  "plugins.watchLater.sync.progress":
    "{items} de {total} entradas (página {pages})",
  "plugins.watchLater.sync.reconciling": "Reconciliando…",
  "plugins.watchLater.sync.running": "Sincronizando…",

  "settings.coreEmpty": "No hay complementos base instalados.",
  "settings.corePlugins": "Complementos base",
  "settings.externalEmpty": "No hay complementos externos instalados.",
  "settings.externalPlugins": "Complementos externos",
  "settings.general": "General",
  "settings.options": "Opciones",
  "settings.appearance": "Apariencia",
  "settings.appearanceCustomTheme": "Tema personalizado",
  "settings.appearanceCustomThemeDescription":
    "Usa los colores de theme.json en la carpeta de datos de la aplicación para aplicar el tema a la interfaz y las páginas.",
  "settings.appearanceMode": "Modo de color",
  "settings.appearanceModeDark": "Oscuro",
  "settings.appearanceModeDescription":
    "Elige el aspecto claro u oscuro integrado o sigue la configuración del sistema. Un tema personalizado define su propio modo.",
  "settings.appearanceModeLight": "Claro",
  "settings.appearanceModeSystem": "Sistema",
  "settings.appearanceUseCustomTheme": "Usar tema personalizado",
  "settings.app": "Aplicación",
  "settings.autoHideMenu": "Ocultar barra de menús automáticamente",
  "settings.close": "Cerrar configuración",
  "settings.confirmEnable": "Confirmar habilitación",
  "settings.confirmTitle":
    "Este complemento se inyecta en la página; haz clic de nuevo para habilitarlo",
  "settings.connecting": "conectando…",
  "settings.disabled": "Deshabilitado",
  "settings.disablePlugin": "Deshabilitar complemento",
  "settings.disabling": "deshabilitando {plugin}…",
  "settings.domWarning":
    "Se inyecta en la página; es más probable que falle cuando YouTube cambie. Si falla, abre una incidencia en https://github.com/erikenz/lounge/issues",
  "settings.enabled": "Habilitado",
  "settings.enablePlugin": "Habilitar complemento",
  "settings.enabling": "habilitando {plugin}…",
  "settings.failedToStart": "Error al iniciar: {reason}",
  "settings.language": "Idioma",
  "settings.languageDescription":
    "El idioma de los menús y del diálogo de configuración.",
  "settings.menuBar": "Barra de menús",
  "settings.menuBarDescription":
    "La barra de menús está en la parte superior de la ventana. La ocultación automática la guarda hasta que pulses Alt.",
  "settings.multiPlaceholder": "Escribe para añadir…",
  "settings.noSettings": "Sin ajustes editables.",
  "settings.openPanel": "Abrir panel",
  "settings.openPanelTitle": "Abrir el panel de este complemento",
  "settings.plugins": "Complementos",
  "settings.rejected": "{action} rechazado: {message}",
  "settings.reset": "Restablecer valores",
  "settings.resetting": "restableciendo {plugin}…",
  "settings.resetTitle":
    "Restablecer la configuración de este complemento a sus valores predeterminados",
  "settings.resume": "Reanudar donde lo dejaste",
  "settings.resumeDescription":
    "Vuelve a abrir la última página en la que estabas al iniciar la aplicación. El tamaño y la posición de la ventana siempre se recuerdan.",
  "settings.resumeOnStart": "Recordar la última página",
  "settings.searchPlaceholder": "Escribe para buscar…",
  "settings.title": "Configuración",

  "update.available": "La versión {version} está disponible.",
  "update.availableFallback": "Hay una actualización disponible.",
  "update.check": "Buscar actualizaciones",
  "update.checkOnStart": "Buscar actualizaciones al iniciar",
  "update.checkTitle": "Buscar una versión más reciente en GitHub Releases",
  "update.checking": "Comprobando…",
  "update.checkUnavailableTitle":
    "Las actualizaciones no están disponibles en esta compilación",
  "update.description":
    "Busca una versión nueva en GitHub Releases. No se descarga ni instala nada sin tu acción.",
  "update.downloadAndInstall": "Descargar e instalar",
  "update.downloading": "Descargando la versión {version}…",
  "update.downloadingProgress":
    "Descargando la versión {version}… ({percent}%)",
  "update.error": "Error de actualización: {error}",
  "update.idle": "Aún no se ha comprobado.",
  "update.installedVersion": "Versión instalada {version}",
  "update.installing": "Instalando la versión {version} y reiniciando…",
  "update.releaseNotes": "Notas de la versión en GitHub",
  "update.retry": "Reintentar descarga",
  "update.title": "Actualizaciones",
  "update.toast.availableBody":
    "{app} {version} está disponible. Al descargarla se instala y se reinicia la aplicación.",
  "update.toast.availableTitle": "Actualización disponible",
  "update.toast.dismiss": "Descartar",
  "update.toast.downloadAndInstall": "Descargar e instalar",
  "update.toast.downloadingBody": "Descargando {app} {version}…",
  "update.toast.downloadingBodyProgress":
    "Descargando {app} {version}… {percent}%",
  "update.toast.downloadingLabel": "Descargando…",
  "update.toast.downloadingLabelProgress": "Descargando {percent}%",
  "update.toast.downloadingTitle": "Descargando actualización",
  "update.toast.errorBody": "{app} {version}: {error}",
  "update.toast.errorFallback": "No se pudo instalar {app} {version}.",
  "update.toast.errorTitle": "Error de actualización",
  "update.toast.installingBody":
    "{app} {version} se está instalando. La aplicación se reiniciará.",
  "update.toast.installingLabel": "Reiniciando…",
  "update.toast.installingTitle": "Instalando actualización",
  "update.toast.releaseNotes": "Notas de la versión",
  "update.toast.retry": "Reintentar",
  "update.unavailable":
    "Las actualizaciones en la aplicación son para compilaciones AppImage, macOS firmadas y Windows. Actualiza esta instalación desde tu gestor de paquetes o GitHub Releases.",
  "update.upToDate": "La versión {version} está actualizada.",
} as const;

export default es;
