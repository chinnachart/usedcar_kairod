// Client helper: save a form lead to the Google Sheet without delaying the LINE hand-off.

/** Short reference code shown in the LINE message and the Sheet, e.g. "RW-7K3Q", to match a chat to its row. */
export function makeLeadRef() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const a = new Uint8Array(4);
  crypto.getRandomValues(a);
  return "RW-" + Array.from(a, (n) => chars[n % chars.length]).join("");
}

/** Fire-and-forget: keepalive lets the request finish even when the page hands off to LINE. */
export function saveLead(kind: "sellers" | "dealers", data: Record<string, string>) {
  try {
    fetch("/api/lead", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kind, page: location.pathname, ...data }),
      keepalive: true,
    }).catch(() => {});
  } catch {}
}
