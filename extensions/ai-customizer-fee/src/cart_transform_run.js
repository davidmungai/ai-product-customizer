// @ts-check

/**
 * AI Customization Fee — Cart Transform function (cart.transform.run).
 *
 * Any cart line that carries an AI design (the visible "AI Design" line
 * property, or the hidden `_ai_gen` id) and whose product has a per-unit fee
 * set by the merchant (product metafield `$app.fee_cents`, written by the app
 * when a rule is saved) is repriced by `lineExpand` to
 *   unit price + fee   (per unit, presentment currency).
 *
 * The fee is read from the product metafield (server-side data), never from
 * client-supplied line properties, so a shopper can't edit the cart to remove
 * or shrink it. Without an AI design on the line, the line is left untouched.
 *
 * @typedef {import("../generated/api").CartTransformRunInput} CartTransformRunInput
 * @typedef {import("../generated/api").CartTransformRunResult} CartTransformRunResult
 */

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

    // Fee per unit in shop currency minor units (cents), set by the merchant.
    const feeRaw = merchandise.product && merchandise.product.fee ? merchandise.product.fee.jsonValue : 0;
    const feeCents = Number(feeRaw || 0);
    if (!(feeCents > 0)) continue;

    const unitAmount = Number(line.cost && line.cost.amountPerQuantity ? line.cost.amountPerQuantity.amount : 0);
    if (!(unitAmount >= 0)) continue;

    const feeAmount = (feeCents / 100) * rate;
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
