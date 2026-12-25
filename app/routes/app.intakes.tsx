import { useEffect, useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import {
  displayStatus,
  getIntakeSettings,
  intakeUrl,
  updateIntakeSettings,
} from "../lib/intake.server";
import { isEmailConfigured } from "../lib/email.server";
import { decryptPii } from "../lib/crypto.server";
import { logDataAccess } from "../lib/accesslog.server";
import { maybeRunRetentionSweep } from "../lib/retention.server";

const STATUS_LABEL: Record<string, string> = {
  awaiting_buyer: "Waiting for buyer",
  approved: "Design approved",
  expired: "Link expired",
  cancelled: "Cancelled",
};

const STATUS_TONE: Record<string, "warning" | "success" | "neutral" | "critical"> = {
  awaiting_buyer: "warning",
  approved: "success",
  expired: "neutral",
  cancelled: "critical",
};

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;

  // Personal-data controls: opportunistic retention sweep + access logging.
  await maybeRunRetentionSweep();
  await logDataAccess({ shop, actor: "merchant", action: "intake.list", targetType: "order_intake" });

  const settings = await getIntakeSettings(shop);
  const rows = await prisma.orderIntake.findMany({
    where: { shop },
    orderBy: { createdAt: "desc" },
    take: 100,
  });

  const intakes = rows.map((row) => {
    const status = displayStatus(row);
    return {
      id: row.id,
      orderName: row.orderName,
      productTitle: row.productTitle || "Item",
      variantTitle: row.variantTitle,
      status,
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.tokenExpiresAt.toISOString(),
      prompt: row.prompt,
      customerEmail: decryptPii(row.customerEmail),
      link: status === "awaiting_buyer" ? intakeUrl(shop, row.token) : null,
      orderUrl: row.orderNumber ? `https://${shop}/admin/orders/${row.orderNumber}` : null,
    };
  });

  return {
    settings,
    intakes,
    awaitingCount: intakes.filter((intake) => intake.status === "awaiting_buyer").length,
    approvedCount: intakes.filter((intake) => intake.status === "approved").length,
    emailConfigured: isEmailConfigured(),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const formData = await request.formData();
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(String(formData.get("payload") ?? "")) as Record<string, unknown>;
  } catch {
    return { ok: false, error: "Invalid settings payload." };
  }
  const deadlineHours = Number(parsed?.deadlineHours);
  if (!Number.isFinite(deadlineHours) || deadlineHours < 1 || deadlineHours > 720) {
    return { ok: false, error: "Link validity must be between 1 and 720 hours." };
  }
  const tag = String(parsed?.tag ?? "").trim();
  if (!tag || tag.length > 40) {
    return { ok: false, error: "Product tag must be 1 to 40 characters." };
  }
  await updateIntakeSettings(session.shop, {
    enabled: parsed?.enabled === true,
    tag,
    deadlineHours,
    holdFulfillment: parsed?.holdFulfillment === true,
  });
  return { ok: true, error: "" };
};

interface IntakeFormState {
  enabled: boolean;
  tag: string;
  deadlineHours: string;
  holdFulfillment: boolean;
}

