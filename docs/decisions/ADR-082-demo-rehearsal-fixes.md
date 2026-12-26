# ADR-082: arreglos tras el ensayo de la demostración

Fecha: 2026-12-25. Estado: aceptada (en PR). Con una migración aditiva, no aplicada en la nube. No cambia permisos
ni reglas de bloqueo. (El ADR-081 es el de cobros, en otro PR.)

## Contexto

El ensayo local (PR #54) dejó cinco puntos que el dueño aprobó arreglar antes de mostrar el sistema.

## Decisión

1. **Entrega.** El archivo del formulario es opcional **solo** si la entrega se queda con al menos una foto capturada de
   ese viaje y empresa, imagen, liberada y sin rechazo. Lo comprueba el servidor antes de guardar y otra vez dentro de
   la transacción del envío: si la foto dejó de servir entretanto, el viaje no pasa a «Evidencia enviada». Sin foto ni
   archivo no se entrega. La regla de aprobación (ADR-077) no cambia. Enviada y en revisión, el formulario se oculta;
   vuelve si operaciones la rechaza.
2. **Semáforo del viaje.** Con Cumplimiento apagado no se muestra «Información incompleta» (no bloquea nada y no hay
   dónde completarlo). «No habilitado» y «Con advertencias» se siguen mostrando; las reglas de bloqueo no cambian.
3. **Asignación y sitio.** Las listas muestran código y nombre, tipo o placa. La tarjeta del conductor muestra contacto
   e instrucciones del sitio de la solicitud y de las paradas de **su** viaje. Las notas internas no salen.
4. **Textos.** La auditoría se muestra con nombres en español (`audit-labels.ts`); en la base se guardan los mismos
   códigos. Un código sin nombre sale como «Otra acción» o «Registro» y `audit-labels.test.ts` falla. En pantalla,
   «tenant» pasa a «empresa», «TRIAL» a «Prueba», y el estado del sistema nombra cada componente.
5. **Tilde del pie.** Migración `20261225210000_footer_text_accent`: cambia el valor por defecto de
   `tenant_branding.footer_text` y corrige solo las filas con el texto por defecto exacto.

## Alternativas descartadas

- Quitar el campo de archivo cuando hay fotos: quien no puede usar la cámara lo necesita, y el teléfono puede creer
  «Listo» una foto que operaciones ya rechazó. Decide el servidor.
- Añadir contacto e instrucciones a la copia sin señal (ADR-071): esa copia guarda lo mínimo a propósito. Añadir datos
  personales del sitio al teléfono es una decisión del dueño.
- Guardar nombres legibles en la auditoría: cambiaría datos ya guardados.

## Consecuencias

- Una acción o entidad nueva de auditoría necesita su nombre en `audit-labels.ts`.
- Sin señal, el conductor no ve el contacto del sitio en la vista guardada.
- En la nube, las empresas ya creadas conservan el pie sin tilde hasta aplicar la migración (con aprobación). El código
  funciona con o sin ella.
