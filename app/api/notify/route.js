// Automatic emails (Brevo) for order events and platform messages.
// The browser only says "something happened to order X"; this route reads the
// real data from the database, decides who gets an email, and records each send
// in order_history so the same email is never sent twice.
// Needs the BREVO_API_KEY environment variable in Vercel. Without it nothing is
// sent and the route answers with the emails it would have sent (dry run).

import { createClient } from "@supabase/supabase-js";

const SITE = "https://b2b.minueopticians.com";
const ADMIN = process.env.NOTIFY_ADMIN_EMAIL || "hola@minueopticians.com";
const FROM = { name: "Minuë Opticians", email: "hola@minueopticians.com" };
const isEmail = s => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s || "").trim());
const money = n => (Number(n) || 0).toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " €";
const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const langOfUser = u => ((String(u?.notes || "").match(/\[lang:(fr|es|en|it)\]/) || [])[1]) || u?.lang || "es";
const langOfCountry = c => ({ ES: "es", FR: "fr", BE: "fr", IT: "it", MX: "es", CO: "es", AR: "es", CL: "es" }[String(c || "").toUpperCase()] || "en");

const T = {
  es: { new: "Pedido recibido", preparing: "Pedido en preparación", shipped: "Pedido enviado", delivered: "Pedido entregado",
        newTxt: "Hemos recibido el pedido. Te avisaremos en cada paso.", preparingTxt: "Estamos preparando el pedido en nuestro almacén de Sevilla.",
        shippedTxt: "El pedido ya va de camino.", deliveredTxt: "El pedido figura como entregado. ¡Gracias por confiar en Minuë!",
        shop: "Tienda", units: "Unidades", total: "Total (sin IVA)", track: "Seguir envío", see: "Ver en la plataforma", hello: "Hola",
        msg: "Tienes un mensaje nuevo en la plataforma de Minuë", reply: "Responder" },
  fr: { new: "Commande reçue", preparing: "Commande en préparation", shipped: "Commande expédiée", delivered: "Commande livrée",
        newTxt: "Nous avons bien reçu la commande. Nous vous tiendrons informé à chaque étape.", preparingTxt: "Nous préparons la commande dans notre entrepôt de Séville.",
        shippedTxt: "La commande est en route.", deliveredTxt: "La commande est indiquée comme livrée. Merci de votre confiance !",
        shop: "Boutique", units: "Unités", total: "Total (HT)", track: "Suivre le colis", see: "Voir sur la plateforme", hello: "Bonjour",
        msg: "Vous avez un nouveau message sur la plateforme Minuë", reply: "Répondre" },
  en: { new: "Order received", preparing: "Order being prepared", shipped: "Order shipped", delivered: "Order delivered",
        newTxt: "We have received the order and will keep you posted at every step.", preparingTxt: "We are preparing the order in our Seville warehouse.",
        shippedTxt: "The order is on its way.", deliveredTxt: "The order shows as delivered. Thank you for choosing Minuë!",
        shop: "Shop", units: "Units", total: "Total (excl. VAT)", track: "Track parcel", see: "View on the platform", hello: "Hello",
        msg: "You have a new message on the Minuë platform", reply: "Reply" },
  it: { new: "Ordine ricevuto", preparing: "Ordine in preparazione", shipped: "Ordine spedito", delivered: "Ordine consegnato",
        newTxt: "Abbiamo ricevuto l'ordine. Ti aggiorneremo a ogni passaggio.", preparingTxt: "Stiamo preparando l'ordine nel nostro magazzino di Siviglia.",
        shippedTxt: "L'ordine è in viaggio.", deliveredTxt: "L'ordine risulta consegnato. Grazie per aver scelto Minuë!",
        shop: "Negozio", units: "Unità", total: "Totale (IVA esclusa)", track: "Traccia spedizione", see: "Vedi sulla piattaforma", hello: "Ciao",
        msg: "Hai un nuovo messaggio sulla piattaforma Minuë", reply: "Rispondi" },
};

