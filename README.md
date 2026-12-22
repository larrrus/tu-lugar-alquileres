# El Tranco — Alquileres Turísticos

Aplicación web progresiva (PWA) simple y de letra grande pensada para usar en **Android**, **iPhone** y computadora, lista para subir a **GitHub** y desplegar en **Netlify** sin pasos de compilación.

## Viviendas gestionadas
- **Bajada Poujardieu** (`#B75B36` Terracota) — hasta 11 personas
- **Tu lugar** (`#4B5C3C` Verde oliva) — hasta 11 personas
- **Tu Lugarcito** (`#373435` Negro) — hasta 11 personas

## Qué incluye
1. **Inicio simple**: Logo de El Tranco, botón grande para anotar reserva y acceso directo al calendario de todas las casas o de cada casa por separado.
2. **Calendario vertical para celular**: Lista día por día de lectura grande, con filtros para ver las 3 casas juntas o de a una, indicando primera noche, cantidad de noches, Nombre y Apellido, personas (máx. 11) y montos en `$ ARS`.
3. **Calculadora de Precios ($ ARS)**: Calcula automáticamente según noches, personas y descuentos editables por cantidad de días o personas.
4. **Reservas editables y sin conexión (IndexedDB)**: Funciona sin internet, permite buscar por Nombre y Apellido, editar, borrar y descargar planilla para Excel (`.csv`).
5. **Equipo / Compartir**: Respaldo en archivo `.json` combinable entre teléfonos o sincronización automática gratuita mediante Supabase.

## Cómo subir a GitHub y conectar a Netlify
1. Creá un repositorio en [GitHub](https://github.com/new) y subí todos los archivos de esta carpeta.
2. En [Netlify](https://app.netlify.com/) → **Add new site** → **Import an existing project** → elegí tu repositorio.
3. Dejá **Build command** vacío y **Publish directory** en `.` y tocá **Deploy site**.

## Cómo instalarla en el celular
- **Android (Chrome)**: Abrí la página → menú `⋮` → **Instalar aplicación**.
- **iPhone (Safari)**: Abrí la página → **Compartir** → **Agregar a inicio**.
