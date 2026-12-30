export function layout(title: string, body: string, extraHead = ""): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="checkoutpulse-fixture" content="1" />
  <title>${title} · Northline Goods</title>
  <link rel="stylesheet" href="/styles.css" />
  ${extraHead}
</head>
<body>
  <div class="wrap">
    <header class="top">
      <a class="brand" href="/">NORTHLINE GOODS</a>
      <nav class="nav">
        <a href="/products/aurora-mug">Shop</a>
        <a href="/cart" data-testid="cart-link">Cart</a>
      </nav>
    </header>
    ${body}
    <footer>Local fixture store for CheckoutPulse. Test payments only. No real orders.</footer>
  </div>
</body>
</html>`;
}

export function homePage(failQuery = ""): string {
  const preferPrice = /\bprefer_price\b/.test(failQuery);
  const catalogRank = /\bcatalog_rank\b/.test(failQuery);
  const catalogRetry = /\bcatalog_retry\b/.test(failQuery);
  const slowCatalog = /\bslow_catalog\b/.test(failQuery);
  const links = preferPrice
    ? `<p><a href="/products/care-sample">Care sample accessory $8.00</a></p>
        <p><a class="btn" href="/products/aurora-mug" data-testid="shop-product">Bestseller Aurora mug $28.00</a></p>`
    : catalogRank
      ? `<p><a href="/products/washable-rug">Washable Rug $561.75</a></p>
        <p><a class="btn" href="/products/bath-towel" data-testid="shop-product">Bath Towel $48.00</a></p>`
      : catalogRetry
        ? `<p><a href="/products/gone-polo">Discontinued Polo $36.00</a></p>
        <p><a class="btn" href="/products/aurora-mug" data-testid="shop-product">Aurora mug $28.00</a></p>`
        : slowCatalog
          ? `<p><a class="btn" href="/products/aurora-mug" data-testid="shop-product">View the Aurora mug</a></p>`
          : `<p><a class="btn" href="/products/aurora-mug" data-testid="shop-product">View the Aurora mug</a></p>`;
  return layout(
    "Home",
    `<section class="hero">
      <div class="gallery" aria-hidden="true"><div class="mug"></div></div>
      <div>
        <p class="muted">Small-batch ceramics</p>
        <h1>Everyday objects, made to last.</h1>
        <p class="lede">Northline Goods is a local fixture shop used to exercise CheckoutPulse. Nothing here charges a real card.</p>
        ${links}
      </div>
    </section>`,
  );
}

export function productPage(failQuery: string): string {
  const q = failQuery ? `?fail=${encodeURIComponent(failQuery)}` : "";
  const sizeRequired = /\bsize_required\b/.test(failQuery) || /\bbroken_size\b/.test(failQuery);
  const hiddenDuplicate = /\bhidden_add_duplicate\b/.test(failQuery);
  const consentOverlay = /\bconsent_overlay\b/.test(failQuery);
  const carouselAdd = /\bcarousel_add\b/.test(failQuery);
  const addStuck = /\badd_stuck\b/.test(failQuery);
  const gymsharkSizes = /\bgymshark_sizes\b/.test(failQuery);
  const consentLate = /\bconsent_late\b/.test(failQuery);
  const consentShadow = /\bconsent_shadow\b/.test(failQuery);
  const consentFrame = /\bconsent_frame\b/.test(failQuery);
  const consentLoop = /\bconsent_loop\b/.test(failQuery);
  const consentPreferReject = /\bconsent_prefer_reject\b/.test(failQuery);
  const consentEssential = /\bconsent_essential\b/.test(failQuery);
  const marketingDismiss = /\bmarketing_dismiss\b/.test(failQuery);
  const explorePopup = /\bexplore_popup\b/.test(failQuery);
  const bagDrawer = /\bbag_drawer\b/.test(failQuery);
  const ruggableDrawer = /\bruggable_drawer\b/.test(failQuery);
  const fakeCartMatch = /\bfake_cart_match\b/.test(failQuery);
  const quickViewAdd = /\bquick_view_add\b/.test(failQuery);
  const fakeShopify = /\bfake_shopify\b/.test(failQuery);
  const emailPopup = /\bemail_popup\b/.test(failQuery);
  const bundleOptions = /\bbundle_options\b/.test(failQuery);
  const consentManage = /\bconsent_manage\b/.test(failQuery);
  const storagePrefs = /\bstorage_prefs\b/.test(failQuery);
  const escapePopup = /\bescape_popup\b/.test(failQuery);
  const slowPdpLoad = /\bslow_pdp_load\b/.test(failQuery);
  const variantLate = /\bvariant_late\b/.test(failQuery);
  const genericClose = /\bgeneric_close\b/.test(failQuery);
  const slowStore = /\bslow_store\b/.test(failQuery);
  const sandboxFrame = /\bsandbox_frame\b/.test(failQuery) || slowStore;
  const variantFields = bundleOptions
    ? `<fieldset class="size-options" aria-label="Robe size">
            <legend>Robe size</legend>
            <label><input type="radio" name="robe-size" value="s" /> S</label>
            <label><input type="radio" name="robe-size" value="m" /> M</label>
          </fieldset>
          <fieldset class="size-options" aria-label="Slipper size">
            <legend>Slipper size</legend>
            <label><input type="radio" name="slipper-size" value="8" /> 8</label>
            <label><input type="radio" name="slipper-size" value="9" /> 9</label>
          </fieldset>
          <input type="hidden" id="variant" name="variant" value="" />`
    : gymsharkSizes
    ? `<fieldset class="size-options" aria-label="Size">
            <legend>Select a size</legend>
            <input type="radio" id="size-xs" class="sr-only" />
            <label for="size-xs" data-testid="pdp-size-xs-select" class="size out-of-stock">XS (2-4)</label>
            <input type="radio" id="size-s" class="sr-only" />
            <label for="size-s" data-testid="pdp-size-s-select" class="size">S (4-6)</label>
            <input type="radio" id="size-m" class="sr-only" />
            <label for="size-m" data-testid="pdp-size-m-select" class="size">M (6-8)</label>
          </fieldset>
          <input type="hidden" id="variant" name="variant" value="" />`
    : sizeRequired
    ? `<fieldset class="size-options" aria-label="Size">
            <legend>Size</legend>
            <button type="button" data-testid="size-s" data-size="s">S</button>
            <button type="button" data-testid="size-m" data-size="m">M</button>
            <button type="button" data-testid="size-l" data-size="l" disabled>L</button>
          </fieldset>
          <input type="hidden" id="variant" name="variant" value="" />`
    : `<div class="field">
            <label for="variant">Finish</label>
            <select id="variant" name="variant" data-testid="variant-select">
              <option value="">Select a finish</option>
              <option value="sand">Sand</option>
              <option value="ink">Ink</option>
            </select>
          </div>`;
  return layout(
    "Aurora Mug",
    `<section class="hero">
      <div class="gallery" aria-hidden="true"><div class="mug"></div></div>
      <div>
        <p class="muted">Drinkware</p>
        <h1>Aurora Ceramic Mug</h1>
        <p class="price" data-testid="product-price">$28.00</p>
        <p class="lede">A 12 oz stoneware mug with a satin glaze. Choose a finish, then add it to your cart.</p>
        <form id="product-form" data-testid="product-form">
          ${variantFields}
          <div class="field">
            <label for="qty">Quantity</label>
            <input id="qty" name="qty" type="number" min="1" value="1" />
          </div>
          ${hiddenDuplicate ? `<button type="submit" data-testid="add-to-cart" hidden style="display:none">Add to cart</button>` : ""}
          <button type="submit" data-testid="add-to-cart" id="add-to-cart"${sizeRequired || gymsharkSizes ? " disabled" : ""}>${/\bbroken_size\b/.test(failQuery) || gymsharkSizes ? "Select a size" : "Add to bag"}</button>
          <p id="product-status" class="muted" role="status"></p>
        </form>
        ${carouselAdd ? `<aside class="recommendations"><p>You may also like</p><button type="button" data-testid="add-to-cart">Add to bag</button></aside>` : ""}
        ${quickViewAdd ? `<aside class="recommendations" data-testid="recommendations"><p>You may also like</p><button type="button" id="quick-view-add">Add to cart</button></aside>` : ""}
      </div>
    </section>
    ${fakeCartMatch ? `<div class="cart-drawer" id="cart-drawer-shell" aria-label="cart" style="position:relative;padding:8px">Cart</div><div class="cart-item">Quantity</div>` : ""}
    ${ruggableDrawer ? `<aside id="ruggable-drawer" class="cart-panel" role="dialog" aria-label="Shopping cart" hidden style="position:fixed;right:0;top:0;width:320px;height:100%;background:#fff;z-index:70;padding:16px"><p>Aurora Ceramic Mug</p><p>Qty 1</p><p>$28.00</p><button type="button" id="ruggable-close" aria-label="Close cart">Close</button></aside><div id="ruggable-cover" hidden style="position:fixed;inset:0;z-index:65;background:rgba(0,0,0,.2)"></div>` : ""}
    ${quickViewAdd ? `<div id="quick-view" role="dialog" aria-label="Quick view size selector" hidden style="position:fixed;inset:20%;background:#fff;z-index:55;padding:16px"><p>Choose a size</p><button type="button" id="quick-view-close" aria-label="Close">Close</button></div>` : ""}
    ${consentOverlay ? `<div data-testid="consent-banner" role="dialog" aria-label="Cookie consent" style="position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:50;display:flex;align-items:flex-end;justify-content:center;padding:24px"><div style="background:#fff;padding:16px;max-width:420px"><p>We use cookies.</p><button type="button" id="consent-reject">Reject all</button> <button type="button" id="consent-accept">Accept all</button></div></div>` : ""}
    ${consentPreferReject ? `<div id="onetrust-banner-sdk" class="cookie-banner" data-testid="consent-banner" role="dialog" aria-label="Cookie consent" style="position:fixed;inset:auto 0 0 0;background:#fff;z-index:50;padding:16px"><p>We use cookies.</p><button type="button" id="onetrust-accept-btn-handler">Accept All Cookies</button> <button type="button" id="onetrust-reject-all-handler">Reject All</button> <button type="button" id="onetrust-pc-btn-handler">Cookies Settings</button></div>` : ""}
    ${consentEssential ? `<div id="cookie-banner" class="cookie-banner" data-testid="consent-banner" role="dialog" aria-label="Cookie consent" style="position:fixed;inset:auto 0 0 0;background:#fff;z-index:50;padding:16px"><p>We use cookies.</p><button type="button" id="consent-accept-all">Accept All Cookies</button> <button type="button" id="consent-essential">Accept only essential cookies</button></div>` : ""}
    ${marketingDismiss ? `<div id="newsletter-popup" class="marketing-popup" role="dialog" aria-label="Newsletter" style="position:fixed;inset:20% 20%;background:#fff;z-index:45;padding:16px"><p>Join the list</p><button type="button" id="newsletter-dismiss">Dismiss</button></div>` : ""}
    ${explorePopup ? `<div id="explore-popup" class="product-overlay" role="dialog" aria-label="Explore this product" style="position:fixed;inset:10%;background:#fff;z-index:46;padding:16px"><p>Explore this product</p><button type="button" id="explore-dismiss">Dismiss</button></div>` : ""}
    ${bagDrawer ? `<div id="bag-drawer" class="bag-drawer" data-testid="bag-drawer" hidden style="position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:70"><div style="position:absolute;right:0;top:0;width:320px;height:100%;background:#fff;padding:16px"><p>Your bag</p><p>Aurora Ceramic Mug</p><p>Qty: 1</p><button type="button">Remove</button><button type="button" id="bag-close" aria-label="Close bag">Close</button><a href="/checkout${q}" data-testid="checkout-button">Checkout</a></div></div>` : ""}
    ${consentLoop ? `<div id="cookie-banner" class="cookie-banner" data-testid="consent-banner" role="dialog" aria-label="Cookie consent" style="position:fixed;inset:auto 0 0 0;background:#fff;z-index:50;padding:16px"><p>We use cookies.</p><button type="button" id="consent-accept-loop">Accept All Cookies</button></div>` : ""}
    ${genericClose ? `<button type="button" id="newsletter-close" style="position:fixed;top:8px;right:8px;z-index:40">Close</button>` : ""}
    ${consentFrame ? `<iframe data-testid="consent-frame" title="Cookie consent" srcdoc="<button type='button' id='frame-reject' onclick='parent.document.querySelector(&quot;[data-testid=consent-frame]&quot;).remove()'>Reject Optional</button>" style="position:fixed;inset:0;width:100%;height:100%;border:0;z-index:60;background:rgba(0,0,0,.45)"></iframe>` : ""}
    ${consentShadow ? `<div id="consent-shadow-host" data-testid="consent-shadow"></div>` : ""}
    ${sandboxFrame ? `<iframe sandbox src="about:blank" title="pixel sandbox" style="width:1px;height:1px;border:0"></iframe>` : ""}
    ${fakeShopify ? `<link rel="stylesheet" href="https://cdn.shopify.com/s/files/1/0000/0000/t/1/assets/theme.css" />` : ""}
    ${emailPopup ? `<div id="klaviyo-popup" class="klaviyo-form" role="dialog" aria-label="20% off" style="position:fixed;inset:18%;background:#fff;z-index:48;padding:16px"><p>Get 20% off</p><input type="email" placeholder="Email" /><button type="button" id="email-close" aria-label="Close">×</button><a href="#" id="email-nothanks">No thanks</a></div>` : ""}
    ${consentManage ? `<div id="cookie-banner" class="cookie-banner" data-testid="consent-banner" role="dialog" aria-label="Cookie consent" style="position:fixed;inset:auto 0 0 0;background:#fff;z-index:50;padding:16px"><p>We use cookies.</p><button type="button" id="consent-accept-manage">Accept All Cookies</button><button type="button" id="consent-manage">Manage</button><button type="button" id="consent-reject-manage" hidden>Reject all</button></div>` : ""}
    ${storagePrefs ? `<div id="storage-prefs" class="cookie-preferences" data-testid="consent-banner" role="dialog" aria-label="Storage Preferences" style="position:fixed;inset:20%;background:#fff;z-index:55;padding:16px"><p>Storage Preferences</p><label><input type="checkbox" id="pref-analytics" checked /> Analytics</label><button type="button" id="save-prefs">Save preferences</button></div>` : ""}
    ${escapePopup ? `<div id="escape-overlay" class="popup-overlay" style="position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:47"><div id="escape-popup" class="marketing-popup" role="dialog" aria-label="20% off" style="position:fixed;inset:22%;background:#fff;padding:16px"><p>Get 20% off</p><button type="button" id="escape-nothanks">No thanks</button></div></div>` : ""}
    ${slowPdpLoad ? `<script src="/slow-load.js"></script>` : ""}
    <script>
      const fail = ${JSON.stringify(failQuery)};
      const form = document.getElementById('product-form');
      document.querySelectorAll('[data-testid^="pdp-size-"]').forEach((label) => {
        label.addEventListener('click', () => {
          if (label.classList.contains('out-of-stock')) return;
          document.getElementById('variant').value = (label.textContent || 's').trim();
          const input = document.getElementById(label.getAttribute('for') || '');
          if (input) input.checked = true;
          const add = document.getElementById('add-to-cart');
          add.disabled = false;
          add.textContent = 'Add to bag';
        });
      });
      if (/\\bconsent_frame\\b/.test(fail)) {
        window.addEventListener('message', (event) => {
          if (event.data === 'dismiss-consent') document.querySelector('[data-testid="consent-frame"]')?.remove();
        });
        const frame = document.querySelector('[data-testid="consent-frame"]');
        frame?.addEventListener('load', () => {
          const button = frame.contentDocument?.getElementById('frame-reject');
          button?.addEventListener('click', () => frame.remove());
        });
      }
      if (/\\bconsent_shadow\\b/.test(fail)) {
        const host = document.getElementById('consent-shadow-host');
        const root = host.attachShadow({ mode: 'open' });
        root.innerHTML = '<div style="position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:60;display:flex;align-items:flex-end;justify-content:center;padding:24px"><button type="button" id="shadow-reject">Reject Optional</button></div>';
        root.getElementById('shadow-reject').addEventListener('click', () => host.remove());
      }
      if (/\\bconsent_prefer_reject\\b/.test(fail)) {
        const banner = document.querySelector('[data-testid="consent-banner"]');
        const dismiss = () => banner && banner.remove();
        document.getElementById('onetrust-accept-btn-handler')?.addEventListener('click', () => {
          fetch('/api/consent-click', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label: 'Accept All Cookies' }) });
          dismiss();
        });
        document.getElementById('onetrust-reject-all-handler')?.addEventListener('click', () => {
          fetch('/api/consent-click', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label: 'Reject All' }) });
          dismiss();
        });
      }
      if (/\\bconsent_loop\\b/.test(fail)) {
        const banner = document.querySelector('[data-testid="consent-banner"]');
        document.getElementById('consent-accept-loop')?.addEventListener('click', () => {
          fetch('/api/consent-click', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label: 'Accept All Cookies' }) });
          if (banner) banner.style.pointerEvents = 'none';
        });
      }
      if (/\\bconsent_essential\\b/.test(fail)) {
        const banner = document.querySelector('[data-testid="consent-banner"]');
        const dismiss = () => banner && banner.remove();
        document.getElementById('consent-accept-all')?.addEventListener('click', () => {
          fetch('/api/consent-click', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label: 'Accept All Cookies' }) });
          dismiss();
        });
        document.getElementById('consent-essential')?.addEventListener('click', () => {
          fetch('/api/consent-click', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label: 'Accept only essential cookies' }) });
          dismiss();
        });
      }
      if (/\\bexplore_popup\\b/.test(fail)) {
        document.getElementById('explore-dismiss')?.addEventListener('click', () => {
          fetch('/api/consent-click', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label: 'Dismiss' }) });
          document.getElementById('explore-popup')?.remove();
        });
      }
      if (/\\bbundle_options\\b/.test(fail)) {
        const syncBundle = () => {
          const robe = document.querySelector('input[name="robe-size"]:checked');
          const slipper = document.querySelector('input[name="slipper-size"]:checked');
          const variant = document.getElementById('variant');
          if (variant) variant.value = robe && slipper ? (robe.value + '-' + slipper.value) : '';
        };
        document.querySelectorAll('input[name="robe-size"], input[name="slipper-size"]').forEach((input) => input.addEventListener('change', syncBundle));
      }
      if (/\\bemail_popup\\b/.test(fail)) {
        const closeEmail = (label) => {
          fetch('/api/consent-click', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label }) });
          document.getElementById('klaviyo-popup')?.remove();
        };
        document.getElementById('email-close')?.addEventListener('click', () => closeEmail('Close'));
        document.getElementById('email-nothanks')?.addEventListener('click', (event) => { event.preventDefault(); closeEmail('No thanks'); });
      }
      if (/\\bvariant_late\\b/.test(fail)) {
        const select = document.getElementById('variant');
        if (select) select.value = '';
        setTimeout(() => {
          if (select) {
            select.value = 'sand';
            select.dispatchEvent(new Event('change', { bubbles: true }));
          }
        }, 1600);
      }
      if (/\\bstorage_prefs\\b/.test(fail)) {
        document.getElementById('save-prefs')?.addEventListener('click', () => {
          const analytics = document.getElementById('pref-analytics');
          fetch('/api/consent-click', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label: 'Save preferences' }) });
          if (analytics && !analytics.checked) document.getElementById('storage-prefs')?.remove();
        });
      }
      if (/\\bescape_popup\\b/.test(fail)) {
        const closeEscape = (label) => {
          fetch('/api/consent-click', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label }) });
          document.getElementById('escape-overlay')?.remove();
        };
        document.getElementById('escape-nothanks')?.addEventListener('click', () => closeEscape('No thanks'));
        document.getElementById('escape-overlay')?.addEventListener('click', (event) => {
          if (event.target && event.target.id === 'escape-overlay') closeEscape('backdrop');
        });
        document.addEventListener('keydown', (event) => {
          if (event.key === 'Escape') fetch('/api/consent-click', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label: 'Escape ignored' }) });
        });
      }
      if (/\\bconsent_manage\\b/.test(fail)) {
        document.getElementById('consent-manage')?.addEventListener('click', () => {
          const reject = document.getElementById('consent-reject-manage');
          if (reject) reject.hidden = false;
        });
        document.getElementById('consent-reject-manage')?.addEventListener('click', () => {
          fetch('/api/consent-click', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label: 'Reject all' }) });
          document.querySelector('[data-testid="consent-banner"]')?.remove();
        });
        document.getElementById('consent-accept-manage')?.addEventListener('click', () => {
          fetch('/api/consent-click', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label: 'Accept All Cookies' }) });
          document.querySelector('[data-testid="consent-banner"]')?.remove();
        });
      }
      if (/\\bquick_view_add\\b/.test(fail)) {
        document.getElementById('quick-view-add')?.addEventListener('click', () => {
          const panel = document.getElementById('quick-view');
          if (panel) panel.hidden = false;
        });
        document.getElementById('quick-view-close')?.addEventListener('click', () => {
          fetch('/api/consent-click', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label: 'Close' }) });
          const panel = document.getElementById('quick-view');
          if (panel) panel.hidden = true;
        });
      }
      if (/\\bruggable_drawer\\b/.test(fail)) {
        document.getElementById('ruggable-close')?.addEventListener('click', () => {
          const drawer = document.getElementById('ruggable-drawer');
          const cover = document.getElementById('ruggable-cover');
          if (drawer) drawer.hidden = true;
          if (cover) cover.hidden = true;
        });
      }
      if (/\\bmarketing_dismiss\\b/.test(fail)) {
        document.getElementById('newsletter-dismiss')?.addEventListener('click', () => {
          fetch('/api/consent-click', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label: 'Dismiss' }) });
          document.getElementById('newsletter-popup')?.remove();
        });
      }
      if (/\\bgeneric_close\\b/.test(fail)) {
        document.getElementById('newsletter-close')?.addEventListener('click', () => {
          fetch('/api/consent-click', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ label: 'Close' }) });
        });
      }
      if (/\\bslow_store\\b/.test(fail)) {
        const showLateBanner = () => {
          if (document.querySelector('[data-testid="consent-banner"]') || document.body.dataset.consentDismissed === '1') return;
          const banner = document.createElement('div');
          banner.dataset.testid = 'consent-banner';
          banner.id = 'cookie-banner';
          banner.className = 'cookie-banner';
          banner.setAttribute('role', 'dialog');
          banner.setAttribute('aria-label', 'Cookie consent');
          banner.style.cssText = 'position:fixed;inset:auto 0 0 0;background:#fff;z-index:50;padding:16px';
          banner.innerHTML = '<p>Optional cookies</p><button type="button" id="consent-reject-optional">Reject Optional</button> <button type="button" id="consent-accept-late">Accept All Cookies</button>';
          document.body.appendChild(banner);
          document.getElementById('consent-reject-optional').addEventListener('click', () => {
            document.body.dataset.consentDismissed = '1';
            banner.remove();
          });
          document.getElementById('consent-accept-late').addEventListener('click', () => {
            document.body.dataset.consentDismissed = '1';
            banner.remove();
          });
        };
        setTimeout(showLateBanner, 900);
        setInterval(() => {
          const noise = document.createElement('div');
          noise.className = 'mutation-noise';
          noise.textContent = String(Date.now());
          document.body.appendChild(noise);
          if (document.querySelectorAll('.mutation-noise').length > 30) document.querySelector('.mutation-noise')?.remove();
        }, 40);
      }
      if (/\\bconsent_late\\b/.test(fail)) {
        const showLateBanner = () => {
          if (document.querySelector('[data-testid="consent-banner"]') || document.body.dataset.consentDismissed === '1') return;
          const banner = document.createElement('div');
          banner.dataset.testid = 'consent-banner';
          banner.setAttribute('role', 'dialog');
          banner.setAttribute('aria-label', 'Cookie consent');
          banner.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:50;display:flex;align-items:flex-end;justify-content:center;padding:24px';
          banner.innerHTML = '<div style="background:#fff;padding:16px"><p>Optional cookies</p><button type="button" id="consent-reject-optional">Reject Optional</button></div>';
          document.body.appendChild(banner);
          document.body.dataset.consentShown = '1';
          document.getElementById('consent-reject-optional').addEventListener('click', () => {
            document.body.dataset.consentDismissed = '1';
            banner.remove();
          });
        };
        document.addEventListener('pointerdown', showLateBanner, true);
        setTimeout(showLateBanner, 700);
      }
      document.querySelectorAll('[data-size]').forEach((button) => {
        button.addEventListener('click', () => {
          if (button.disabled || /\\bbroken_size\\b/.test(fail)) return;
          document.getElementById('variant').value = button.getAttribute('data-size') || 's';
          document.getElementById('add-to-cart').disabled = false;
          document.getElementById('add-to-cart').textContent = 'Add to bag';
        });
      });
      const reject = document.getElementById('consent-reject');
      const accept = document.getElementById('consent-accept');
      const banner = document.querySelector('[data-testid="consent-banner"]');
      const dismissBanner = () => banner && banner.remove();
      if (reject) reject.addEventListener('click', dismissBanner);
      if (accept) accept.addEventListener('click', dismissBanner);
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const status = document.getElementById('product-status');
        const variant = document.getElementById('variant').value;
        const qty = Number(document.getElementById('qty').value || '1');
        if (!variant) { status.textContent = 'Choose a finish first.'; return; }
        status.textContent = 'Adding…';
        document.getElementById('add-to-cart').textContent = 'Adding…';
        if (/\\badd_stuck\\b/.test(fail)) return;
        const res = await fetch('/api/cart' + (fail ? '?fail=' + encodeURIComponent(fail) : ''), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sku: 'aurora-mug', variant, qty })
        });
        if (!res.ok) {
          status.textContent = 'Could not add to cart.';
          return;
        }
        const data = await res.json();
        if (!data.ok) {
          status.textContent = data.error || 'Could not add to cart.';
          return;
        }
        status.textContent = 'Added to cart.';
        if (/\\bbag_drawer\\b/.test(fail)) {
          const drawer = document.getElementById('bag-drawer');
          if (drawer) drawer.hidden = false;
          document.getElementById('add-to-cart').textContent = 'Add to bag';
          document.getElementById('bag-close')?.addEventListener('click', () => { if (drawer) drawer.hidden = true; });
          return;
        }
        if (/\\bruggable_drawer\\b/.test(fail)) {
          const drawer = document.getElementById('ruggable-drawer');
          const cover = document.getElementById('ruggable-cover');
          if (drawer) drawer.hidden = false;
          if (cover) cover.hidden = false;
          document.getElementById('add-to-cart').textContent = 'Add to bag';
          return;
        }
        window.location.href = '/cart' + (fail ? '?fail=' + encodeURIComponent(fail) : '');
      });
    </script>`,
  );
}

export function cartPage(failQuery: string): string {
  const holdLoad = /\bcart_hold_load\b/.test(failQuery);
  const dawnCart = /\bcart_dawn\b/.test(failQuery);
  const customCart = /\bcart_custom\b/.test(failQuery);
  const cartJsOnly = /\bcart_js_only\b/.test(failQuery);
  const cartQtyLate = /\bcart_qty_late\b/.test(failQuery);
  const emptyCartBadge = /\bempty_cart_badge\b/.test(failQuery);
  const q = failQuery ? `?fail=${encodeURIComponent(failQuery)}` : "";
  if (dawnCart) {
    return layout(
      "Cart",
      `<section style="padding: 28px 0 48px">
        <h1>Your cart</h1>
        <form action="/cart" id="cart">
          <cart-items>
            <div class="cart-item" id="CartItem-1" data-cart-item>
              <a href="/products/aurora-mug">Aurora Ceramic Mug</a>
              <label>Quantity <input name="updates[]" value="1" /></label>
              <button type="button">Remove</button>
            </div>
          </cart-items>
          <p><a class="btn" href="/checkout${q}" data-testid="checkout-button">Checkout</a></p>
        </form>
      </section>`,
    );
  }
  if (customCart) {
    return layout(
      "Cart",
      `<section style="padding: 28px 0 48px">
        <h1>Your cart</h1>
        <div class="cart__items">
          <div class="line-item" data-cart-item>
            <strong>Aurora Ceramic Mug</strong> · qty 1
            <button type="button">Remove</button>
          </div>
        </div>
        <p><a class="btn" href="/checkout${q}" data-testid="checkout-button">Checkout</a></p>
      </section>`,
    );
  }
  if (cartQtyLate) {
    return layout(
      "Cart",
      `<section style="padding: 28px 0 48px">
        <h1>Your Shopping Cart</h1>
        <div id="late-cart"><p>Loading cart…</p></div>
        <p><a class="btn" href="/checkout${q}" data-testid="checkout-button">Checkout</a></p>
      </section>
      <script>
        setTimeout(() => {
          const root = document.getElementById('late-cart');
          if (root) root.innerHTML = '<p>Aurora Ceramic Mug</p><p>Qty: 1</p><button type="button">Remove</button>';
        }, 1200);
      </script>`,
    );
  }
  if (emptyCartBadge) {
    return layout(
      "Cart",
      `<section style="padding: 28px 0 48px">
        <h1>Your cart</h1>
        <p>There are currently no items in the cart.</p>
        <p><a href="/products/aurora-mug">Continue shopping</a></p>
      </section>
      <script>
        const link = document.querySelector('[data-testid="cart-link"]');
        if (link) link.textContent = 'Cart 1';
      </script>`,
    );
  }
  if (cartJsOnly) {
    return layout(
      "Cart",
      `<section style="padding: 28px 0 48px">
        <h1>Your cart</h1>
        <p>Review your bag before checkout.</p>
        <p><a class="btn" href="/checkout${q}" data-testid="checkout-button">Checkout</a></p>
      </section>`,
    );
  }
  return layout(
    "Cart",
    `<section style="padding: 28px 0 48px">
      <h1>Your cart</h1>
      <div id="cart-root" class="card" data-testid="cart-root">${holdLoad ? '<p data-testid="cart-line"><strong>Aurora Ceramic Mug</strong> · sand · qty 1</p>' : "Loading cart…"}</div>
      <p id="coupon-status" class="muted" role="status" data-testid="coupon-status"></p>
    </section>
    ${holdLoad ? `<script src="/cart-hold.js${q}"></script>` : ""}
    <script>
      const fail = ${JSON.stringify(failQuery)};
      const suffix = fail ? '?fail=' + encodeURIComponent(fail) : '';
      async function load() {
        if (/\\bcart_hold_load\\b/.test(fail)) return;
        const res = await fetch('/api/cart' + suffix);
        const cart = await res.json();
        const root = document.getElementById('cart-root');
        if (!cart.items.length) {
          root.innerHTML = '<p>Your cart is empty.</p><p><a href="/products/aurora-mug">Continue shopping</a></p>';
          return;
        }
        const item = cart.items[0];
        root.innerHTML = \`
          <p data-testid="cart-line"><strong>\${item.title}</strong> · \${item.variant} · qty \${item.qty}</p>
          <form id="coupon-form" class="row" data-testid="coupon-form">
            <input id="coupon" name="coupon" data-testid="coupon-input" placeholder="Coupon code" />
            <button type="submit" class="secondary" data-testid="apply-coupon">Apply coupon</button>
          </form>
          <div class="totals">
            <div><span>Subtotal</span><span data-testid="cart-subtotal">\${cart.subtotalLabel}</span></div>
            <div><span>Discount</span><span data-testid="cart-discount">\${cart.discountLabel}</span></div>
            <div class="grand"><span>Estimated total</span><span data-testid="cart-total">\${cart.totalLabel}</span></div>
          </div>
          <p style="margin-top:18px"><a class="btn" href="/checkout\${suffix}" data-testid="checkout-button">Checkout</a></p>
        \`;
        document.getElementById('coupon-form').addEventListener('submit', async (event) => {
          event.preventDefault();
          const code = document.getElementById('coupon').value;
          const apply = await fetch('/api/coupon' + suffix, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ code })
          });
          const result = await apply.json();
          await load();
          document.getElementById('coupon-status').textContent = result.message || '';
        });
      }
      load();
    </script>`,
  );
}

