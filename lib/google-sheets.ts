import { createSign } from "node:crypto";

// Minimal Google Sheets client for a service account (no extra npm packages).
// Env: GOOGLE_SA_EMAIL, GOOGLE_SA_PRIVATE_KEY. Each spreadsheet must be shared with GOOGLE_SA_EMAIL as Editor.

const SA_EMAIL = process.env.GOOGLE_SA_EMAIL || "";
const SA_KEY = (process.env.GOOGLE_SA_PRIVATE_KEY || "").replace(/\\n/g, "\n");
const API = "https://sheets.googleapis.com/v4/spreadsheets";

export const serviceAccountConfigured = () => Boolean(SA_EMAIL && SA_KEY);

let cached: { token: string; exp: number } | null = null;

async function accessToken(): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cached && cached.exp - 60 > now) return cached.token;
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({
    iss: SA_EMAIL,
    scope: "https://www.googleapis.com/auth/spreadsheets",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  })}`;
  const sig = createSign("RSA-SHA256").update(unsigned).sign(SA_KEY).toString("base64url");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${sig}` }),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Google auth failed: ${res.status}`);
  const j = (await res.json()) as { access_token: string; expires_in: number };
  cached = { token: j.access_token, exp: now + j.expires_in };
  return j.access_token;
}

/** Call the Sheets REST API for one spreadsheet. `path` starts with "/values/..." */
export async function sheetsCall(spreadsheetId: string, path: string, init: RequestInit = {}) {
  const res = await fetch(`${API}/${spreadsheetId}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${await accessToken()}`, "content-type": "application/json", ...(init.headers || {}) },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Sheets API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

const colLetter = (n: number) => {
  let s = "";
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

// Writes are serialised inside one server instance so two leads at once cannot take the same row.
let queue: Promise<unknown> = Promise.resolve();

/**
 * Add rows under the last filled cell of column A, always starting at column A.
 * (The Sheets "append" call guesses where the table is and can shift rows sideways, so it is not used.)
 * RAW input: values are stored as typed text, never evaluated as formulas.
 */
export function appendRows(spreadsheetId: string, tab: string, rows: (string | number | boolean)[][]) {
  const job = queue.then(async () => {
    const j = (await sheetsCall(spreadsheetId, `/values/${encodeURIComponent(`${tab}!A:A`)}`)) as { values?: string[][] };
    const start = (j.values?.length || 0) + 1;
    const width = Math.max(...rows.map((r) => r.length));
    const range = `${tab}!A${start}:${colLetter(width)}${start + rows.length - 1}`;
    await sheetsCall(spreadsheetId, `/values/${encodeURIComponent(range)}?valueInputOption=RAW`, {
      method: "PUT",
      body: JSON.stringify({ values: rows }),
    });
  });
  queue = job.catch(() => {});
  return job;
}

/** Read a range, e.g. "sellers!A2:K". Empty trailing cells are omitted by the API. */
export async function readRows(spreadsheetId: string, range: string): Promise<string[][]> {
  const j = (await sheetsCall(spreadsheetId, `/values/${encodeURIComponent(range)}`)) as { values?: string[][] };
  return j.values || [];
}

const knownTabs = new Set<string>();

/** Create the tab with a header row if it does not exist yet (checked once per server instance). */
export async function ensureTab(spreadsheetId: string, tab: string, header: string[]) {
  const key = `${spreadsheetId}/${tab}`;
  if (knownTabs.has(key)) return;
  const meta = (await sheetsCall(spreadsheetId, "?fields=sheets.properties.title")) as { sheets?: { properties: { title: string } }[] };
  if (!meta.sheets?.some((s) => s.properties.title === tab)) {
    await sheetsCall(spreadsheetId, ":batchUpdate", {
      method: "POST",
      body: JSON.stringify({ requests: [{ addSheet: { properties: { title: tab, gridProperties: { frozenRowCount: 1 } } } }] }),
    });
    await sheetsCall(spreadsheetId, `/values/${encodeURIComponent(`${tab}!A1`)}?valueInputOption=RAW`, {
      method: "PUT",
      body: JSON.stringify({ values: [header] }),
    });
  }
  knownTabs.add(key);
}
