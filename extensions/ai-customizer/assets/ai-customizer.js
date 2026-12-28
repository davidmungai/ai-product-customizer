/*!
 * AI Product Customizer — storefront widget
 *
 * Powers two theme app blocks:
 *   - product: "Customize with AI" button -> modal -> generates a design ->
 *     adds the variant to the cart with the design as line item properties.
 *   - cart:    lists cart items with per-item "Customize" buttons -> modal ->
 *     updates the existing cart line's properties with the new design.
 *
 * Config + generation go through the app proxy at /apps/ai-customizer/*.
 */
(function () {
  "use strict";

  // Every app block renders this script tag; a page with two blocks executes the
  // file twice. Guard so the widget (and its delegated handlers) only wire up once.
  if (window.__aiCustomizer) return;

  var DEFAULT_PROXY = "/apps/ai-customizer";
  var MAX_PRESET_SELECTION = 1;

  var configCache = {};
  var modal = null; // singleton modal controller
  var state = null; // active modal state

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  function proxyBase(root) {
    return (root && root.getAttribute("data-aic-proxy")) || DEFAULT_PROXY;
  }

  /** Config is per product when a productId is given (?productId=), cached per id. */
  function getConfig(root, productId) {
    var pid = String(productId || "").replace(/[^0-9]/g, "");
    var key = pid || "default";
    if (!configCache[key]) {
      var url = proxyBase(root) + "/config" + (pid ? "?productId=" + encodeURIComponent(pid) : "");
      configCache[key] = fetch(url, {
        headers: { Accept: "application/json" },
        credentials: "same-origin",
        cache: "no-store",
      })
        .then(function (res) {
          if (!res.ok) throw new Error("config " + res.status);
          return res.json();
        })
        .catch(function (error) {
          delete configCache[key];
          throw error;
        });
    }
    return configCache[key];
  }

  function formatMoney(cents, currency) {
    var amount = (Number(cents) || 0) / 100;
    try {
      return new Intl.NumberFormat(undefined, { style: "currency", currency: currency || "USD" }).format(amount);
    } catch (e) {
      return amount.toFixed(2) + " " + (currency || "");
    }
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function triggerEvent(name, detail) {
    try {
      document.dispatchEvent(new CustomEvent(name, { detail: detail, bubbles: true }));
    } catch (e) {
      /* older browsers */
    }
  }

  function pingAdded(generationId) {
    try {
      var base = proxyBase(null);
      fetch(base + "/added", {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        credentials: "same-origin",
        keepalive: true,
        body: JSON.stringify({ generationId: generationId }),
      }).catch(function () {});
    } catch (e) {
      /* metrics only */
    }
  }

  function formatMoney(cents, currency) {
    try {
      return new Intl.NumberFormat(undefined, {
        style: "currency",
        currency: currency || "USD",
      }).format((Number(cents) || 0) / 100);
    } catch (e) {
      return ((Number(cents) || 0) / 100).toFixed(2);
    }
  }

  function absoluteUrl(path) {
    try {
      return new URL(path, window.location.origin).href;
    } catch (e) {
      return path;
    }
  }

  /** Line item properties attached to the cart line. `_ai_gen` is hidden in checkout/emails. */
  function buildProperties(existing, result, label) {
    var props = {};
    Object.keys(existing || {}).forEach(function (key) {
      props[key] = existing[key];
    });
    props["AI Design"] = label;
    props["AI Preview"] = absoluteUrl(result.imageUrl);
    props["_ai_gen"] = result.generationId;
    if (result && result.optsAttribute) props["_ai_opts"] = result.optsAttribute;
    if (result && result.customizations && result.customizations.length) {
      result.customizations.forEach(function (c) {
        if (c && c.type) props[String(c.type).slice(0, 40)] = String(c.value || "").slice(0, 80);
      });
    }
    return props;
  }

  function designLabel(result) {
    var parts = [];
    if (result.presetName) parts.push(result.presetName);
    if (result.prompt) parts.push(result.prompt);
    return (parts.join(": ") || "Custom AI design").slice(0, 200);
  }

  /** Current variant id on the product page (honours a variant the shopper picked). */
  function currentVariantId(root) {
    var scope = (root && root.closest && root.closest(".shopify-section, [id^='shopify-section']")) || document;
    var input = scope.querySelector('form[action*="/cart/add"] [name="id"]');
    if (!input && scope !== document) {
      input = document.querySelector('form[action*="/cart/add"] [name="id"]');
    }
    if (input && input.value) return String(input.value).replace(/[^0-9]/g, "");
    return root ? root.getAttribute("data-aic-variant-id") || "" : "";
  }

  // ---------------------------------------------------------------------------
  // Modal (singleton)
  // ---------------------------------------------------------------------------

  function buildModal() {
    var overlay = el("div", "aic-overlay");
    overlay.setAttribute("hidden", "");
    overlay.setAttribute("data-aic-overlay", "");

    var dialog = el("div", "aic-modal");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", "aic-modal-title");
    dialog.setAttribute("tabindex", "-1");

    // Header
    var header = el("div", "aic-modal__header");
    var titleEl = el("h2", "aic-modal__title");
    titleEl.id = "aic-modal-title";
    var closeBtn = el("button", "aic-close", "×");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Close");
    header.appendChild(titleEl);
    header.appendChild(closeBtn);

    // Form view
    var formView = el("div", "aic-view aic-view--form");
    var introEl = el("p", "aic-modal__intro");
    var customizationsWrap = el("div", "aic-customizations");
    customizationsWrap.setAttribute("hidden", "");
    var presetsLabel = el("div", "aic-label", "Pick a style");
    var presetsWrap = el("div", "aic-presets");
    presetsWrap.setAttribute("role", "group");
    presetsWrap.setAttribute("aria-label", "Style presets");

    var promptLabel = el("label", "aic-label", "Or describe your own design");
    promptLabel.setAttribute("for", "aic-prompt");
    var textarea = el("textarea", "aic-textarea");
    textarea.id = "aic-prompt";
    textarea.rows = 3;
    textarea.placeholder = "e.g. Deep forest green with a gold crest on the chest";

    var metaRow = el("div", "aic-meta");
    var counterEl = el("span", "aic-counter");
    var hintEl = el("span", "aic-hint", "Tip: pick a style and add your own words for the best result.");
    metaRow.appendChild(counterEl);
    metaRow.appendChild(hintEl);

    var feeEl = el("p", "aic-fee");
    feeEl.setAttribute("hidden", "");

    var errorEl = el("div", "aic-error");
    errorEl.setAttribute("role", "alert");
    errorEl.setAttribute("hidden", "");

    var generateBtn = el("button", "aic-btn aic-btn--primary aic-generate");
    generateBtn.type = "button";
    generateBtn.textContent = "✨ Generate design";

    formView.appendChild(introEl);
    formView.appendChild(customizationsWrap);
    formView.appendChild(presetsLabel);
    formView.appendChild(presetsWrap);
    formView.appendChild(promptLabel);
    formView.appendChild(textarea);
    formView.appendChild(metaRow);
    formView.appendChild(feeEl);
    formView.appendChild(errorEl);
    formView.appendChild(generateBtn);

    // Result view
    var resultView = el("div", "aic-view aic-view--result");
    resultView.setAttribute("hidden", "");
    var resultImg = el("img", "aic-result__img");
    resultImg.alt = "Your AI design preview";
    var resultCaption = el("p", "aic-result__caption");
    var resultError = el("div", "aic-error");
    resultError.setAttribute("role", "alert");
    resultError.setAttribute("hidden", "");
    var resultActions = el("div", "aic-result__actions");
    var acceptBtn = el("button", "aic-btn aic-btn--primary aic-accept");
    acceptBtn.type = "button";
    var retryBtn = el("button", "aic-btn aic-btn--secondary aic-retry", "Try another");
    retryBtn.type = "button";
    resultActions.appendChild(acceptBtn);
    resultActions.appendChild(retryBtn);

    var successBox = el("div", "aic-success");
    successBox.setAttribute("hidden", "");
    var successText = el("p", "aic-success__text");
    var successActions = el("div", "aic-success__actions");
    successBox.appendChild(successText);
    successBox.appendChild(successActions);

    resultView.appendChild(resultImg);
    resultView.appendChild(resultCaption);
    resultView.appendChild(resultError);
    resultView.appendChild(resultActions);
    resultView.appendChild(successBox);

    dialog.appendChild(header);
    dialog.appendChild(formView);
    dialog.appendChild(resultView);
    overlay.appendChild(dialog);
    document.body.appendChild(overlay);

    var ctrl = {
      overlay: overlay,
      dialog: dialog,
      titleEl: titleEl,
      closeBtn: closeBtn,
      formView: formView,
      introEl: introEl,
      customizationsWrap: customizationsWrap,
      customInputs: {},
      presetsWrap: presetsWrap,
      promptLabel: promptLabel,
      metaRow: metaRow,
      textarea: textarea,
      counterEl: counterEl,
      feeEl: feeEl,
      errorEl: errorEl,
      generateBtn: generateBtn,
      resultView: resultView,
      resultImg: resultImg,
      resultCaption: resultCaption,
      resultError: resultError,
      resultActions: resultActions,
      acceptBtn: acceptBtn,
      retryBtn: retryBtn,
      successBox: successBox,
      successText: successText,
      successActions: successActions,
      lastFocus: null,
    };

    closeBtn.addEventListener("click", closeModal);
    overlay.addEventListener("mousedown", function (event) {
      if (event.target === overlay) closeModal();
    });
    document.addEventListener("keydown", function (event) {
      if (overlay.hasAttribute("hidden")) return;
      if (event.key === "Escape") {
        event.preventDefault();
        closeModal();
        return;
      }
      if (event.key === "Tab") trapFocus(event, dialog);
    });

    return ctrl;
  }

  function trapFocus(event, dialog) {
    var focusable = dialog.querySelectorAll(
      'button:not([disabled]):not([hidden]), textarea, a[href], [tabindex]:not([tabindex="-1"])'
    );
    var visible = [];
    for (var i = 0; i < focusable.length; i++) {
      var node = focusable[i];
      if (node.offsetParent !== null) visible.push(node);
    }
    if (!visible.length) return;
    var first = visible[0];
    var last = visible[visible.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function ensureModal() {
    if (!modal) modal = buildModal();
    return modal;
  }

  function closeModal() {
    if (!modal) return;
    modal.overlay.setAttribute("hidden", "");
    document.documentElement.style.overflow = "";
    if (state && state.root) {
      var trigger = state.root.querySelector("[data-aic-open], .aic-cart-open");
      if (trigger && typeof trigger.focus === "function") trigger.focus();
    } else if (modal.lastFocus && typeof modal.lastFocus.focus === "function") {
      modal.lastFocus.focus();
    }
    state = null;
  }

  function showError(target, message) {
    target.textContent = message;
    target.removeAttribute("hidden");
  }

  function clearError(target) {
    target.textContent = "";
    target.setAttribute("hidden", "");
  }

  function updateFeeDisplay(ctrl) {
    if (!state) return;
    var cents =
      state.config && state.config.surcharge && state.config.surcharge.cents
        ? Number(state.config.surcharge.cents)
        : 0;
    var defs = (state.config && state.config.customizations) || [];
    defs.forEach(function (def) {
      var input = ctrl.customInputs ? ctrl.customInputs[def.id] : null;
      var v = input
        ? input.value
          ? String(input.value).trim()
          : ""
        : String((state.customValues && state.customValues[def.id]) || "").trim();
      if (v && Number(def.feeCents) > 0) cents += Number(def.feeCents);
    });
    if (cents > 0) {
      var currency = state.config.surcharge ? state.config.surcharge.currency : null;
      ctrl.feeEl.textContent = "Customization fee: " + formatMoney(cents, currency) + " per item";
      ctrl.feeEl.removeAttribute("hidden");
    } else {
      ctrl.feeEl.setAttribute("hidden", "");
    }
  }

  function renderCustomizations(config, ctrl) {
    var wrap = ctrl.customizationsWrap;
    wrap.innerHTML = "";
    ctrl.customInputs = {};
    var defs = (config && config.customizations) || [];
    if (!defs.length) {
      wrap.setAttribute("hidden", "");
      return;
    }
    wrap.removeAttribute("hidden");
    wrap.appendChild(el("div", "aic-label", "Customize this product"));
    defs.forEach(function (def) {
      var block = el("div", "aic-customization");
      var lab = el("label", "aic-customization__label");
      lab.setAttribute("for", "aic-cust-" + def.id);
      lab.textContent = def.type + (def.required ? " *" : "");
      if (Number(def.feeCents) > 0) {
        lab.appendChild(
          el(
            "span",
            "aic-customization__fee",
            " +" + formatMoney(def.feeCents, config.surcharge ? config.surcharge.currency : null),
          ),
        );
      }
      var desc = el("div", "aic-customization__desc", def.description || "");

      // Defined options: the shopper picks one of the merchant's choices (chips),
      // no free-text input.
      if (def.inputMode === "options" && def.choices && def.choices.length) {
        var chipsWrap = el("div", "aic-presets");
        chipsWrap.setAttribute("role", "group");
        chipsWrap.setAttribute("aria-label", def.type);
        def.choices.forEach(function (choice) {
          var chip = el("button", "aic-chip", choice);
          chip.type = "button";
          chip.setAttribute("data-aic-choice", choice);
          chip.setAttribute("aria-pressed", "false");
          chip.addEventListener("click", function () {
            var current = (state.customValues && state.customValues[def.id]) || "";
            var next = current === choice ? "" : choice;
            state.customValues[def.id] = next;
            var siblings = chipsWrap.querySelectorAll(".aic-chip");
            for (var k = 0; k < siblings.length; k++) {
              siblings[k].setAttribute(
                "aria-pressed",
                siblings[k].getAttribute("data-aic-choice") === next ? "true" : "false",
              );
            }
            clearError(ctrl.errorEl);
            updateFeeDisplay(ctrl);
          });
          chipsWrap.appendChild(chip);
        });
        block.appendChild(lab);
        block.appendChild(desc);
        block.appendChild(chipsWrap);
        wrap.appendChild(block);
        return;
      }

      var input = el("input", "aic-input");
      input.type = "text";
      input.id = "aic-cust-" + def.id;
      input.maxLength = 80;
      input.autocomplete = "off";
      input.placeholder = def.description || def.type;
      input.value = "";
      input.addEventListener("input", function () {
        if (state) state.customValues[def.id] = input.value;
        clearError(ctrl.errorEl);
        updateFeeDisplay(ctrl);
      });
      block.appendChild(lab);
      block.appendChild(desc);
      block.appendChild(input);
      wrap.appendChild(block);
      ctrl.customInputs[def.id] = input;
    });
  }

  function renderPresets(config, ctrl) {
    ctrl.presetsWrap.innerHTML = "";
    (config.presets || []).forEach(function (preset) {
      var chip = el("button", "aic-chip");
      chip.type = "button";
      chip.setAttribute("data-aic-preset", preset.id);
      chip.setAttribute("aria-pressed", "false");
      var emoji = el("span", "aic-chip__emoji", preset.emoji || "✨");
      emoji.setAttribute("aria-hidden", "true");
      chip.appendChild(emoji);
      chip.appendChild(document.createTextNode(preset.name));
      chip.addEventListener("click", function () {
        var wasSelected = state.selectedPresetId === preset.id;
        if (wasSelected) {
          state.selectedPresetId = null;
        } else {
          state.selectedPresetId = preset.id;
        }
        var chips = ctrl.presetsWrap.querySelectorAll(".aic-chip");
        for (var i = 0; i < chips.length; i++) {
          var id = chips[i].getAttribute("data-aic-preset");
          var selected = state.selectedPresetId === id;
          chips[i].setAttribute("aria-pressed", selected ? "true" : "false");
        }
        clearError(ctrl.errorEl);
      });
      ctrl.presetsWrap.appendChild(chip);
    });
  }

  function updateCounter(ctrl) {
    var max = (state.config && state.config.maxPromptLength) || 280;
    var length = ctrl.textarea.value.length;
    ctrl.counterEl.textContent = length + " / " + max;
  }

  function setGenerating(ctrl, generating) {
    state.generating = generating;
    ctrl.generateBtn.disabled = generating;
    ctrl.generateBtn.classList.toggle("aic-btn--loading", generating);
    ctrl.generateBtn.textContent = generating ? "Designing your look…" : "✨ Generate design";
    ctrl.textarea.disabled = generating;
    var chips = ctrl.presetsWrap.querySelectorAll(".aic-chip");
    for (var i = 0; i < chips.length; i++) chips[i].disabled = generating;
  }

  function resetToForm(ctrl) {
    state.result = null;
    ctrl.formView.removeAttribute("hidden");
    ctrl.resultView.setAttribute("hidden", "");
    ctrl.successBox.setAttribute("hidden", "");
    ctrl.resultActions.removeAttribute("hidden");
    clearError(ctrl.errorEl);
    clearError(ctrl.resultError);
  }

  function openModal(root, config, ctx) {
    var ctrl = ensureModal();
    modal.lastFocus = document.activeElement;
    state = {
      root: root,
      config: config,
      ctx: ctx,
      selectedPresetId: null,
      customValues: {},
      generating: false,
      result: null,
    };

    ctrl.titleEl.textContent = config.modalTitle || "Design it your way";
    ctrl.introEl.textContent = config.modalIntro || "";
    ctrl.introEl.style.display = config.modalIntro ? "" : "none";
    ctrl.textarea.value = "";
    ctrl.textarea.maxLength = config.maxPromptLength || 280;
    var allowFreeform = config.allowFreeform !== false;
    ctrl.textarea.style.display = allowFreeform ? "" : "none";
    ctrl.promptLabel.style.display = allowFreeform ? "" : "none";
    ctrl.metaRow.style.display = allowFreeform ? "" : "none";
    updateFeeDisplay(ctrl);
    ctrl.errorEl.setAttribute("hidden", "");
    ctrl.resultError.setAttribute("hidden", "");
    renderCustomizations(config, ctrl);
    renderPresets(config, ctrl);
    resetToForm(ctrl);
    updateCounter(ctrl);
    setGenerating(ctrl, false);

    var existingDesign =
      ctx.cartItem && ctx.cartItem.properties ? ctx.cartItem.properties["AI Design"] : "";
    if (existingDesign) {
      ctrl.introEl.textContent =
        "This item already has an AI design (" +
        existingDesign +
        "). Generating a new one replaces it.";
      ctrl.introEl.style.display = "";
    }

    ctrl.overlay.removeAttribute("hidden");
    document.documentElement.style.overflow = "hidden";
    document.body.classList.add("aic-modal-open");
    ctrl.dialog.focus();
    if (allowFreeform) ctrl.textarea.focus();
  }

  function showResult(result) {
    var ctrl = modal;
    ctrl.formView.setAttribute("hidden", "");
    ctrl.resultView.removeAttribute("hidden");
    ctrl.successBox.setAttribute("hidden", "");
    ctrl.resultActions.removeAttribute("hidden");
    clearError(ctrl.resultError);
    ctrl.resultImg.src = result.imageUrl;
    var caption = [];
    if (result.customizations && result.customizations.length) {
      caption.push(
        result.customizations
          .map(function (c) {
            return c.type + ": " + c.value;
          })
          .join(", "),
      );
    }
    if (result.presetName) caption.push(result.presetName);
    if (result.prompt) caption.push(result.prompt);
    ctrl.resultCaption.textContent = caption.join(" · ") || "Your custom design";
    ctrl.acceptBtn.disabled = false;
    ctrl.acceptBtn.classList.remove("aic-btn--loading");
    ctrl.acceptBtn.textContent =
      state.ctx.surface === "cart" ? "Save design to this item" : "Add design to cart";
    ctrl.retryBtn.focus();
  }

  function generate() {
    if (!state || state.generating) return;
    var ctrl = modal;
    var freeformOn = !state.config || state.config.allowFreeform !== false;
    var prompt = freeformOn ? ctrl.textarea.value.trim() : "";

    var customizations = [];
    var custDefs = (state.config && state.config.customizations) || [];
    for (var ci = 0; ci < custDefs.length; ci++) {
      var def = custDefs[ci];
      var custInput = ctrl.customInputs ? ctrl.customInputs[def.id] : null;
      var custValue = custInput
        ? custInput.value
          ? String(custInput.value).replace(/\s+/g, " ").trim()
          : ""
        : String((state.customValues && state.customValues[def.id]) || "").trim();
      if (def.required && !custValue) {
        showError(ctrl.errorEl, def.type + " is required.");
        if (custInput) custInput.focus();
        return;
      }
      if (custValue) customizations.push({ customizationId: def.id, value: custValue.slice(0, 80) });
    }

    if (!prompt && !state.selectedPresetId && customizations.length === 0) {
      showError(
        ctrl.errorEl,
        freeformOn
          ? "Fill in a customization, describe your design in a few words or pick a style."
          : "Fill in a customization or pick one of the styles to continue.",
      );
      if (freeformOn) ctrl.textarea.focus();
      return;
    }
    clearError(ctrl.errorEl);
    setGenerating(ctrl, true);

    var base = proxyBase(state.root);
    fetch(base + "/generate", {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=UTF-8", Accept: "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({
        productId: state.ctx.productId,
        variantId: state.ctx.variantId,
        prompt: prompt,
        presetId: state.selectedPresetId || undefined,
        customizations: customizations,
        surface: state.ctx.surface,
        productTitle: state.ctx.productTitle,
      }),
    })
      .then(function (res) {
        return res
          .json()
          .catch(function () {
            return {};
          })
          .then(function (data) {
            return { ok: res.ok, data: data };
          });
      })
      .then(function (out) {
        if (!state) return; // modal closed meanwhile
        setGenerating(ctrl, false);
        if (!out.ok || !out.data || !out.data.imageUrl) {
          var message =
            (out.data && out.data.error && out.data.error.message) ||
            "Something went wrong. Please try again.";
          showError(ctrl.errorEl, message);
          return;
        }
        state.result = out.data;
        showResult(out.data);
      })
      .catch(function () {
        if (!state) return;
        setGenerating(ctrl, false);
        showError(ctrl.errorEl, "Network problem. Check your connection and try again.");
      });
  }

  function setBusy(button, busy, label) {
    button.disabled = busy;
    button.classList.toggle("aic-btn--loading", busy);
    if (label) button.textContent = busy ? "Working…" : label;
  }

  function showSuccess(message, links) {
    var ctrl = modal;
    ctrl.resultActions.setAttribute("hidden", "");
    ctrl.successBox.removeAttribute("hidden");
    ctrl.successText.textContent = message;
    ctrl.successActions.innerHTML = "";
    (links || []).forEach(function (item) {
      var link = el("a", "aic-btn " + (item.primary ? "aic-btn--primary" : "aic-btn--secondary"), item.label);
      link.href = item.href;
      ctrl.successActions.appendChild(link);
    });
    var keep = el("button", "aic-btn aic-btn--secondary", "Keep customizing");
    keep.type = "button";
    keep.addEventListener("click", function () {
      resetToForm(ctrl);
      ctrl.formView.removeAttribute("hidden");
      ctrl.textarea.focus();
    });
    ctrl.successActions.appendChild(keep);
  }

  function acceptDesign() {
    if (!state || !state.result) return;
    var ctrl = modal;
    clearError(ctrl.resultError);

    if (state.ctx.surface === "cart") {
      saveToCartLine(ctrl);
    } else {
      addToCart(ctrl);
    }
  }

  function addToCart(ctrl) {
    var result = state.result;
    var label = designLabel(result);
    var props = buildProperties(null, result, label);
    var variantId =
      currentVariantId(state.root) || state.ctx.variantId || "";
    variantId = String(variantId).replace(/[^0-9]/g, "");
    if (!variantId) {
      showError(ctrl.resultError, "Pick a product option first, then try again.");
      return;
    }
    setBusy(ctrl.acceptBtn, true, "Add design to cart");

    fetch("/cart/add.js", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({
        items: [{ id: Number(variantId), quantity: 1, properties: props }],
      }),
    })
      .then(function (res) {
        return res
          .json()
          .catch(function () {
            return {};
          })
          .then(function (data) {
            return { ok: res.ok, data: data };
          });
      })
      .then(function (out) {
        setBusy(ctrl.acceptBtn, false, "Add design to cart");
        if (!out.ok) {
          showError(
            ctrl.resultError,
            out.data.description || out.data.message || "Could not add to cart. Please try again."
          );
          return;
        }
        pingAdded(result.generationId);
        triggerEvent("aic:added", {
          generationId: result.generationId,
          variantId: variantId,
          surface: "product",
        });
        triggerEvent("cart:refresh", { source: "ai-customizer" });
        showSuccess("Added to cart ✓", [{ label: "View cart", href: "/cart", primary: true }]);
      })
      .catch(function () {
        setBusy(ctrl.acceptBtn, false, "Add design to cart");
        showError(ctrl.resultError, "Network problem. Please try again.");
      });
  }

  function saveToCartLine(ctrl) {
    var item = state.ctx.cartItem;
    var result = state.result;
    if (!item) {
      showError(ctrl.resultError, "This item is no longer in your cart.");
      return;
    }
    var label = designLabel(result);
    var props = buildProperties(item.properties, result, label);
    var lineKey = item.key || item.id;
    setBusy(ctrl.acceptBtn, true, "Save design to this item");

    fetch("/cart/change.js", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({
        line: lineKey,
        quantity: item.quantity,
        properties: props,
      }),
    })
      .then(function (res) {
        return res
          .json()
          .catch(function () {
            return {};
          })
          .then(function (data) {
            return { ok: res.ok, data: data };
          });
      })
      .then(function (out) {
        setBusy(ctrl.acceptBtn, false, "Save design to this item");
        if (!out.ok) {
          showError(
            ctrl.resultError,
            out.data.description || out.data.message || "Could not update your cart item. Please try again."
          );
          return;
        }
        pingAdded(result.generationId);
        triggerEvent("aic:added", {
          generationId: result.generationId,
          variantId: item.variant_id,
          surface: "cart",
        });
        triggerEvent("aic:cart-updated", { generationId: result.generationId });
        showSuccess("Design saved ✓ Updating your cart…", []);
        window.setTimeout(function () {
          window.location.reload();
        }, 700);
      })
      .catch(function () {
        setBusy(ctrl.acceptBtn, false, "Save design to this item");
        showError(ctrl.resultError, "Network problem. Please try again.");
      });
  }

  // ---------------------------------------------------------------------------
  // Root setup: product block
  // ---------------------------------------------------------------------------

  function setupProductRoot(root, config) {
    var button = root.querySelector("[data-aic-open]");
    var labelEl = root.querySelector("[data-aic-label]");
    var captionEl = root.querySelector("[data-aic-caption-el]");
    var override = root.getAttribute("data-aic-label-override") || "";
    var label = override || config.buttonLabel || "Customize with AI";

    if (labelEl) labelEl.textContent = label;
    var caption = root.getAttribute("data-aic-caption") || "";
    if (captionEl && caption) {
      captionEl.textContent = caption;
      captionEl.removeAttribute("hidden");
    }
    if (!button) return;
    button.removeAttribute("hidden");
    button.addEventListener("click", function () {
      openModal(root, config, {
        surface: "product",
        productId: root.getAttribute("data-aic-product-id") || "",
        productTitle: root.getAttribute("data-aic-product-title") || "",
        variantId: root.getAttribute("data-aic-variant-id") || "",
      });
    });
  }

  // ---------------------------------------------------------------------------
  // Root setup: cart block
  // ---------------------------------------------------------------------------

  function cartRow(item, root, config) {
    var row = el("div", "aic-cart-row");

    var img = el("img", "aic-cart-row__img");
    img.alt = "";
    img.width = 56;
    img.height = 56;
    img.loading = "lazy";
    if (item.image) img.src = item.image;
    row.appendChild(img);

    var info = el("div", "aic-cart-row__info");
    info.appendChild(el("div", "aic-cart-row__title", item.product_title || item.title || "Item"));
    if (item.variant_title) {
      info.appendChild(el("div", "aic-cart-row__variant", item.variant_title));
    }
    var existing = item.properties && item.properties["AI Design"];
    if (existing) {
      info.appendChild(el("div", "aic-cart-row__existing", "AI design · " + existing));
    }
    row.appendChild(info);

    var override = root.getAttribute("data-aic-label-override") || "";
    var openLabel = override || config.buttonLabel || "Customize with AI";
    var btn = el("button", "aic-btn aic-btn--secondary aic-cart-open", existing ? "Edit AI design" : openLabel);
    btn.type = "button";
    btn.addEventListener("click", function (event) {
      event.preventDefault();
      var pid = String(item.product_id || "");
      getConfig(root, pid)
        .then(function (cfg) {
          if (!cfg || !cfg.enabled) return;
          openModal(root, cfg, {
            surface: "cart",
            productId: pid,
            productTitle: item.product_title || item.title || "",
            variantId: String(item.variant_id || ""),
            cartItem: item,
          });
        })
        .catch(function () {});
    });
    row.appendChild(btn);
    return row;
  }

  function setupCartRoot(root, config) {
    var list = root.querySelector("[data-aic-cart-list]");
    var headingEl = root.querySelector("[data-aic-cart-heading]");
    var noteEl = root.querySelector("[data-aic-cart-note]");
    if (!list) return;

    fetch("/cart.js", { headers: { Accept: "application/json" }, credentials: "same-origin" })
      .then(function (res) {
        if (!res.ok) throw new Error("cart " + res.status);
        return res.json();
      })
      .then(function (cart) {
        var items = (cart.items || []).filter(function (item) {
          return item && item.product_id && !item.gift_card && item.requires_shipping !== false;
        });
        if (!items.length) {
          root.setAttribute("hidden", "");
          return;
        }
        root.removeAttribute("hidden");
        if (headingEl) {
          headingEl.textContent = root.getAttribute("data-aic-heading") || "Customize your items with AI";
          headingEl.removeAttribute("hidden");
        }
        list.innerHTML = "";
        items.forEach(function (item) {
          list.appendChild(cartRow(item, root, config));
        });
        if (noteEl) {
          noteEl.textContent =
            "AI designs are saved on your cart items and shown to the store so they can prepare your order.";
          noteEl.removeAttribute("hidden");
        }
      })
      .catch(function () {
        root.setAttribute("hidden", "");
      });
  }

  // ---------------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------------

  function init() {
    var roots = document.querySelectorAll("[data-aic-root]:not([data-aic-ready])");
    if (!roots.length) return;
    for (var i = 0; i < roots.length; i++) {
      (function (root) {
        if (root.hasAttribute("data-aic-ready")) return;
        root.setAttribute("data-aic-ready", "1");
        if (root.getAttribute("data-aic-surface") === "cart") {
          getConfig(root, "")
            .then(function (cfg) {
              if (cfg && cfg.enabled) setupCartRoot(root, cfg);
            })
            .catch(function () {});
        } else {
          var pid = root.getAttribute("data-aic-product-id") || "";
          getConfig(root, pid)
            .then(function (cfg) {
              if (cfg && cfg.enabled) setupProductRoot(root, cfg);
            })
            .catch(function () {
              /* Leave blocks hidden when the app proxy is unavailable (e.g. app not installed). */
            });
        }
      })(roots[i]);
    }
  }

  // Wire modal-level buttons once DOM is ready.
  function wireModalButtons() {
    // The modal is lazily created, so attach delegated handlers on body instead.
    document.addEventListener("click", function (event) {
      var target = event.target;
      if (!target || !modal || modal.overlay.hasAttribute("hidden")) return;
      if (target.closest && target.closest(".aic-generate")) {
        generate();
      } else if (target.closest && target.closest(".aic-accept")) {
        acceptDesign();
      } else if (target.closest && target.closest(".aic-retry")) {
        resetToForm(modal);
        modal.textarea.focus();
      }
    });
    document.addEventListener("input", function (event) {
      if (modal && event.target === modal.textarea && state) updateCounter(modal);
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      wireModalButtons();
      init();
    });
  } else {
    wireModalButtons();
    init();
  }

  // Theme editor: re-init when a section is reloaded/added.
  document.addEventListener("shopify:section:load", init);

  // Expose a tiny debug/automation hook.
  window.__aiCustomizer = { init: init };
})();