export function checkoutPage(failQuery: string, jsError: boolean, mobileOverlay: boolean): string {
  const extra = jsError
    ? `<script>window.addEventListener('DOMContentLoaded', () => { throw new Error('Fixture checkout crashed while rendering payment form'); });</script>`
    : "";
  const overlay = mobileOverlay
    ? `<div class="overlay mobile-block" data-testid="mobile-overlay" role="dialog" aria-label="Newsletter">
        <div class="sheet">
          <h2>Join the list</h2>
          <p>This overlay is a fixture failure mode. It covers the pay button on small screens.</p>
        </div>
      </div>`
    : "";
  return layout(
    "Checkout",
    `<section style="padding: 28px 0 48px">
      <h1>Checkout</h1>
      <div class="grid-2">
        <form id="checkout-form" class="card" data-testid="checkout-form">
          <h2>Contact</h2>
          <div class="field"><label for="email">Email</label><input id="email" name="email" type="email" autocomplete="email" required /></div>
          <h2>Shipping</h2>
          <div class="field"><label for="name">Full name</label><input id="name" name="name" autocomplete="name" required /></div>
          <div class="field"><label for="address">Address</label><input id="address" name="address" autocomplete="street-address" required /></div>
          <div class="grid-2">
            <div class="field"><label for="city">City</label><input id="city" name="city" required /></div>
            <div class="field"><label for="zip">ZIP</label><input id="zip" name="zip" required /></div>
          </div>
          <button type="button" class="secondary" id="calc-shipping" data-testid="calc-shipping">Calculate shipping</button>
          <p id="shipping-status" class="muted" role="status"></p>
          <div class="field">
            <label for="ship-method">Shipping method</label>
            <select id="ship-method" name="shipMethod" data-testid="ship-method"></select>
          </div>
          <h2>Payment</h2>
          <p class="muted">Use the test card 4242 4242 4242 4242. Real cards are rejected.</p>
          <div class="field"><label for="card">Card number</label><input id="card" name="card" inputmode="numeric" autocomplete="cc-number" required /></div>
          <div class="grid-2">
            <div class="field"><label for="exp">Expiry</label><input id="exp" name="exp" placeholder="MM/YY" required /></div>
            <div class="field"><label for="cvc">CVC</label><input id="cvc" name="cvc" required /></div>
          </div>
          <button type="submit" data-testid="pay-button" id="pay-button">Pay now</button>
          <p id="pay-status" class="muted" role="status"></p>
        </form>
        <aside class="card">
          <h2>Order summary</h2>
          <div id="summary" data-testid="checkout-summary">Loading…</div>
        </aside>
      </div>
    </section>
    ${overlay}
    <script>
      const fail = ${JSON.stringify(failQuery)};
      const suffix = fail ? '?fail=' + encodeURIComponent(fail) : '';
      async function refreshSummary() {
        const res = await fetch('/api/checkout' + suffix);
        const data = await res.json();
        document.getElementById('summary').innerHTML = \`
          <div class="totals">
            <div><span>Subtotal</span><span>\${data.subtotalLabel}</span></div>
            <div><span>Discount</span><span data-testid="checkout-discount">\${data.discountLabel}</span></div>
            <div><span>Shipping</span><span data-testid="checkout-shipping">\${data.shippingLabel}</span></div>
            <div><span>Tax</span><span data-testid="checkout-tax">\${data.taxLabel}</span></div>
            <div class="grand"><span>Total</span><span data-testid="checkout-total">\${data.totalLabel}</span></div>
          </div>\`;
        return data;
      }
      document.getElementById('calc-shipping').addEventListener('click', async () => {
        const status = document.getElementById('shipping-status');
        status.textContent = 'Calculating shipping…';
        const res = await fetch('/api/shipping' + suffix);
        if (!res.ok) {
          status.textContent = 'Shipping calculation failed.';
          return;
        }
        const data = await res.json();
        const select = document.getElementById('ship-method');
        select.innerHTML = data.rates.map(r => '<option value="' + r.id + '">' + r.label + '</option>').join('');
        await fetch('/api/shipping/select' + suffix, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: data.rates[0].id })
        });
        await refreshSummary();
        status.textContent = 'Shipping updated.';
      });
      document.getElementById('checkout-form').addEventListener('submit', async (event) => {
        event.preventDefault();
        const status = document.getElementById('pay-status');
        status.textContent = 'Processing payment…';
        const payload = {
          email: document.getElementById('email').value,
          name: document.getElementById('name').value,
          address: document.getElementById('address').value,
          city: document.getElementById('city').value,
          zip: document.getElementById('zip').value,
          card: document.getElementById('card').value,
          exp: document.getElementById('exp').value,
          cvc: document.getElementById('cvc').value
        };
        const res = await fetch('/api/pay' + suffix, {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          status.textContent = data.error || 'Payment failed.';
          return;
        }
        window.location.href = '/confirmation?order=' + encodeURIComponent(data.orderId) + (fail ? '&fail=' + encodeURIComponent(fail) : '');
      });
      refreshSummary();
    </script>`,
    extra,
  );
}

