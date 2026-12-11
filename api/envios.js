// POST /api/envios → regalos que se mandaron por correo a nombre de una empresa (los anota api/enviar.js).
// Cuerpo JSON: { clave, e }  → { items: [{ id, correo, p, d, url, cuando, enviado, cancelado, estado }] }
// estado: "programado" (aún no sale), "enviado" o "cancelado". Uno por correo: si se vuelve a mandar, queda el último.
const crypto = require("crypto");
const { redis } = require("./_redis");
const EMPRESAS = require("./_empresas");

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "Usa POST." });

  const esperada = process.env.CLAVE_EQUIPO;
  if (!esperada) return res.status(500).json({ error: "Falta configurar CLAVE_EQUIPO en Vercel." });

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  body = body || {};

  const a = Buffer.from(String(body.clave || "")), b = Buffer.from(esperada);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: "Clave incorrecta." });
  const e = String(body.e || "").toLowerCase();
  if (!Object.prototype.hasOwnProperty.call(EMPRESAS, e)) return res.status(400).json({ error: "Empresa desconocida." });

  try {
    const plano = (await redis(["HGETALL", "envios:" + e])) || [];
    const ahora = Date.now(), items = [];
    for (let i = 1; i < plano.length; i += 2) {
      const x = JSON.parse(plano[i]);
      x.estado = x.cancelado ? "cancelado" : x.cuando && new Date(x.cuando).getTime() > ahora ? "programado" : "enviado";
      items.push(x);
    }
    items.sort((x, y) => String(x.p).localeCompare(String(y.p), "es"));
    return res.status(200).json({ items });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
