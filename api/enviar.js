// POST /api/enviar → manda el correo del sobre a quien recibe el regalo, vía Resend.
// Cuerpo JSON: { clave, correo, url, p, d, cuando? }
// cuando (opcional): fecha ISO con zona, p. ej. "2026-12-24T08:00:00-06:00". Resend lo guarda y lo manda
// a esa hora (máximo 30 días antes). Los programados se anotan en Redis para listarlos y cancelarlos
// desde /crear (api/programados.js).
// Variables en Vercel: RESEND_API_KEY (obligatoria), CLAVE_EQUIPO (obligatoria),
// REMITENTE (opcional, por omisión "Whitepaper <regalos@whitepaper.mx>").
const crypto = require("crypto");
const { correoHTML, correoTexto } = require("./_correo");
const { redis } = require("./_redis");

const MAX_ADELANTO = 30 * 24 * 3600e3; // límite de Resend para programar

function limpio(v, max) {
  return String(v || "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "Usa POST." });

  const esperada = process.env.CLAVE_EQUIPO, apiKey = process.env.RESEND_API_KEY;
  if (!esperada) return res.status(500).json({ error: "Falta configurar CLAVE_EQUIPO en Vercel." });
  if (!apiKey) return res.status(500).json({ error: "Falta configurar RESEND_API_KEY en Vercel." });

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  body = body || {};

  const a = Buffer.from(String(body.clave || "")), b = Buffer.from(esperada);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: "Clave incorrecta." });

  const correo = String(body.correo || "").trim().toLowerCase();
  if (!/^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/.test(correo) || correo.length > 200)
    return res.status(400).json({ error: "Revisa el correo de quien recibe." });

  // Solo se permiten enlaces de esta misma campaña (evita que se use para mandar otra cosa)
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  let enlace;
  try {
    const u = new URL(String(body.url || ""));
    if (u.protocol !== "https:" || u.host !== host) throw new Error();
    enlace = u.href;
  } catch (e) { return res.status(400).json({ error: "Primero crea el enlace corto." }); }

  let programado = null;
  if (body.cuando) {
    const t = new Date(String(body.cuando)).getTime(), ahora = Date.now();
    if (!isFinite(t)) return res.status(400).json({ error: "Revisa la fecha de envío." });
    if (t < ahora + 60e3) return res.status(400).json({ error: "Esa hora ya pasó. Elige una más adelante." });
    if (t > ahora + MAX_ADELANTO - 60e3) return res.status(400).json({ error: "Solo se puede programar hasta 30 días antes." });
    programado = new Date(t);
  }

  const para = limpio(body.p, 40), de = limpio(body.d, 40);
  const asunto = de ? `${de} te regaló un año de Whitepaper` : "Tienes un regalo de Whitepaper";
  const enlaceCorreo = enlace + (enlace.includes("?") ? "&" : "?") + "utm_source=correo_regalo&utm_medium=email";

  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: process.env.REMITENTE || "Whitepaper <regalos@whitepaper.mx>",
        to: [correo],
        subject: asunto,
        html: correoHTML(enlaceCorreo.replace(/&/g, "&amp;")),
        text: correoTexto(enlaceCorreo, para, de),
        ...(programado ? { scheduled_at: programado.toISOString() } : {}),
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return res.status(502).json({ error: "Resend: " + (j.message || r.status) });
    if (!programado) return res.status(200).json({ ok: true, id: j.id });

    // Anotarlo para que el equipo vea los pendientes. Si Redis falla, el correo ya quedó programado en Resend.
    const cuando = programado.toISOString();
    let listado = true;
    try {
      const ttl = Math.ceil((programado.getTime() - Date.now()) / 1000) + 7 * 86400;
      await redis(["SET", "prog:" + j.id, JSON.stringify({ id: j.id, correo, p: para, d: de, cuando, url: enlace, creado: new Date().toISOString() }), "EX", String(ttl)]);
      await redis(["ZADD", "prog", String(programado.getTime()), j.id]);
    } catch (e) { listado = false; }
    return res.status(200).json({ ok: true, id: j.id, programado: cuando, listado });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
