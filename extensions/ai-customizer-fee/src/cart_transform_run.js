// @ts-check

/**
 * AI Customization Fee — Cart Transform function (cart.transform.run).
 *
 * Any cart line that carries an AI design (the visible "AI Design" line
 * property) is repriced by `lineExpand` to:
 *   unit price + base fee + per-option customization fees
 * (per unit, presentment currency).
 *
 * Fees come from server-side data only:
 *   - `$app.fee_cents`  product metafield: base per-unit fee from the product rule
 *   - `$app.fee_table`  product metafield: JSON `{ [optionId]: cents, ["optionId.choiceId"]: cents }`
 *   - `_ai_opts`        line property (JSON array `[{ o, c?, t? }]`): which
 *                       options the shopper chose; only the option *ids* come
 *                       from the line — the amounts come from the metafield.
 * Without an AI design on the line, the line is left untouched.
 *
 * @typedef {import("../generated/api").CartTransformRunInput} CartTransformRunInput
 * @typedef {import("../generated/api").CartTransformRunResult} CartTransformRunResult
 */

/**
 * Sum the option fees for a line from its `_ai_opts` JSON and the product fee table.
 * @param {unknown} tableRaw
 * @param {string | undefined | null} optsRaw
 * @returns {number} total cents
 */
export function optionsFeeCents(tableRaw, optsRaw) {
  if (!tableRaw) return 0;
  // json metafields arrive as parsed objects, but accept a JSON string too.
  let table = tableRaw;
  if (typeof table === "string") {
    try {
      table = JSON.parse(table);
    } catch {
      return 0;
    }
  }
  if (!table || typeof table !== "object") return 0;
  const lookup = /** @type {Record<string, unknown>} */ (table);
  let picks = [];
  try {
    const parsed = JSON.parse(String(optsRaw || "[]"));
    if (Array.isArray(parsed)) picks = parsed;
  } catch {
    return 0;
  }
  let total = 0;
  for (const pick of picks) {
    if (!pick || typeof pick !== "object") continue;
    const optionId = String(/** @type {any} */ (pick).o || "");
    if (!optionId) continue;
    const choiceId = /** @type {any} */ (pick).c ? String(/** @type {any} */ (pick).c) : "";
    const key = choiceId ? `${optionId}.${choiceId}` : optionId;
    const cents = Number(lookup[key] ?? lookup[optionId] ?? 0);
    if (Number.isFinite(cents) && cents > 0) total += cents;
  }
  return total;
}

/**
 * @param {CartTransformRunInput} input
 * @returns {CartTransformRunResult}
 */
export function cartTransformRun(input) {
  const rate = Number(input.presentmentCurrencyRate || 1);
  /** @type {CartTransformRunResult["operations"]} */
  const operations = [];

  for (const line of input.cart.lines) {
    const merchandise = line.merchandise;
    if (merchandise.__typename !== "ProductVariant") continue;

    // Only lines that actually carry an AI design are charged.
    const hasDesign = Boolean(line.aiDesign && String(line.aiDesign.value || "").trim());
    if (!hasDesign) continue;

    const product = merchandise.product;
    // Base per-unit fee from the product rule (shop currency cents).
    const feeCents = Number((product && product.fee ? product.fee.jsonValue : 0) || 0);
    // Per-option fees from the fee table, priced for the chosen options.
    const optsCents = optionsFeeCents(
      product && product.feeTable ? product.feeTable.jsonValue : null,
      line.aiOpts ? line.aiOpts.value : null,
    );

    const totalCents = (Number.isFinite(feeCents) ? Math.max(0, feeCents) : 0) + optsCents;
    if (!(totalCents > 0)) continue;

    const unitAmount = Number(line.cost && line.cost.amountPerQuantity ? line.cost.amountPerQuantity.amount : 0);
    if (!(unitAmount >= 0)) continue;

    const feeAmount = (totalCents / 100) * rate;
    const newUnit = (unitAmount + feeAmount).toFixed(2);

    operations.push({
      lineExpand: {
        cartLineId: line.id,
        expandedCartItems: [
          {
            merchandiseId: merchandise.id,
            quantity: line.quantity,
            price: {
              adjustment: {
                fixedPricePerUnit: { amount: newUnit },
              },
            },
          },
        ],
      },
    });
  }

  return { operations };
}
