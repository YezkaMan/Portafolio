# Suite Operativa

**Portafolio de proyectos digitales de Ronaldo Salazar**

[Visitar el sitio publicado](https://ron-portafolio.web.app/)

## Presentación

Soy Ronaldo Salazar. Desarrollé este portafolio para mostrar tres herramientas web interactivas enfocadas en tareas de finanzas, atención y análisis operativo. Cada proyecto parte de un problema concreto y permite explorar un flujo de trabajo con datos de ejemplo.

El sitio está publicado en Firebase Hosting y se puede probar desde el navegador, sin instalar dependencias ni crear una cuenta.

## Proyectos

### LedgerGuard — conciliación financiera

Herramienta para comparar ventas, liquidaciones de pasarela y abonos bancarios. Permite cargar archivos CSV o TSV, asignar columnas, ajustar tolerancias, ejecutar la conciliación y revisar o exportar los hallazgos.

[Abrir LedgerGuard](https://ron-portafolio.web.app/ledgerguard/)

### RouteDesk AI — clasificación y enrutamiento

Herramienta para revisar solicitudes, identificar señales relevantes y aplicar reglas de prioridad y enrutamiento. Permite trabajar con casos individuales o procesar lotes y exportar resultados.

El flujo basado en reglas funciona localmente. También incluí una integración opcional con modelos de OpenAI o Gemini, que requiere una clave propia y conexión a internet. La clave se ingresa en la interfaz y no se guarda en la aplicación. Esta integración es demostrativa: no uses claves de producción ni envíes información sensible.

[Abrir RouteDesk AI](https://ron-portafolio.web.app/routedesk-ai/)

### MarginLab — análisis de márgenes

Herramienta para calcular márgenes por producto y canal, considerar costos variables y fijos, y explorar escenarios con cambios de insumos, descuentos y volumen.

[Abrir MarginLab](https://ron-portafolio.web.app/marginlab/)

## Funcionalidades compartidas

- Diseño adaptable a pantallas de escritorio y móviles.
- Tema claro y oscuro, con preferencia guardada en el navegador.
- Datos de ejemplo para explorar las herramientas sin cargar información propia.
- Importación y exportación de archivos en los formatos admitidos por cada proyecto.
- Persistencia local de la información mediante `localStorage`.

## Tecnologías

- HTML semántico, CSS y JavaScript sin frameworks.
- `localStorage` para guardar el estado de cada herramienta en el navegador.
- Firebase Hosting para publicar el sitio.
- Integración opcional con las API de OpenAI y Gemini en RouteDesk AI.

## Estructura del proyecto

```text
.
├── index.html       # Portada del portafolio
├── styles.css       # Estilos de la portada
├── theme.css        # Estilos compartidos del tema
├── theme.js         # Cambio entre tema claro y oscuro
├── app.js           # Interacciones de la portada
├── assets/          # Recursos gráficos
├── ledgerguard/     # Aplicación de conciliación
├── routedesk-ai/    # Aplicación de clasificación
└── marginlab/       # Aplicación de análisis de márgenes
```

## Ejecutar localmente

No se requiere un proceso de compilación ni instalar paquetes. Con Python 3 disponible, inicia un servidor desde la carpeta raíz del proyecto:

```powershell
python -m http.server 8000
```

Luego abre [http://localhost:8000](http://localhost:8000) en el navegador. También puedes abrir `index.html` directamente, aunque el servidor local ofrece una experiencia más consistente.

## Despliegue

El sitio está publicado en [Firebase Hosting](https://ron-portafolio.web.app/). Para desplegar una actualización, se requiere Firebase CLI y acceso al proyecto configurado:

```powershell
firebase login
firebase deploy --only hosting
```

La configuración del hosting se encuentra en `firebase.json`.

## Datos, privacidad y alcance

No hay cuentas de usuario, backend ni sincronización entre dispositivos. El estado de las herramientas se guarda en el almacenamiento local del navegador y no se comparte automáticamente entre equipos.

Los escenarios incluidos usan datos ficticios. Si pruebas la integración de RouteDesk AI con un proveedor externo, el texto analizado se envía a ese proveedor junto con la solicitud. Por eso, utiliza únicamente ejemplos o datos anonimizados. Los resultados son demostrativos y no constituyen asesoría contable, financiera ni una evaluación de clientes.

## Estado del proyecto

Los tres proyectos son demostraciones funcionales para mi portafolio. No están planteados como sistemas de producción. Para prepararlos para ese uso, sería necesario incorporar, entre otros aspectos, un backend para proteger las credenciales de API, pruebas automatizadas y validación con datos y archivos reales.