const layout = (title, bodyHtml, btnText, btnUrl) => `<!doctype html><html><body style="margin:0;background:#f8efe6;font-family:Helvetica,Arial,sans-serif;color:#18332f">
<div style="max-width:560px;margin:0 auto;padding:28px 20px">
<div style="text-align:center;margin-bottom:22px"><img src="https://cdn.shopify.com/s/files/1/0052/2797/0629/files/LOGO_VERDE_MINUE.png?v=1613555706" alt="Minuë" style="height:46px"></div>
<div style="background:#fff;border-radius:12px;padding:26px 24px;border:1px solid #e6dccf">
<h1 style="font-family:Georgia,serif;font-weight:600;font-size:24px;margin:0 0 14px">${esc(title)}</h1>
${bodyHtml}
${btnText ? `<div style="margin-top:22px"><a href="${esc(btnUrl)}" style="display:inline-block;background:#18332f;color:#f8efe6;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600;font-size:14px">${esc(btnText)}</a></div>` : ""}
</div>
<div style="text-align:center;font-size:11px;color:#7a8a86;margin-top:16px">Minuë Opticians · Sevilla · <a href="${SITE}" style="color:#7a8a86">b2b.minueopticians.com</a></div>
</div></body></html>`;

const orderEmail = (lang, kind, o, lines, extraTop) => {
  const t = T[lang] || T.en;
  const rows = (lines || []).map(l => `<tr><td style="padding:6px 0;border-bottom:1px solid #f0e8de;font-size:13px">${esc(l.model)} · ${esc(l.color)}</td><td style="padding:6px 0;border-bottom:1px solid #f0e8de;font-size:13px;text-align:right">× ${esc(l.quantity)}</td></tr>`).join("");
  const units = (lines || []).reduce((s, l) => s + (Number(l.quantity) || 0), 0) || o.items_count || 0;
  const track = kind === "shipped" && (o.track_url || o.track_number)
    ? `<p style="font-size:14px;margin:12px 0 0">${esc(o.carrier || "")} ${esc(o.track_number || "")}</p>` : "";
  const body = `${extraTop || ""}<p style="font-size:14px;line-height:1.5;margin:0 0 16px">${esc(t[kind + "Txt"])}</p>
<table style="width:100%;font-size:14px;margin-bottom:12px"><tr><td style="color:#7a8a86">Nº</td><td style="text-align:right;font-weight:600">${esc(o.order_number)}</td></tr>
<tr><td style="color:#7a8a86">${esc(t.shop)}</td><td style="text-align:right">${esc(o.client_name)}</td></tr>
<tr><td style="color:#7a8a86">${esc(t.units)}</td><td style="text-align:right">${esc(units)}</td></tr>
<tr><td style="color:#7a8a86">${esc(t.total)}</td><td style="text-align:right;font-weight:600">${esc(money(o.total))}</td></tr></table>
${rows ? `<table style="width:100%;border-collapse:collapse">${rows}</table>` : ""}${track}`;
  const btn = kind === "shipped" && o.track_url ? [t.track, o.track_url] : [t.see, SITE];
  return { subject: `${t[kind]} ${o.order_number} · Minuë`, html: layout(t[kind], body, btn[0], btn[1]) };
};

async function sendAll(emails) {
  const key = process.env.BREVO_API_KEY;
  if (!key) return { dryRun: true, emails: emails.map(e => ({ to: e.to, subject: e.subject })), previewHtml: emails[emails.length - 1]?.html };
  const results = [];
  for (const e of emails) {
    const r = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": key, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ sender: FROM, to: [{ email: e.to }], replyTo: { email: ADMIN }, subject: e.subject, htmlContent: e.html }),
    });
    results.push({ to: e.to, ok: r.ok, status: r.status });
  }
  return { sent: results };
}

