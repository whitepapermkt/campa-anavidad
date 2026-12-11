// /api/optin → regalos con QR: cada QR es un enlace corto con el nombre de la persona (creado en /qr con o=1).
// La persona abre su regalo, deja su correo y acepta; al equipo le llega un aviso para darle acceso en Substack.
// Si el cliente dio el correo de la persona (campo c del regalo), solo ese correo se acepta.
//
// GET  ?g=<codigo>                         → { nombre, hecho, correo (oculto en parte) }
// POST { g, correo, acepto: true }          → guarda el opt in y manda el aviso
// POST { clave, accion: "lista" }           → personas con QR y su estado (equipo)
// POST { clave, accion: "aviso", para }     → hasta dos correos (separados por coma) a los que llegan los avisos (equipo; se guarda en Redis, no en el código)
//
// Redis: "g:<codigo>" datos del regalo · "qr" sorted set de códigos con QR · "optin:<codigo>" el opt in · "optin:aviso"
const crypto = require("crypto");
const { redis } = require("./_redis");

const TEXTO_ACEPTO = "Acepto recibir Whitepaper en este correo.";
const MAX_CAMBIOS = 3; // veces que la misma persona puede volver a mandar su correo
const MAX_INTENTOS = 10; // correos que no coinciden, por regalo y por día
const MAX_AVISO = 2; // correos que reciben cada aviso
const VIGENCIA = 60 * 60 * 24 * 400;
const correoOk = (c) => /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i.test(c) && c.length <= 200;
const lista = (s) => [...new Set(String(s || "").toLowerCase().split(/[\s,;]+/).filter(Boolean))];
const esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[ch]));

