import { NextResponse } from "next/server";
import { appendRows, serviceAccountConfigured } from "@/lib/google-sheets";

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

  try {
    await appendRows(SHEET_ID, kind, [row]);
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("[lead] append failed", kind, ref, (e as Error).message);
    return NextResponse.json({ ok: false }, { status: 502 });
  }
}
