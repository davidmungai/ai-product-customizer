/**
 * Minimal email sender for order-intake links (Resend HTTP API).
 * If RESEND_API_KEY / INTAKE_FROM_EMAIL are not configured, sending is skipped
 * silently: intake links are still available from the admin dashboard.
 */

export function isEmailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY && process.env.INTAKE_FROM_EMAIL);
}

export async function sendEmail(params: {
  to: string;
  subject: string;
  text: string;
}): Promise<boolean> {
  const key = process.env.RESEND_API_KEY;
  const from = process.env.INTAKE_FROM_EMAIL;
  if (!key || !from || !params.to) return false;
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from,
        to: [params.to],
        subject: params.subject,
        text: params.text,
      }),
    });
    if (!response.ok) {
      console.warn(`[intake] email send failed: HTTP ${response.status}`);
      return false;
    }
    return true;
  } catch (error) {
    console.warn("[intake] email error:", error);
    return false;
  }
}

export async function sendIntakeEmail(params: {
  to: string | null;
  shop: string;
  orderName?: string;
  productTitle?: string;
  link: string;
  expiresAt: Date;
}): Promise<boolean> {
  if (!params.to) return false;
  const subject = `Finish your custom design for order ${params.orderName ?? ""}`.trim();
  const text = [
    "Hi,",
    "",
    `Your order ${params.orderName ?? ""} includes ${params.productTitle ?? "an item"} that needs your custom design.`,
    `Choose or describe your design here: ${params.link}`,
    "",
    `The link expires ${params.expiresAt.toUTCString()}. Your order is held until you approve the design.`,
    "",
    "If you have any questions, just reply to this email.",
  ].join("\n");
  return sendEmail({ to: params.to, subject, text });
}
