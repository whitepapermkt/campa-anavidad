// POST /api/programados → correos del sobre que están programados y aún no salen.
// Cuerpo JSON: { clave }                      → { items: [{ id, correo, p, d, cuando, url }] } (el más próximo primero)
//              { clave, cancelar: "<id>" }   → cancela ese envío en Resend y lo quita de la lista
// Los anota api/enviar.js en Redis: "prog" (sorted set por hora de envío) y "prog:<id>" (datos).
const crypto = require("crypto");
const { redis } = require("./_redis");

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

  try {
    if (body.cancelar) {
      const id = String(body.cancelar);
      // Solo se cancelan envíos anotados en "prog" (de /crear o de /miranda-enviar)
      if (!/^[0-9a-f-]{36}$/i.test(id) || (await redis(["ZSCORE", "prog", id])) == null)
        return res.status(404).json({ error: "Ese correo ya no está en la lista de programados." });
      const apiKey = process.env.RESEND_API_KEY;
      if (!apiKey) return res.status(500).json({ error: "Falta configurar RESEND_API_KEY en Vercel." });
      const r = await fetch(`https://api.resend.com/emails/${id}/cancel`, {
        method: "POST", headers: { Authorization: `Bearer ${apiKey}` },
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return res.status(502).json({ error: "Resend: " + (j.message || r.status) });
      await redis(["ZREM", "prog", id]);
      const raw = await redis(["GET", "prog:" + id]);
      await redis(["DEL", "prog:" + id]);
      // Si era un regalo de empresa, marcarlo como cancelado en su lista (api/envios.js)
      const x = raw ? JSON.parse(raw) : null;
      if (x && x.e) {
        const ant = await redis(["HGET", "envios:" + x.e, x.correo]);
        const en = ant ? JSON.parse(ant) : null;
        if (en && en.id === id) await redis(["HSET", "envios:" + x.e, x.correo, JSON.stringify({ ...en, cancelado: new Date().toISOString() })]);
      }
      return res.status(200).json({ ok: true });
    }

    // Los que ya salieron dejan de estar pendientes
    await redis(["ZREMRANGEBYSCORE", "prog", "-inf", String(Date.now())]);
    const ids = (await redis(["ZRANGE", "prog", "0", "199"])) || [];
    if (!ids.length) return res.status(200).json({ items: [] });
    const datos = (await redis(["MGET", ...ids.map((id) => "prog:" + id)])) || [];
    const items = datos.filter(Boolean).map((raw) => {
      const x = JSON.parse(raw);
      return { id: x.id, correo: x.correo, p: x.p, d: x.d, cuando: x.cuando, url: x.url };
    });
    return res.status(200).json({ items });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