export default function IntakesPage() {
  const data = useLoaderData<typeof loader>();
  const fetcher = useFetcher<typeof action>();
  const shopify = useAppBridge();
  const [form, setForm] = useState<IntakeFormState>({
    enabled: data.settings.enabled,
    tag: data.settings.tag,
    deadlineHours: String(data.settings.deadlineHours),
    holdFulfillment: data.settings.holdFulfillment,
  });

  const saving = fetcher.state !== "idle";

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok) {
      shopify.toast.show("Intake settings saved");
    }
  }, [fetcher.state, fetcher.data, shopify]);

  const save = () => {
    fetcher.submit(
      {
        payload: JSON.stringify({
          enabled: form.enabled,
          tag: form.tag,
          deadlineHours: Number(form.deadlineHours),
          holdFulfillment: form.holdFulfillment,
        }),
      },
      { method: "POST" },
    );
  };

  const copyLink = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      shopify.toast.show("Intake link copied");
    } catch {
      shopify.toast.show("Couldn't copy the link, select and copy it manually");
    }
  };

  return (
    <s-page heading="Custom order intake">
      <s-section heading="Settings">
        <s-stack direction="block" gap="base">
          <s-switch
            label="Create an intake for each order line with the custom tag that arrives without a design"
            checked={form.enabled}
            onChange={(event) => setForm({ ...form, enabled: Boolean(event.currentTarget.checked) })}
          />
          <s-text-field
            label="Product tag that marks custom-order items"
            value={form.tag}
            maxLength={40}
            onChange={(event) => setForm({ ...form, tag: event.currentTarget.value ?? "" })}
          />
          <s-number-field
            label="Intake link validity (hours)"
            value={form.deadlineHours}
            min={1}
            max={720}
            onChange={(event) =>
              setForm({ ...form, deadlineHours: event.currentTarget.value ?? "" })
            }
          />
          <s-switch
            label="Hold fulfillment until the buyer approves a design"
            checked={form.holdFulfillment}
            onChange={(event) =>
              setForm({ ...form, holdFulfillment: Boolean(event.currentTarget.checked) })
            }
          />
          {!data.emailConfigured && (
            <s-paragraph>
              Email sending is not configured yet (set RESEND_API_KEY and INTAKE_FROM_EMAIL). Until
              then, copy the intake links below and send them from your own inbox.
            </s-paragraph>
          )}
          {fetcher.data && fetcher.data.ok === false && (
            <s-banner tone="critical" heading="Couldn't save">
              {fetcher.data.error}
            </s-banner>
          )}
          <div>
            <s-button variant="secondary" onClick={save} {...(saving ? { loading: true } : {})}>
              Save intake settings
            </s-button>
          </div>
        </s-stack>
      </s-section>

      <s-section
        heading={`Intakes · ${data.awaitingCount} awaiting buyer · ${data.approvedCount} approved`}
      >
        {data.intakes.length === 0 ? (
          <s-paragraph>
            No intakes yet. When an order includes a product tagged "{data.settings.tag}" without a
            design attached, an intake appears here with a link to send to the buyer.
          </s-paragraph>
        ) : (
          <s-stack direction="block" gap="base">
            {data.intakes.map((intake) => (
              <s-box key={intake.id} padding="base" borderWidth="base" borderRadius="base">
                <s-stack direction="block" gap="small">
                  <s-stack direction="inline" gap="base">
                    <div style={{ fontWeight: 600 }}>
                      {intake.productTitle}
                      {intake.variantTitle ? ` · ${intake.variantTitle}` : ""}
                    </div>
                    <s-badge tone={STATUS_TONE[intake.status] ?? "neutral"}>
                      {STATUS_LABEL[intake.status] ?? intake.status}
                    </s-badge>
                  </s-stack>
                  <div style={{ fontSize: 13, opacity: 0.75 }}>
                    {intake.orderUrl ? (
                      <s-link href={intake.orderUrl} target="_top">
                        Order {intake.orderName}
                      </s-link>
                    ) : (
                      <span>Order {intake.orderName ?? "n/a"}</span>
                    )}{" "}
                    · created {new Date(intake.createdAt).toLocaleString()}
                    {intake.status === "awaiting_buyer"
                      ? ` · link expires ${new Date(intake.expiresAt).toLocaleString()}`
                      : ""}
                  </div>
                  {intake.prompt && (
                    <div style={{ fontSize: 13 }}>Approved design: {intake.prompt}</div>
                  )}
                  {intake.link && (
                    <s-stack direction="block" gap="small">
                      <code
                        style={{
                          display: "block",
                          padding: 8,
                          borderRadius: 6,
                          background: "rgba(0,0,0,0.05)",
                          fontSize: 12,
                          wordBreak: "break-all",
                        }}
                      >
                        {intake.link}
                      </code>
                      <s-stack direction="inline" gap="small">
                        <s-button
                          variant="secondary"
                          onClick={() => copyLink(intake.link as string)}
                        >
                          Copy intake link
                        </s-button>
                        {intake.customerEmail && (
                          <s-button
                            variant="secondary"
                            href={`mailto:${intake.customerEmail}?subject=${encodeURIComponent(
                              `Finish your custom design for order ${intake.orderName ?? ""}`,
                            )}&body=${encodeURIComponent(
                              `Hi,\n\nYour order ${intake.orderName ?? ""} includes ${
                                intake.productTitle
                              } that needs your custom design. Open this link to preview and approve it:\n\n${
                                intake.link
                              }\n\nThanks!`,
                            )}`}
                          >
                            Email buyer
                          </s-button>
                        )}
                      </s-stack>
                    </s-stack>
                  )}
                </s-stack>
              </s-box>
            ))}
          </s-stack>
        )}
      </s-section>
    </s-page>
  );
}
