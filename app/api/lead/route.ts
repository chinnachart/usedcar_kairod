import { NextResponse } from "next/server";
import { appendRows, serviceAccountConfigured } from "@/lib/google-sheets";
import { sendLeadEmail } from "@/lib/notify";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Saves form leads to the leads Google Sheet (env LEADS_SHEET_ID), before the browser opens LINE.
// Tabs (row 1 = header):
//   sellers: received_at | ref | brand | model | year | mileage | finance | district | phone | source | page | status | note
//   dealers: received_at | ref | dealer | name | phone | location | types | brands | volume | source | status | note
// status / note are left empty for the team to fill in.

const SHEET_ID = process.env.LEADS_SHEET_ID || "";

const FIELDS = {
  sellers: ["brand", "model", "year", "mileage", "finance", "district", "phone"],
  dealers: ["dealer", "name", "phone", "location", "types", "brands", "volume"],
} as const;
type Kind = keyof typeof FIELDS;

// Light abuse guard per server instance: at most 20 leads per IP per 10 minutes.
const hits = new Map<string, number[]>();
function limited(ip: string) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > 20;
}

const clean = (x: unknown, max = 120) => String(x ?? "").replace(/\s+/g, " ").trim().slice(0, max);

function bangkokNow() {
  // "2026-12-09 14:51" in Thai time, readable in the Sheet
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 16).replace("T", " ");
}

export async function POST(req: Request) {
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return NextResponse.json({ ok: false }, { status: 400 }); }

  // honeypot: real people never see or fill this field
  if (clean(b.website)) return NextResponse.json({ ok: true });

  const kind = b.kind as Kind;
  if (!(kind in FIELDS)) return NextResponse.json({ ok: false }, { status: 400 });
  const ref = clean(b.ref, 12);
  if (!/^[A-Z0-9-]{4,12}$/.test(ref)) return NextResponse.json({ ok: false }, { status: 400 });

  const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "local";
  if (limited(ip)) return NextResponse.json({ ok: false }, { status: 429 });

  if (!SHEET_ID || !serviceAccountConfigured()) {
    console.error("[lead] LEADS_SHEET_ID or service account not configured; lead not saved", kind, ref);
    return NextResponse.json({ ok: false }, { status: 503 });
  }

  const values = FIELDS[kind].map((k) => clean(b[k]));
  const source = clean(b.source, 60);
  const row =
    kind === "sellers"
      ? [bangkokNow(), ref, ...values, source, clean(b.page, 200), "", ""]
      : [bangkokNow(), ref, ...values, source, "", ""];

  // Save to the Sheet and send the email alert in parallel; either one failing does not stop the other.
  const v = Object.fromEntries(FIELDS[kind].map((k, i) => [k, values[i]])) as Record<string, string>;
  const subject =
    kind === "sellers"
      ? `ลีดใหม่ ${ref}: ${v.brand} ${v.model} ${v.year} (${v.district})`
      : `เต็นท์สมัครใหม่ ${ref}: ${v.dealer} (${v.location})`;
  const lines: [string, string][] =
    kind === "sellers"
      ? [["รหัส", ref], ["รถ", `${v.brand} ${v.model}`], ["ปี", v.year], ["เลขไมล์", v.mileage], ["ไฟแนนซ์", v.finance],
         ["เขต", v.district], ["เบอร์", v.phone], ["มาจากหน้า", `${source} ${clean(b.page, 200)}`], ["เวลา", row[0]]]
      : [["รหัส", ref], ["เต็นท์", v.dealer], ["ผู้ติดต่อ", v.name], ["เบอร์", v.phone], ["ที่ตั้ง", v.location],
         ["ประเภทรถ", v.types], ["ยี่ห้อที่เน้น", v.brands], ["จำนวน/เดือน", v.volume], ["เวลา", row[0]]];

  const [saved, mailed] = await Promise.allSettled([
    appendRows(SHEET_ID, kind, [row]),
    sendLeadEmail(subject, lines, `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit`),
  ]);
  if (mailed.status === "rejected") console.error("[lead] email failed", kind, ref, String(mailed.reason));
  if (saved.status === "rejected") {
    console.error("[lead] append failed", kind, ref, String(saved.reason));
    return NextResponse.json({ ok: false }, { status: 502 });
  }
  return NextResponse.json({ ok: true });
}
