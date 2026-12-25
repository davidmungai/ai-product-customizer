import type { LoaderFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { getShopSettings } from "../lib/settings.server";
import { displayStatus } from "../lib/intake.server";
import { logDataAccess } from "../lib/accesslog.server";
import { maybeRunRetentionSweep } from "../lib/retention.server";
import { PROXY_PREFIX } from "../lib/http.server";

/**
 * App proxy: GET /apps/ai-customizer/intake?token=...
 *
 * Buyer-facing post-order customization page. Served on the store's own domain
 * through the app proxy, so it works for buyers arriving from any channel
 * (including AI agents) via the emailed link. The page reuses the existing
 * /generate proxy endpoint and approves through /intake-approve.
 */

interface IntakePageData {
  token: string;
  proxy: string;
  productTitle: string;
  variantTitle: string;
  orderName: string;
  maxPromptLength: number;
  presets: Array<{ id: string; name: string; emoji: string }>;
  productId: string;
  variantId: string;
}

function escapeHtml(value: string): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const STYLES = `
*{box-sizing:border-box}
body{margin:0;padding:24px 16px;background:#f4f4f5;color:#111827;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;line-height:1.45}
.aic-card{max-width:560px;margin:0 auto;background:#fff;border-radius:16px;padding:24px;box-shadow:0 12px 40px rgba(15,23,42,.12)}
h1{font-size:1.35rem;margin:0 0 4px}
h2{font-size:1.15rem;margin:0 0 8px}
.sub{margin:0 0 14px;font-size:.85rem;opacity:.7}
.intro{margin:0 0 16px;font-size:.95rem;opacity:.85}
.label{display:block;font-size:.75rem;font-weight:700;text-transform:uppercase;letter-spacing:.03em;opacity:.7;margin:16px 0 6px}
.chips{display:flex;flex-wrap:wrap;gap:8px}
.chip{border:1px solid rgba(17,24,39,.2);background:#fff;border-radius:999px;padding:8px 12px;font:inherit;font-size:.9rem;cursor:pointer}
.chip[aria-pressed="true"]{background:#111827;border-color:#111827;color:#fff}
textarea{width:100%;padding:12px;border:1px solid rgba(17,24,39,.25);border-radius:10px;font:inherit;resize:vertical}
.meta{display:flex;justify-content:space-between;gap:12px;font-size:.75rem;opacity:.65;margin-top:6px}
.error{margin-top:12px;padding:10px 12px;border-radius:8px;background:#fef2f2;color:#991b1b;font-size:.9rem}
.btn{display:inline-flex;align-items:center;justify-content:center;width:100%;margin-top:14px;padding:12px 18px;border-radius:10px;border:1px solid rgba(17,24,39,.25);background:#fff;color:inherit;font:inherit;font-weight:600;cursor:pointer}
.btn.primary{background:#111827;border-color:#111827;color:#fff}
.btn:disabled{opacity:.6;cursor:wait}
#aic-result img{display:block;width:100%;border-radius:12px;background:#f3f4f6;margin-top:4px}
.caption{font-size:.9rem;opacity:.8;margin:10px 0 0}
.success{padding:14px;border-radius:12px;background:#ecfdf5;color:#065f46}
.success p{margin:0;font-weight:500}
[hidden]{display:none !important}
`;

const INTAKE_SCRIPT = `
(function () {
  var data = JSON.parse(document.getElementById("aic-intake-data").textContent);
  var state = { presetId: null, result: null, busy: false };
  function $(id) { return document.getElementById(id); }
  var promptEl = $("aic-prompt"), countEl = $("aic-count"), errorEl = $("aic-error"), genBtn = $("aic-generate");
  var formEl = $("aic-form"), resultEl = $("aic-result"), imgEl = $("aic-img"), capEl = $("aic-caption");
  var approveBtn = $("aic-approve"), retryBtn = $("aic-retry"), error2El = $("aic-error2"), successEl = $("aic-success");
  promptEl.maxLength = data.maxPromptLength;
  var wrap = $("aic-presets");
  (data.presets || []).forEach(function (preset) {
    var chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip";
    chip.textContent = (preset.emoji || "✨") + " " + preset.name;
    chip.setAttribute("aria-pressed", "false");
    chip.addEventListener("click", function () {
      state.presetId = state.presetId === preset.id ? null : preset.id;
      var chips = wrap.querySelectorAll(".chip");
      for (var i = 0; i < chips.length; i++) chips[i].setAttribute("aria-pressed", "false");
      if (state.presetId) chip.setAttribute("aria-pressed", "true");
      errorEl.hidden = true;
    });
    wrap.appendChild(chip);
  });
  function counter() { countEl.textContent = promptEl.value.length + " / " + data.maxPromptLength; }
  promptEl.addEventListener("input", counter);
  counter();
  function showError(el, message) { el.textContent = message; el.hidden = false; }
  function readJson(response) {
    return response.json().catch(function () { return {}; }).then(function (body) { return { ok: response.ok, data: body }; });
  }
  genBtn.addEventListener("click", function () {
    if (state.busy) return;
    var prompt = promptEl.value.trim();
    if (!prompt && !state.presetId) { showError(errorEl, "Describe your design in a few words or pick a style."); promptEl.focus(); return; }
    state.busy = true;
    genBtn.disabled = true;
    genBtn.textContent = "Designing your look…";
    errorEl.hidden = true;
    fetch(data.proxy + "/generate", {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8", Accept: "application/json" },
      body: JSON.stringify({ productId: data.productId, variantId: data.variantId, prompt: prompt, presetId: state.presetId || undefined, surface: "order", productTitle: data.productTitle })
    }).then(readJson).then(function (out) {
      state.busy = false;
      genBtn.disabled = false;
      genBtn.textContent = "✨ Preview my design";
      if (!out.ok || !out.data.imageUrl) {
        showError(errorEl, (out.data.error && out.data.error.message) || "Something went wrong. Please try again.");
        return;
      }
      state.result = out.data;
      imgEl.src = out.data.imageUrl;
      capEl.textContent = [out.data.presetName, out.data.prompt].filter(Boolean).join(" · ") || "Your custom design";
      formEl.hidden = true;
      resultEl.hidden = false;
      error2El.hidden = true;
      approveBtn.disabled = false;
      approveBtn.textContent = "Approve this design";
    }).catch(function () {
      state.busy = false;
      genBtn.disabled = false;
      genBtn.textContent = "✨ Preview my design";
      showError(errorEl, "Network problem. Please try again.");
    });
  });
  retryBtn.addEventListener("click", function () {
    resultEl.hidden = true;
    formEl.hidden = false;
    error2El.hidden = true;
    promptEl.focus();
  });
  approveBtn.addEventListener("click", function () {
    if (!state.result || state.busy) return;
    state.busy = true;
    approveBtn.disabled = true;
    approveBtn.textContent = "Saving your approval…";
    fetch(data.proxy + "/intake-approve", {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8", Accept: "application/json" },
      body: JSON.stringify({ token: data.token, generationId: state.result.generationId, prompt: state.result.prompt || promptEl.value.trim(), presetId: state.presetId || undefined })
    }).then(readJson).then(function (out) {
      state.busy = false;
      if (!out.ok) {
        approveBtn.disabled = false;
        approveBtn.textContent = "Approve this design";
        showError(error2El, (out.data.error && out.data.error.message) || "Could not save your approval. Please try again.");
        return;
      }
      resultEl.hidden = true;
      successEl.hidden = false;
    }).catch(function () {
      state.busy = false;
      approveBtn.disabled = false;
      approveBtn.textContent = "Approve this design";
      showError(error2El, "Network problem. Please try again.");
    });
  });
})();
`;

function pageShell(title: string, inner: string, withScript: boolean): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)}</title>
<style>${STYLES}</style>
</head>
<body>
<main class="aic-card">${inner}</main>
${withScript ? `<script>${INTAKE_SCRIPT}</script>` : ""}
</body>
</html>`;
}

function htmlResponse(status: number, body: string): Response {
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function messagePage(status: number, heading: string, text: string): Response {
  const inner = `<h1>${escapeHtml(heading)}</h1><p class="intro">${escapeHtml(text)}</p>`;
  return htmlResponse(status, pageShell(heading, inner, false));
}

function intakePage(data: IntakePageData): string {
  const embedded = JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  const heading = `Customize ${data.productTitle}`;
  const sub = [data.orderName ? `Order ${data.orderName}` : "", data.variantTitle || "Custom order"]
    .filter(Boolean)
    .join(" · ");
  const inner = `
