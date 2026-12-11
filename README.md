# Regala Whitepaper · Navidad 2026

Landing para quien recibe una suscripción anual de Whitepaper como regalo: un sobre que se abre y revela la gift card, lo que incluye la suscripción y cómo activarla.

## Links cortos

`/crear` genera links tipo `campa-anavidad.vercel.app/x7k2mn`. Cómo funciona:
- `api/crear.js` guarda los datos en Upstash Redis (conectado desde Vercel → Storage) y devuelve un código de 6 caracteres. Pide la clave del equipo (`CLAVE_EQUIPO`, en Vercel → Settings → Environment Variables).
- `api/r.js` + el rewrite de `vercel.json` hacen que `/:codigo` abra la landing con esos datos.
- Los links largos (`?p=…&d=…`) siguen funcionando.

## Crear tarjetas

En `/crear` el equipo escribe para quién es, de quién y el mensaje, y obtiene el enlace listo para copiar o enviar por WhatsApp.

## Regalos con QR y opt in

`/qr` (con la clave del equipo): se pega nombre y correo de cada persona, uno por renglón (sirven dos columnas copiadas de Excel, o separados por coma o punto y coma), y se crea un enlace corto con `o=1` para cada persona, con su QR (ZIP con PNG con nombre y SVG para imprenta, y CSV).
Al abrir su QR, la persona ve la landing original con su nombre y, en lugar del botón de activar, un formulario: correo + casilla "Acepto recibir Whitepaper en este correo".
Solo se acepta el correo que dio el cliente para esa persona (sin importar mayúsculas). El correo se guarda en Redis con el código, no viaja en el enlace y la página no lo muestra; si escriben otro, se les pide usar su correo de `@dominio`. Después de 10 correos equivocados, ese QR responde "Demasiados intentos" durante 24 horas a cualquier otro correo; el correcto sigue funcionando. Los QRs creados antes de este cambio, sin correo, aceptan cualquier correo.
`api/optin.js` guarda el opt in en Redis (`optin:<código>`, con fecha y el texto aceptado) y manda un aviso a los correos que se configuran en `/qr` (hasta dos, separados por coma; se guardan en Redis, no en el código). El equipo da el acceso en Substack.
`/qr` muestra quién ya aceptó y quién falta.

En `/qr` y `/miranda-enviar` también se puede subir (o arrastrar) un Excel `.xlsx`, CSV o TSV con la lista (`assets/lista-archivo.js`). Se lee en el navegador, sin subirlo a ningún lado, y llena la caja de personas para revisarla antes de generar o enviar. La columna de correo es la que tiene más correos; el nombre sale del encabezado ("Nombre", "Nombre completo", "Apellido"…) o, si no hay encabezado, de la primera columna con texto. Las filas sin correo no se cargan y se avisa cuáles son. El `.xls` antiguo y Numbers no se leen: hay que guardarlos como `.xlsx` o CSV.

## Personalizar el enlace

```
https://<dominio>/?p=Ana+Paula&d=Carlos&m=Tu+mensaje&a=<enlace de Substack>&g=123
```

| Parámetro | Uso | Límite |
|---|---|---|
| `p` | Nombre de quien recibe | 40 caracteres |
| `d` | Nombre de quien regala | 40 caracteres |
| `m` | Mensaje personal | 280 caracteres |
| `a` | Enlace de activación (solo https de whitepaper.mx o substack.com) | — |
| `g` | Se pasa como `ref` al botón de regalar | 64 caracteres |

Regalos de empresa: `e=miranda` muestra la versión de la empresa. Cada una tiene su opción de diseño en `EMPRESAS` (`opcion`), en `index.html`: A (su logo bajo el titular y en la firma) o B (alianza «Empresa × Whitepaper», logos en blanco); `&v=a` o `&v=b` la cambian. Miranda Partners eligió la B; `/miranda-a` y `/miranda-b` muestran cada opción. Para dar de alta una empresa: su logo en blanco en `assets/empresas/`, la entrada en `EMPRESAS` (`index.html`) y en `api/_empresas.js`, y el encabezado del correo con `email/fuente/hero.html?e=<clave>`.

## Envíos de Miranda Partners

`/miranda-enviar` (con la clave del equipo): se pega nombre y correo de cada persona (como en `/qr`), un mensaje y una firma opcionales, y "Programar" (por omisión el 24 de diciembre a las 8:00, hora del centro) o "Ahora". Para cada persona crea su enlace corto con `e=miranda` y le manda el correo del sobre con el encabezado de la alianza y el asunto "Miranda Partners te regaló un año de Whitepaper".
Los envíos van uno por uno (Resend acepta pocas solicitudes por segundo y la página reintenta si responde "demasiadas"). Cada envío queda en Redis (`envios:miranda`, uno por correo) y la página muestra la lista con su estado (programado, enviado o cancelado), permite cancelar los programados y descargar la lista en CSV. Si se vuelve a pegar a alguien que ya tiene su regalo, se omite.
Los programados también aparecen en la lista de `/crear`; cancelarlos desde ahí los marca como cancelados aquí.

Los nombres largos (`para`, `de`, `msg`, `activar`, `gift_id`) también funcionan.

Sitio estático, sin build. Cada push a `main` se publica en Vercel.
