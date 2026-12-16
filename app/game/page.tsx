// Sign-up form for the private SagaECO game server. The form posts straight to the
// game server's own sign-up website (SAGA_SIGNUP_URL, e.g. https://203-0-113-5.sslip.io),
// which creates the account and shows the result in a new tab. Nothing is stored here.
// Set SAGA_SIGNUP_URL in the Vercel project settings, then redeploy.
const SIGNUP_URL = (process.env.SAGA_SIGNUP_URL || "").replace(/\/+$/, "");
const NAME_PATTERN = "[A-Za-z0-9_.\\-]{3,32}";

export default function GamePage() {
  if (!SIGNUP_URL.startsWith("https://")) {
    return (
      <section className="saga-card">
        <h1>SagaECO</h1>
        <p>เซิร์ฟเวอร์เกมยังไม่เปิด กลับมาใหม่เร็ว ๆ นี้</p>
        <p>The game server isn&apos;t open yet. Check back soon.</p>
      </section>
    );
  }
  return (
    <section className="saga-card">
      <h1>สมัครบัญชีเกม SagaECO</h1>
      <p className="saga-sub">Create a game account</p>
      <form method="post" action={`${SIGNUP_URL}/register`} target="_blank">
        <label>ชื่อผู้ใช้ / Username
          <input name="username" required maxLength={32} pattern={NAME_PATTERN} autoComplete="username" />
        </label>
        <label>รหัสผ่าน / Password
          <input name="password" type="password" required maxLength={32} pattern={NAME_PATTERN} autoComplete="new-password" />
        </label>
        <label>ยืนยันรหัสผ่าน / Confirm password
          <input name="password2" type="password" required maxLength={32} autoComplete="new-password" />
        </label>
        <label>รหัสเชิญ / Invite code
          <input name="invite" required autoComplete="off" />
        </label>
        <p className="saga-hint">
          ตัวอักษรภาษาอังกฤษ ตัวเลข และ _ . - ยาว 3–32 ตัว / Letters, digits, _ . - only, 3–32 characters.<br />
          อย่าใช้รหัสผ่านเดียวกับบัญชีอื่น / Don&apos;t reuse a password from another account.
        </p>
        <button type="submit">สมัคร / Sign up</button>
      </form>
      <p className="saga-hint">
        เปลี่ยนรหัสผ่าน / Change password:{" "}
        <a href={`${SIGNUP_URL}/`} target="_blank" rel="noopener noreferrer">{SIGNUP_URL.replace("https://", "")}</a>
      </p>
    </section>
  );
}