<h1>${escapeHtml(heading)}</h1>
<p class="sub">${escapeHtml(sub)}</p>
<p class="intro">Describe how you want this item to look and preview your design. Your order is prepared exactly as you approve it.</p>
<div id="aic-form">
  <div class="label">Pick a style</div>
  <div id="aic-presets" class="chips" role="group" aria-label="Style presets"></div>
  <label class="label" for="aic-prompt">Or describe your own design</label>
  <textarea id="aic-prompt" rows="3" placeholder="e.g. Engrave 'J. Mwangi' in script font, centered"></textarea>
  <div class="meta"><span id="aic-count"></span><span>Tip: pick a style and add your own words.</span></div>
  <div id="aic-error" class="error" role="alert" hidden></div>
  <button id="aic-generate" class="btn primary" type="button">✨ Preview my design</button>
</div>
<div id="aic-result" hidden>
  <img id="aic-img" alt="Your design preview" />
  <p id="aic-caption" class="caption"></p>
  <div id="aic-error2" class="error" role="alert" hidden></div>
  <button id="aic-approve" class="btn primary" type="button">Approve this design</button>
  <button id="aic-retry" class="btn" type="button">Try another</button>
</div>
<div id="aic-success" class="success" hidden>
  <h2>Design approved ✓</h2>
  <p>Thanks! We've saved your approved design and the store will prepare your order exactly as shown.</p>
