# Portafolio de Ronaldo Salazar

En este portafolio presento tres herramientas web interactivas que he creado para explorar conciliación de datos, clasificación de solicitudes y análisis de márgenes. Lo construí con HTML, CSS y JavaScript; puedo recorrer los escenarios de muestra sin instalar dependencias ni configurar un backend.

## Ver el portafolio en local

Desde esta carpeta puedes iniciar un servidor local:

```powershell
python -m http.server 8000
```

Abre `http://localhost:8000`. También puedes desplegar la carpeta completa en cualquier hosting estático cuando decidas publicarlo.

## Aplicaciones

### LedgerGuard

Con LedgerGuard puedo importar CSV o TSV, asignar columnas, ajustar tolerancias, conciliar datos, revisar hallazgos y exportar resultados. El escenario incluido usa datos ficticios.

### RouteDesk AI

Con RouteDesk AI puedo clasificar mensajes, procesar lotes, aplicar prioridades y colas, revisar tickets y exportar resultados. El análisis local funciona sin una API. La integración opcional es demostrativa: la clave se ingresa en memoria y no se guarda. No uso claves de producción ni datos sensibles; para publicar esa conexión, tendría que moverla a un backend protegido.

### MarginLab

Con MarginLab puedo editar productos y costos, calcular márgenes y simular variaciones de insumos, descuentos y volumen. El catálogo inicial usa datos ficticios.

## Datos y alcance

Las aplicaciones guardan el estado en `localStorage` del navegador. No hay usuarios, sincronización entre dispositivos ni backend. Usa datos ficticios o anonimizados para las demos. Los indicadores ilustran el funcionamiento de los modelos y no son resultados de clientes ni asesoría contable o financiera.

## Tecnologías

- HTML semántico, CSS responsive y JavaScript sin framework.
- Tema claro/oscuro compartido y persistente en las cuatro páginas, con transición entre páginas.
- En la portada uso el retrato de `assets/portrait-ronaldo.jpg`; no incluyo ni enlazo el CV original.
- `localStorage` para persistencia local.
- Importación CSV/TSV o JSON y exportación CSV según la herramienta.
- Integración opcional con API en RouteDesk AI; requiere una clave temporal ingresada por el usuario.

## Estado

Presento prototipos funcionales para mi portafolio. Para llevarlos a producción, me falta añadir un backend, pruebas automatizadas, manejo de errores con archivos reales, protección de credenciales y documentación del despliegue elegido.