function oculto(c) {
  const [u, d] = String(c).split("@");
  return (u.length <= 2 ? u[0] + "*" : u.slice(0, 2) + "*".repeat(Math.min(u.length - 2, 6))) + "@" + d;
}
function fechaMX(iso) { // "jueves 10 de diciembre, 16:20"
  const d = new Date(new Date(iso).getTime() - 6 * 3600e3);
  const dias = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
  const meses = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
  return `${dias[d.getUTCDay()]} ${d.getUTCDate()} de ${meses[d.getUTCMonth()]}, ${d.getUTCHours()}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}
function claveOk(body) {
  const esperada = process.env.CLAVE_EQUIPO || "";
  const a = Buffer.from(String(body.clave || "")), b = Buffer.from(esperada);
  return esperada && a.length === b.length && crypto.timingSafeEqual(a, b);
}
async function regalo(c) {
  if (!/^[2-9a-z]{6}$/.test(c)) return null;
  const raw = await redis(["GET", "g:" + c]);
  const d = raw ? JSON.parse(raw) : null;
  return d && d.o ? d : null;
}

async function avisar(para, persona, correo, enlace, fecha, cambio) {
  const apiKey = process.env.RESEND_API_KEY;
  const destinos = lista(para);
  if (!apiKey || !destinos.length) return false;
  const asunto = (cambio ? "Opt in (cambió su correo): " : "Opt in: ") + persona;
  const filas = [["Nombre", persona], ["Correo", correo], ["Fecha", fecha + " (hora del centro)"], ["Su regalo", enlace]];
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.55;color:#141414;max-width:560px">
<p style="margin:0 0 16px"><b>${esc(persona)}</b> ${cambio ? "volvió a mandar su correo" : "decidió activar su suscripción de regalo"}.</p>
<table cellpadding="0" cellspacing="0" style="border-collapse:collapse">${filas.map(([k, v]) =>
    `<tr><td style="padding:4px 18px 4px 0;color:#6b6762">${k}</td><td style="padding:4px 0">${esc(v)}</td></tr>`).join("")}</table>
<p style="margin:18px 0 0">Dale acceso en Substack (suscripción anual). Si respondes este correo, le llega a esa persona.</p></div>`;
  const text = `${persona} ${cambio ? "volvió a mandar su correo" : "decidió activar su suscripción de regalo"}.\n\n` +
    filas.map(([k, v]) => `${k}: ${v}`).join("\n") + "\n\nDale acceso en Substack (suscripción anual).";
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: process.env.REMITENTE || "Whitepaper <regalos@whitepaper.mx>", to: destinos, reply_to: correo, subject: asunto, html, text }),
  });
  return r.ok;
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  try {
    if (req.method === "GET") {
      const c = String((req.query && req.query.g) || "").toLowerCase();
      const d = await regalo(c);
      if (!d) return res.status(404).json({ error: "Este enlace no es de un regalo con QR." });
      const raw = await redis(["GET", "optin:" + c]);
      const o = raw ? JSON.parse(raw) : null;
      return res.status(200).json({ nombre: d.p, hecho: !!o, correo: o ? oculto(o.correo) : "" });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Usa GET o POST." });

    let body = req.body;
    if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = {}; } }
    body = body || {};

    // ---- Equipo
    if (body.accion) {
      if (!claveOk(body)) return res.status(401).json({ error: "Clave incorrecta." });
      if (body.accion === "aviso") {
        const correos = lista(body.para);
        if (!correos.length) return res.status(400).json({ error: "Escribe el correo al que llegan los avisos." });
        if (correos.length > MAX_AVISO) return res.status(400).json({ error: "Para los avisos, máximo dos correos." });
        if (!correos.every(correoOk)) return res.status(400).json({ error: "Revisa los correos para los avisos." });
        const para = correos.join(", ");
        await redis(["SET", "optin:aviso", para]);
        return res.status(200).json({ ok: true, aviso: para });
      }
      if (body.accion === "lista") {
        const z = (await redis(["ZRANGE", "qr", "0", "-1", "WITHSCORES"])) || [];
        const codigos = [], creados = {};
        for (let i = 0; i < z.length; i += 2) { codigos.push(z[i]); creados[z[i]] = Number(z[i + 1]); }
        const aviso = (await redis(["GET", "optin:aviso"])) || "";
        if (!codigos.length) return res.status(200).json({ aviso, items: [] });
        const datos = await redis(["MGET", ...codigos.map((c) => "g:" + c)]);
        const optins = await redis(["MGET", ...codigos.map((c) => "optin:" + c)]);
        const items = codigos.map((c, i) => {
          const d = datos[i] ? JSON.parse(datos[i]) : null, o = optins[i] ? JSON.parse(optins[i]) : null;
          return d && { codigo: c, nombre: d.p, correo: d.c || "", url: `https://${host}/${c}`, creado: new Date(creados[c]).toISOString(),
                        optin: o ? { correo: o.correo, fecha: o.fecha } : null };
        }).filter(Boolean);
        return res.status(200).json({ aviso, items });
      }
      return res.status(400).json({ error: "Acción desconocida." });
    }

    // ---- Persona que recibe el regalo
    const c = String(body.g || "").toLowerCase();
    const d = await regalo(c);
    if (!d) return res.status(404).json({ error: "Este enlace no es de un regalo con QR." });
    const correo = String(body.correo || "").trim().toLowerCase();
    if (!correoOk(correo)) return res.status(400).json({ error: "Revisa tu correo." });
    if (body.acepto !== true) return res.status(400).json({ error: "Marca la casilla para aceptar." });
    if (d.c && correo !== d.c) {
      const n = await redis(["INCR", "optin:intentos:" + c]);
      if (n === 1) await redis(["EXPIRE", "optin:intentos:" + c, "86400"]);
      if (n > MAX_INTENTOS) return res.status(429).json({ error: "Demasiados intentos. Vuelve a intentarlo mañana o pídele ayuda a quien te regaló Whitepaper." });
      return res.status(403).json({ error: "Ese no es el correo que tenemos para ti. Usa tu correo de @" + d.c.split("@")[1] + "." });
    }

    const prev = await redis(["GET", "optin:" + c]);
    const antes = prev ? JSON.parse(prev) : null;
    if (antes && antes.correo === correo) return res.status(200).json({ ok: true, correo: oculto(correo) }); // ya estaba; sin aviso repetido
    const cambios = antes ? (antes.cambios || 0) + 1 : 0;
    if (cambios > MAX_CAMBIOS) return res.status(429).json({ error: "Ya recibimos tu correo. Si necesitas cambiarlo, responde el correo de bienvenida." });

    const fecha = new Date().toISOString();
    const registro = { correo, fecha, acepto: TEXTO_ACEPTO, nombre: d.p, cambios, anterior: antes ? antes.correo : undefined };
    await redis(["SET", "optin:" + c, JSON.stringify(registro), "EX", String(VIGENCIA)]);
    const para = (await redis(["GET", "optin:aviso"])) || "";
    let avisado = false;
    try { avisado = await avisar(para, d.p, correo, `https://${host}/${c}`, fechaMX(fecha), !!antes); } catch (e) { /* el opt in ya quedó guardado */ }
    return res.status(200).json({ ok: true, correo: oculto(correo), avisado });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