</div>
<script id="aic-intake-data" type="application/json">${embedded}</script>`;
  return pageShell(heading, inner, true);
}

export async function loader({ request }: LoaderFunctionArgs) {
  const { session } = await authenticate.public.appProxy(request);
  const shop = session?.shop;
  if (!shop) return messagePage(401, "Link not valid", "This customization link is not valid.");

  const url = new URL(request.url);
  const token = url.searchParams.get("token") ?? "";
  if (!/^[a-f0-9]{24,80}$/i.test(token)) {
    return messagePage(404, "Link not valid", "This customization link is not valid.");
  }

  const intake = await prisma.orderIntake.findUnique({ where: { token } });
  if (!intake || intake.shop !== shop) {
    return messagePage(404, "Link not valid", "This customization link is not valid.");
  }

  const status = displayStatus(intake);
  if (status === "approved") {
    return messagePage(
      200,
      "Design approved ✓",
      "We've received your approved design for this item. There's nothing else you need to do.",
    );
  }
  if (status === "cancelled") {
    return messagePage(410, "Request cancelled", "This customization request was cancelled by the store.");
  }
  if (status === "expired") {
    return messagePage(
      410,
      "This link has expired",
      "Contact the store and they can send you a new link for this item.",
    );
  }

  await maybeRunRetentionSweep();
  await logDataAccess({
    shop,
    actor: "buyer",
    action: "intake.view",
    targetType: "order_intake",
    targetId: intake.id,
  });

  const settings = await getShopSettings(shop);
  const data: IntakePageData = {
    token,
    proxy: PROXY_PREFIX,
    productTitle: intake.productTitle || "your item",
    variantTitle: intake.variantTitle || "",
    orderName: intake.orderName || "",
    maxPromptLength: settings.maxPromptLength,
    presets: settings.presets.map((preset) => ({
      id: preset.id,
      name: preset.name,
      emoji: preset.emoji,
    })),
    productId: intake.productId || "",
    variantId: intake.variantId || "",
  };
  return htmlResponse(200, intakePage(data));
}
