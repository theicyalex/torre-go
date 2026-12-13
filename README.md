# Torre de bolsillo

Esta es la app del iPad para La Torre del Éter. Sirve para la Cámara de Runas: las **hojas de Runas por tema** (desde la Torre 0.10.62), el estudio libre de fórmulas del catálogo y los repasos de las Runas sueltas que aún tengan fecha propia.

En una hoja, la app te enseña las Runas del tema una tras otra. Escribes cada una con el Apple Pencil en el lienzo de la app, o en papel (un toque con dos dedos deshace, y si dejas el lápiz quieto al final de un trazo se convierte en recta), la comparas con el recorte original y te autoevalúas. Lo escrito se guarda en el iPad mientras la Runa está a medias y se borra al valorarla; no pasa al PC. Las que fallaste la vez anterior salen marcadas. Al terminar, la hoja entera queda como un solo intento, y la Torre del PC la reprograma igual que si la hubieras hecho allí.

Desde la Torre 0.10.118 también se resuelven aquí los **problemas básicos** y los repasos de sus Ecos: enunciado, botón «EMPEZAR», hojas para escribir con cronómetro, corrección en carmesí sobre lo escrito y resultado. Cada intento vuelve al PC con su tiempo y su letra, y la Torre lo añade a un cuaderno en PDF por tema (`Opos › La Torre iPad › Cuaderno de problemas`).

Desde la Torre 0.10.119 también están los **retos de test** de los apartados abiertos y los Ecos de sus preguntas.

No lleva contenido de estudio. Las fórmulas, los recortes y tu progreso solo viajan en `estado.json`, por tu Google Drive.

## Uso

1. **Al empezar en el iPad:** en la app, «Cargar estado» y eliges `Google Drive › Mi unidad › Opos › La Torre iPad › estado.json`. La Torre del PC lo actualiza cada vez que se abre o se cierra.
2. **Cuando termines:** «Guardar intentos en Drive», luego «Guardar en Archivos» y la carpeta `Opos › La Torre iPad`.
3. **En el PC:** abre la Torre o pulsa «Sincronizar con el iPad» en el Archivo de Runas.

## Instalar en el iPad

1. Abre la dirección de la app en Safari.
2. Pulsa Compartir y luego «Añadir a pantalla de inicio».
3. Desde entonces funciona sin conexión. Los datos se guardan en el propio iPad.

## Publicar cambios

La app es estática (HTML, CSS y JS), sin compilar. Al cambiar un archivo, sube `VERSION` en `sw.js` para que el iPad recoja la versión nueva.

## Créditos

Fuente VT323 (SIL Open Font License, ver `OFL-VT323.txt`).
