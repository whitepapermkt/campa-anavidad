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
`api/optin.js` guarda el opt in en Redis (`optin:<código>`, con fecha y el texto aceptado) y manda un aviso al correo que se configura en `/qr` (se guarda en Redis, no en el código). El equipo da el acceso en Substack.
`/qr` muestra quién ya aceptó y quién falta.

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

Regalos de empresa: `e=miranda` muestra el logo de la empresa (opción A); con `&v=b`, la opción B (alianza «Empresa × Whitepaper», logos en blanco). Las empresas se dan de alta en `EMPRESAS`, en `index.html`, con sus logos en `assets/empresas/`.

Los nombres largos (`para`, `de`, `msg`, `activar`, `gift_id`) también funcionan.

Sitio estático, sin build. Cada push a `main` se publica en Vercel.
