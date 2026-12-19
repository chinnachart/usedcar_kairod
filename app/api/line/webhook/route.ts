import { NextResponse, after } from "next/server";
import { createHmac, timingSafeEqual } from "node:crypto";
import { appendRows, ensureTab, readRows, serviceAccountConfigured } from "@/lib/google-sheets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// LINE Messaging API webhook: logs incoming LINE OA chats to the leads Sheet (tab "line_chats").
// READ ONLY toward customers: this route never replies or pushes messages. The only LINE API call it
// makes is GET /v2/bot/profile/{userId} to look up a display name.
// Env: LINE_CHANNEL_SECRET (required, verifies the x-line-signature header),
//      LINE_CHANNEL_ACCESS_TOKEN (optional, only for display names), LEADS_SHEET_ID (shared with the lead forms).
// Keep "Chat" ON next to "Webhook" in LINE Official Account Manager so the team can still answer in the app.

const SECRET = process.env.LINE_CHANNEL_SECRET || "";
const TOKEN = process.env.LINE_CHANNEL_ACCESS_TOKEN || "";
const SHEET_ID = process.env.LEADS_SHEET_ID || "";
const TAB = "line_chats";
const HEADER = ["received_at", "line_user_id", "display_name", "message_type", "text", "ref", "matched_lead", "source_type", "message_id", "status", "note"];

type LineEvent = {
  type: string;
  timestamp: number;
  webhookEventId?: string;
  source?: { type: string; userId?: string; groupId?: string; roomId?: string };
  message?: { id: string; type: string; text?: string; fileName?: string; title?: string; address?: string };
  deliveryContext?: { isRedelivery?: boolean };
};

function validSignature(body: string, signature: string | null) {
  if (!SECRET || !signature) return false;
  const want = Buffer.from(createHmac("sha256", SECRET).update(body).digest("base64"));
  const got = Buffer.from(signature);
  return want.length === got.length && timingSafeEqual(want, got);
}

const bangkok = (ms: number) => new Date(ms + 7 * 3600 * 1000).toISOString().slice(0, 19).replace("T", " ");

const TYPE_LABEL: Record<string, string> = {
  image: "[รูปภาพ]", video: "[วิดีโอ]", audio: "[ข้อความเสียง]", file: "[ไฟล์]", location: "[ตำแหน่ง]", sticker: "[สติกเกอร์]",
};

function messageText(e: LineEvent) {
  if (e.type === "follow") return "[เพิ่มเพื่อน / เลิกบล็อก]";
  if (e.type === "unfollow") return "[บล็อก OA]";
  const m = e.message;
  if (!m) return `[${e.type}]`;
  if (m.type === "text") return (m.text || "").slice(0, 2000);
  if (m.type === "file") return `[ไฟล์] ${m.fileName || ""}`.trim();
  if (m.type === "location") return `[ตำแหน่ง] ${m.title || ""} ${m.address || ""}`.trim();
  return TYPE_LABEL[m.type] || `[${m.type}]`;
}

const names = new Map<string, string>();
async function displayName(userId: string | undefined) {
  if (!userId || !TOKEN) return "";
  if (names.has(userId)) return names.get(userId)!;
  try {
    const res = await fetch(`https://api.line.me/v2/bot/profile/${encodeURIComponent(userId)}`, {
      headers: { authorization: `Bearer ${TOKEN}` },
      cache: "no-store",
    });
    if (!res.ok) return "";
    const name = String(((await res.json()) as { displayName?: string }).displayName || "").slice(0, 80);
    if (names.size > 2000) names.clear();
    names.set(userId, name);
    return name;
  } catch {
    return "";
  }
}

/** Find RW-xxxx refs in sellers/dealers and describe the matching row, e.g. "sellers แถว 5: Toyota Yaris 2020 (บางนา)". */
async function matchRefs(refs: string[]) {
  if (!refs.length) return new Map<string, string>();
  const out = new Map<string, string>();
  const [sellers, dealers] = await Promise.all([
    readRows(SHEET_ID, "sellers!A2:H").catch(() => [] as string[][]),
    readRows(SHEET_ID, "dealers!A2:F").catch(() => [] as string[][]),
  ]);
  for (const ref of refs) {
    const si = sellers.findIndex((r) => (r[1] || "").toUpperCase() === ref);
    if (si >= 0) {
      const r = sellers[si];
      out.set(ref, `sellers แถว ${si + 2}: ${[r[2], r[3], r[4]].filter(Boolean).join(" ")}${r[7] ? ` (${r[7]})` : ""}`);
      continue;
    }
    const di = dealers.findIndex((r) => (r[1] || "").toUpperCase() === ref);
    if (di >= 0) out.set(ref, `dealers แถว ${di + 2}: ${dealers[di][2] || ""}${dealers[di][5] ? ` (${dealers[di][5]})` : ""}`);
  }
  return out;
}

export async function POST(req: Request) {
  const body = await req.text();
  if (!SECRET) {
    console.error("[line] LINE_CHANNEL_SECRET not set");
    return NextResponse.json({ ok: false }, { status: 503 });
  }
  if (!validSignature(body, req.headers.get("x-line-signature"))) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  let events: LineEvent[] = [];
  try { events = (JSON.parse(body) as { events?: LineEvent[] }).events || []; } catch { return NextResponse.json({ ok: false }, { status: 400 }); }

  // LINE's "Verify" button sends an empty events list; answer 200 so the console shows success.
  const wanted = events.filter((e) => e.type === "message" || e.type === "follow" || e.type === "unfollow");
  if (!wanted.length) return NextResponse.json({ ok: true });

  if (!SHEET_ID || !serviceAccountConfigured()) {
    console.error("[line] LEADS_SHEET_ID or service account not configured; chat not logged");
    return NextResponse.json({ ok: true });
  }

  // Answer LINE at once; write to the Sheet after the response is sent.
  after(() => logEvents(wanted));
  return NextResponse.json({ ok: true });
}

async function logEvents(wanted: LineEvent[]) {
  try {
    const texts = wanted.map(messageText);
    const refsPer = texts.map((t) => Array.from(new Set((t.match(/RW-[A-Z0-9]{4}/gi) || []).map((r) => r.toUpperCase()))));
    const [, matches, namesList] = await Promise.all([
      ensureTab(SHEET_ID, TAB, HEADER),
      matchRefs(Array.from(new Set(refsPer.flat()))),
      Promise.all(wanted.map((e) => displayName(e.source?.userId))),
    ]);
    const rows = wanted.map((e, i) => [
      bangkok(e.timestamp || Date.now()),
      e.source?.userId || "",
      namesList[i],
      e.type === "message" ? e.message?.type || "" : e.type,
      texts[i],
      refsPer[i].join(", "),
      refsPer[i].map((r) => matches.get(r) || `${r} (ไม่พบในชีต)`).join(" | "),
      e.source?.type || "",
      e.message?.id || e.webhookEventId || "",
      "",
      e.deliveryContext?.isRedelivery ? "ส่งซ้ำจาก LINE" : "",
    ]);
    await appendRows(SHEET_ID, TAB, rows);
  } catch (err) {
    console.error("[line] failed to log chat", (err as Error).message);
  }
}

// Opening the URL in a browser shows it is alive without exposing anything.
export function GET() {
  return NextResponse.json({ ok: true, info: "LINE webhook. LINE sends POST requests here." });
}
