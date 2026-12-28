/* AI Product Customizer - render the actual AI design image on cart lines.
   Loaded by the app embed block on every storefront page, so it covers the
   cart page, the cart drawer and order-summary surfaces. */
(function () {
  if (window.__aicCartPreview) return;
  window.__aicCartPreview = true;

  function absoluteUrl(value) {
    if (!value) return "";
    if (/^https?:\/\//i.test(value)) return value;
    return window.location.origin + (value.charAt(0) === "/" ? value : "/" + value);
  }

  // Legacy carts carry a visible "AI Preview" property whose value is the raw
  // URL text; swap that text for the actual image.
  function replaceLegacy(row, img) {
    var dts = row.querySelectorAll(".product-option dt");
    for (var i = 0; i < dts.length; i++) {
      var label = dts[i].textContent.replace(/\s+/g, " ").trim();
      if (label.indexOf("AI Preview") === 0) {
        var dd = dts[i].nextElementSibling;
        if (dd) {
          dd.innerHTML = "";
          dd.appendChild(img);
          return true;
        }
        if (dts[i].parentElement) {
          dts[i].parentElement.appendChild(img);
          return true;
        }
      }
    }
    return false;
  }

  function apply(cart) {
    var items = (cart && cart.items) || [];
    items.forEach(function (item, index) {
      var props = (item && item.properties) || {};
      var raw = props["_ai_preview"] || props["AI Preview"];
      if (!raw) return;
      var row =
        document.getElementById("CartItem-" + (index + 1)) ||
        document.querySelector('[data-item-key="' + item.key + '"]') ||
        document.getElementById("CartItem-" + item.key);
      if (!row || row.querySelector(".aic-cart-preview")) return;
      var img = document.createElement("img");
      img.className = "aic-cart-preview";
      img.src = absoluteUrl(raw);
      img.alt = "Your AI design";
      img.loading = "lazy";
      img.style.cssText =
        "display:block;width:96px;height:96px;object-fit:contain;border-radius:8px;border:1px solid rgba(0,0,0,.1);background:#fff;margin-top:8px;";
      if (!replaceLegacy(row, img)) {
        var holder = row.querySelector(".cart-item__details") || row.querySelector("td") || row;
        holder.appendChild(img);
      }
    });
  }

  function refresh() {
    try {
      fetch("/cart.js", { credentials: "same-origin", headers: { Accept: "application/json" } })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (cart) { if (cart) apply(cart); })
        .catch(function () {});
    } catch (e) {}
  }

  function scheduleRefresh() {
    clearTimeout(window.__aicCartPreviewTimer);
    window.__aicCartPreviewTimer = setTimeout(refresh, 250);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", refresh);
  else refresh();

  document.addEventListener("cart:updated", scheduleRefresh);
  document.addEventListener("shopify:cart:update", scheduleRefresh);
  document.addEventListener("shopify:section:load", scheduleRefresh);

  if (window.fetch) {
    var originalFetch = window.fetch;
    window.fetch = function (input) {
      var promise = originalFetch.apply(this, arguments);
      try {
        var url = typeof input === "string" ? input : (input && input.url) || "";
        if (/\/cart(\.js|\.add|\.change|\.update|\.clear)?(\?|$)/.test(url)) scheduleRefresh();
      } catch (e) {}
      return promise;
    };
  }
})();
