// Email alert for each new lead, sent through Resend (https://resend.com).
// Env: RESEND_API_KEY (required to send), LEAD_NOTIFY_EMAIL (who receives it),
//      LEAD_EMAIL_FROM (optional; default works without a verified domain, but then Resend only
//      delivers to the email address of the Resend account itself).
// Without RESEND_API_KEY nothing is sent and leads are still saved to the Sheet.

const KEY = process.env.RESEND_API_KEY || "";
const TO = process.env.LEAD_NOTIFY_EMAIL || "";
const FROM = process.env.LEAD_EMAIL_FROM || "RodWai Leads <onboarding@resend.dev>";

export const emailConfigured = () => Boolean(KEY && TO);

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export async function sendLeadEmail(subject: string, rows: [string, string][], sheetUrl?: string) {
  if (!emailConfigured()) return;
  const text = rows.map(([k, v]) => `${k}: ${v}`).join("\n") + (sheetUrl ? `\n\nดูทั้งหมดใน Google Sheet: ${sheetUrl}` : "");
  const html =
    `<table style="font-family:sans-serif;font-size:15px;border-collapse:collapse">` +
    rows.map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#5b6474">${esc(k)}</td><td style="padding:4px 0"><b>${esc(v)}</b></td></tr>`).join("") +
    `</table>` +
    (sheetUrl ? `<p style="font-family:sans-serif"><a href="${esc(sheetUrl)}">เปิด Google Sheet ลีดทั้งหมด</a></p>` : "");
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ from: FROM, to: TO.split(",").map((s) => s.trim()).filter(Boolean), subject, text, html }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
}