export async function POST(req) {
  let body;
  try { body = await req.json(); } catch { return Response.json({ error: "bad json" }, { status: 400 }); }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anon) return Response.json({ error: "no db" }, { status: 500 });
  const db = createClient(url, anon);

  // ---------- Order events ----------
  if (body.type === "order" && body.order) {
    const { data: o } = await db.from("orders").select("*").eq("order_number", String(body.order)).maybeSingle();
    if (!o) return Response.json({ skipped: "order not found" });
    if (o.payment_method === "faire" || o.distributor === "Faire") return Response.json({ skipped: "faire order" });
    const kind = body.event === "new" ? "new" : o.status;
    if (!["new", "preparing", "shipped", "delivered"].includes(kind)) return Response.json({ skipped: "status " + o.status });
    // Old orders: no emails for anything older than 120 days.
    if (Date.now() - new Date(o.created_at).getTime() > 120 * 864e5) return Response.json({ skipped: "old order" });
    const tag = "Email automático: " + kind;
    const { data: done } = await db.from("order_history").select("id").eq("order_id", o.order_number).eq("action", tag).limit(1);
    if (done && done.length) return Response.json({ skipped: "already sent" });

    const { data: lines } = await db.from("order_lines").select("model,color,quantity").eq("order_id", o.id);
    let client = null;
    if (o.client_id) client = (await db.from("clients").select("*").eq("id", o.client_id).maybeSingle()).data;
    if (!client && o.client_name) {
      const nm = o.client_name.trim().toLowerCase();
      const cands = (await db.from("clients").select("*").ilike("name", o.client_name.trim().replace(/[%_]/g, "") + "%").limit(20)).data || [];
      client = cands.find(c => String(c.name || "").trim().toLowerCase() === nm) || null;
    }
    const dists = o.distributor && o.distributor !== "Direct"
      ? ((await db.from("users").select("email,lang,notes,name").eq("role", "distributor").eq("company", o.distributor).eq("active", true)).data || []).filter(u => isEmail(u.email))
      : [];

    const emails = [];
    const seen = new Set();
    const add = (to, mail) => { const k = String(to).toLowerCase().trim(); if (!isEmail(k) || seen.has(k)) return; seen.add(k); emails.push({ to: k, ...mail }); };
    if (kind === "new") {
      const by = o.distributor && o.distributor !== "Direct" ? `<p style="font-size:13px;color:#7a8a86;margin:0 0 12px">Distribuidor: ${esc(o.distributor)}</p>` : "";
      const note = o.notes_client ? `<p style="font-size:13px;background:#f8efe6;padding:10px;border-radius:8px;margin:0 0 12px">${esc(o.notes_client)}</p>` : "";
      add(ADMIN, orderEmail("es", "new", o, lines, by + note));
    }
    dists.forEach(u => add(u.email, orderEmail(langOfUser(u), kind, o, lines)));
    if (client && isEmail(client.company_email)) add(client.company_email, orderEmail(langOfCountry(client.country), kind, o, lines));
    if (!emails.length) return Response.json({ skipped: "no recipients" });

    const res = await sendAll(emails);
    if (!res.dryRun) await db.from("order_history").insert({ order_id: o.order_number, action: tag, details: "Enviado a: " + emails.map(e => e.to).join(", "), user_name: "Sistema", user_email: "sistema", user_role: "admin" });
    return Response.json(res);
  }

  // ---------- New platform message ----------
  if (body.type === "message" && body.conversation) {
    const { data: c } = await db.from("conversations").select("*").eq("id", body.conversation).maybeSingle();
    if (!c) return Response.json({ skipped: "conversation not found" });
    const { data: msgs } = await db.from("messages").select("*").eq("conversation_id", c.id).order("created_at", { ascending: false }).limit(1);
    const m = (msgs || [])[0];
    if (!m || Date.now() - new Date(m.created_at).getTime() > 10 * 60 * 1000) return Response.json({ skipped: "no recent message" });
    const fromMinue = m.sender_role === "admin" || m.sender_role === "team";
    let recipients = [];
    if (fromMinue) {
      if (isEmail(c.client_email)) {
        const u = ((await db.from("users").select("email,lang,notes").ilike("email", c.client_email)).data || [])[0];
        recipients.push({ email: c.client_email, lang: langOfUser(u) });
      }
      if (c.client_company) ((await db.from("users").select("email,lang,notes").eq("company", c.client_company).eq("active", true)).data || [])
        .forEach(u => isEmail(u.email) && recipients.push({ email: u.email, lang: langOfUser(u) }));
    } else recipients.push({ email: ADMIN, lang: "es" });
    const seen = new Set(); recipients = recipients.filter(r => { const k = r.email.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
    const emails = recipients.map(r => {
      const t = T[r.lang] || T.en;
      const html = layout(t.msg, `<p style="font-size:13px;color:#7a8a86;margin:0 0 8px">${esc(m.sender_name || "")}${c.client_company && !fromMinue ? " · " + esc(c.client_company) : ""} — ${esc(c.subject || "")}</p>
<div style="font-size:14px;line-height:1.55;white-space:pre-wrap;background:#f8efe6;padding:14px;border-radius:8px">${esc(m.content)}</div>`, t.reply, SITE);
      return { to: r.email, subject: `${c.subject || t.msg} · Minuë`, html };
    });
    if (!emails.length) return Response.json({ skipped: "no recipients" });
    return Response.json(await sendAll(emails));
  }

  return Response.json({ error: "unknown event" }, { status: 400 });
}
