# La Torre Go

App estática para estudiar con el iPad, sincronizada con La Torre del Éter del PC. HTML, CSS y JavaScript, sin compilación. Se publica con GitHub Pages.

## Interfaz

«Hoy» muestra el plan enviado por el PC, el progreso de sus tareas, la siguiente actividad y el resto de la jornada. Los accesos permanentes son Hoy, Práctica, Biblioteca y Clases. El diseño usa JetBrains Mono, iconos pixelados y una esfera armilar.

El plan completo conserva tareas, identidades, orden, fechas, bloques, minutos previstos, tramos de clase, cumplimiento, tareas desplazadas y extra. Las tareas extra no cuentan como obligación de hoy. Los días futuros son una previsión del último estado recibido: el iPad no recalcula la cascada del PC.

Biblioteca y Clases abren los documentos y vídeos en Google Drive; requieren conexión y permiso para esos archivos. Las aclaraciones incluidas en el estado se pueden leer sin conexión. Al volver de Drive se puede registrar el tiempo y dar una clase por vista.

## Sincronización

En «Hoy», abre «Sincronización y estado» para conectar con Drive, cargar estado.json o guardar los registros a mano. Los archivos manuales van en Google Drive › Mi unidad › Opos › La Torre iPad. Los registros y la escritura permanecen en IndexedDB hasta recibir confirmación del PC.

El plan completo y las marcas de cumplimiento requieren la Torre del PC 0.10.125 o posterior. Los estados anteriores siguen permitiendo Práctica, Biblioteca y Clases según su contenido. Una marca del plan es una declaración de cumplimiento: no acredita dominio ni concede sellos. El PC valida e incorpora cada registro una sola vez. Las tareas hechas a través de la práctica se confirman con las reglas existentes al sincronizar.

## Publicación

Publicar únicamente los archivos de esta app y los recursos de interfaz. No incluir estado.json, intentos, materiales de estudio ni datos personales. Al cambiar recursos, actualizar VERSION y FILES en sw.js. La aplicación y sus fuentes se guardan para uso sin conexión; los enlaces de Drive necesitan red.

## Créditos

JetBrains Mono: SIL Open Font License, ver OFL-JetBrainsMono.txt. VT323, conservada por compatibilidad: SIL Open Font License, ver OFL-VT323.txt. Iconos y esfera armilar: colección de pixel art de La Torre del Éter.