export function confirmationPage(orderId: string): string {
  return layout(
    "Order confirmed",
    `<section class="card" style="margin: 36px 0" data-testid="confirmation">
      <p class="banner ok">Thank you. Your test order is confirmed.</p>
      <h1>Order ${orderId}</h1>
      <p>This confirmation is generated by the local fixture store. No payment was captured.</p>
      <p><a href="/products/aurora-mug">Back to the shop</a></p>
    </section>`,
  );
}

export function botVerificationPage(): string {
  return layout(
    "Verifying your connection",
    `<section class="card" style="margin:36px 0">
      <h1>Verifying your connection...</h1>
      <p>Your connection needs to be verified before you can proceed.</p>
    </section>`,
  );
}

export function securityCheckpointPage(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>We're verifying your browser</title>
</head>
<body>
  <h1>We're verifying your browser</h1>
  <p>Vercel Security Checkpoint</p>
  <p>This Security Checkpoint page is checking the browser before the store loads.</p>
  <div id="challenge-platform" class="cf-turnstile"></div>
</body>
</html>`;
}

export function captchaPage(): string {
  return layout(
    "Challenge",
    `<section class="card" style="margin:36px 0">
      <h1>Verify you are human</h1>
      <div class="g-recaptcha" data-sitekey="fixture-site-key"></div>
      <iframe title="recaptcha" src="https://www.google.com/recaptcha/api2/anchor" width="300" height="80"></iframe>
    </section>`,
  );
}
