/* AdsOS 4.0 Shopify Theme App Extension & Storefront Embed Script — MIT License
 * Canonical source served at /sdk/adsos4-embed.js and bundled inside plugins/shopify (zero drift).
 */
(function (root) {
  'use strict';

  var ALLOWED_PROXY_PATHS = [
    '/v1/ad/request', '/v1/ad/url', '/v1/bid', '/v1/events', '/v1/events/batch',
    '/v1/imp', '/v1/view', '/v1/click', '/v1/track/click', '/v1/sdk/config',
    '/sdk/adsos.js', '/sdk/adsos-vast.js', '/sdk/adsos4-universal.js', '/sdk/adsos4-embed.js',
    '/sdk/adsos-rt.js', '/sdk/adsos-cmp.js', '/sdk/adsos-verify-wrapper.js',
    '/v1/vast', '/v1/ad/vast', '/v1/reservations/release', '/v1/verification/events',
    '/v1/spc', '/v1/why-this-ad', '/v1/public/ad-feedback', '/v1/public/cmp/receipt',
    '/v1/public/privacy/visitor-dsar', '/v1/retargeting/event'
  ];

  var ALLOWED_PROXY_PATH_PATTERNS = [
    /^\/sdk\/v[0-9A-Za-z._-]{1,32}\/[A-Za-z0-9._-]+\.(?:js|mjs|json|css|map)$/,
    /^\/sdk\/custom\/[0-9a-f]{64}\/[A-Za-z0-9._/-]+\.(?:js|mjs|json|css|map)$/
  ];

  var SHOPIFY_WEBHOOK_PATH = '/v1/public/integrations/shopify/orders-webhook';
  var DEFAULT_COMMISSION_BASIS = 'net_merchandise_ex_tax_shipping';

  function isAllowedProxyPath(pathStr) {
    var p = String(pathStr || '').split('?')[0];
    if (ALLOWED_PROXY_PATHS.indexOf(p) !== -1) return true;
    if (p.indexOf('..') !== -1 || p.indexOf('//') !== -1) return false;
    for (var i = 0; i < ALLOWED_PROXY_PATH_PATTERNS.length; i++) {
      if (ALLOWED_PROXY_PATH_PATTERNS[i].test(p)) return true;
    }
    return false;
  }

  function isLoopbackHost(host) {
    var h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
    return h === 'localhost' || h === '127.0.0.1' || h === '::1';
  }

  function isSecureOrigin(raw) {
    var s = String(raw || '').trim();
    if (!s) return false;
    try {
      var u = new URL(s);
      if (u.protocol === 'https:') return Boolean(u.host);
      if (u.protocol === 'http:') return Boolean(u.host) && isLoopbackHost(u.hostname);
      return false;
    } catch (_) {
      return /^https:\/\/[^/\s]+/i.test(s);
    }
  }

  function sanitizeOrigin(raw) {
    var s = String(raw || '').trim().replace(/\/+$/, '');
    if (!s) return '';
    return isSecureOrigin(s) ? s : '';
  }

  function sanitizeProxyBase(raw) {
    var s = String(raw || '').trim().replace(/\/+$/, '');
    if (!s) return '';
    if (s.charAt(0) === '/' && s.charAt(1) !== '/' && s.indexOf('..') === -1) return s;
    return isSecureOrigin(s) ? s : '';
  }

  var bootScriptEl = (typeof document !== 'undefined' && document.currentScript) ? document.currentScript : null;

  function loadBundledConfig() {
    if (root && root.__ADSOS4_BUNDLED_CONFIG__ && typeof root.__ADSOS4_BUNDLED_CONFIG__ === 'object') {
      return root.__ADSOS4_BUNDLED_CONFIG__;
    }
    try {
      if (typeof require === 'function' && typeof __dirname === 'string') {
        var fs = require('fs');
        var path = require('path');
        var candidates = [
          path.join(__dirname, '..', 'adsos4-config.json'),
          path.join(__dirname, 'adsos4-config.json')
        ];
        for (var i = 0; i < candidates.length; i++) {
          if (fs.existsSync(candidates[i])) {
            var parsed = JSON.parse(fs.readFileSync(candidates[i], 'utf8'));
            if (parsed && typeof parsed === 'object') return parsed;
          }
        }
      }
    } catch (_) {}
    return {};
  }

  function normalizeCommissionBasis(val) {
    return String(val || '').trim().toLowerCase() === 'order_total_gross'
      ? 'order_total_gross'
      : DEFAULT_COMMISSION_BASIS;
  }

  function readCookie(name) {
    try {
      if (typeof document === 'undefined' || typeof document.cookie !== 'string') return '';
      var prefix = String(name) + '=';
      var parts = document.cookie.split(';');
      for (var i = 0; i < parts.length; i++) {
        var p = parts[i].trim();
        if (p.indexOf(prefix) === 0) return decodeURIComponent(p.slice(prefix.length));
      }
    } catch (_) {}
    return '';
  }

  function writeCookie(name, value, days) {
    try {
      if (typeof document === 'undefined' || !value) return;
      var maxAge = Math.max(60, Math.floor((days || 30) * 86400));
      var secure = typeof location !== 'undefined' && location.protocol === 'https:' ? '; Secure' : '';
      document.cookie = String(name) + '=' + encodeURIComponent(String(value)) + '; path=/; max-age=' + maxAge + '; SameSite=Lax' + secure;
    } catch (_) {}
  }

  function isConsentGrantedForTracking(raw) {
    if (!raw || typeof raw !== 'object') return false;
    var c = (raw.consent && typeof raw.consent === 'object') ? raw.consent : raw;
    if (!c || typeof c !== 'object') return false;
    if (c.denied === true || c.withdrawn === true || c.doNotSell === true || c.do_not_sell === true) return false;
    var v2 = c.consentModeV2 || c.consent_mode_v2;
    if (v2 && typeof v2 === 'object') {
      if (v2.ad_storage === 'denied' || v2.ad_personalization === 'denied') return false;
      if (v2.ad_storage === 'granted' && c.personalized !== false) return true;
    }
    if (c.decided === true && c.personalized === true) return true;
    if (c.gdprConsent === true && c.personalized !== false) return true;
    if (c.piplConsent === true && c.personalized !== false) return true;
    if (c.granted === true && c.personalized !== false) return true;
    return false;
  }

  function hasDecidedCmpConsent(raw) {
    if (!raw || typeof raw !== 'object') return false;
    var c = (raw.consent && typeof raw.consent === 'object') ? raw.consent : raw;
    if (!c || typeof c !== 'object') return false;
    return c.decided === true || c.denied === true || c.withdrawn === true || Boolean(c.consentModeV2 || c.consent_mode_v2);
  }

  function captureAttributionParams(searchStr, opts) {
    var o = opts && typeof opts === 'object' ? opts : {};
    var consentGranted = o.consentGranted === true;
    var rawSearch = typeof searchStr === 'string'
      ? searchStr
      : (typeof location !== 'undefined' && location.search ? location.search : '');
    var cid = '';
    var promoCode = '';
    try {
      var params = new URLSearchParams(rawSearch);
      cid = String(params.get('cid') || params.get('adsos_cid') || params.get('adsos_click_id') || '').trim();
      promoCode = String(params.get('promo_code') || params.get('adsos_promo_code') || '').trim();
    } catch (_) {}
    // EXT-P1-21: Gate 30-day attribution cookie writes/reads strictly behind explicit CMP consent.
    if (consentGranted) {
      if (cid) {
        writeCookie('adsos_cid', cid, 30);
      } else {
        cid = readCookie('adsos_cid') || readCookie('adsos_click_id') || readCookie('cid');
      }
      if (promoCode) {
        writeCookie('adsos_promo_code', promoCode, 30);
      } else {
        promoCode = readCookie('adsos_promo_code') || readCookie('promo_code');
      }
    }
    return { clickId: cid, promoCode: promoCode };
  }

  function syncShopifyCartAttributes(attribution, basis, fetchImpl) {
    var fn = fetchImpl || (typeof fetch === 'function' ? fetch : null);
    var attr = attribution || captureAttributionParams();
    if (!fn || (!attr.clickId && !attr.promoCode)) return Promise.resolve({ ok: false, skipped: true });
    var attrs = {
      adsos_commission_amount_basis: normalizeCommissionBasis(basis)
    };
    if (attr.clickId) attrs.adsos_click_id = attr.clickId;
    if (attr.promoCode) attrs.adsos_promo_code = attr.promoCode;
    return fn('/cart/update.js', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({ attributes: attrs })
    }).then(function (r) { return { ok: Boolean(r && r.ok), status: r ? r.status : 0 }; })
      .catch(function () { return { ok: false, status: 0 }; });
  }

  function computeCommissionAmountMicros(orderPayload, basis) {
    var o = orderPayload && typeof orderPayload === 'object' ? orderPayload : {};
    var normBasis = normalizeCommissionBasis(basis);
    var gross = parseFloat(o.total_price || o.current_total_price || '0') || 0;
    if (normBasis === 'order_total_gross') {
      return Math.max(0, Math.round(gross * 1000000));
    }
    var sub = parseFloat(o.current_subtotal_price || o.subtotal_price || '0');
    if (!isNaN(sub) && sub > 0) {
      return Math.max(0, Math.round(sub * 1000000));
    }
    var tax = parseFloat(o.total_tax || o.current_total_tax || '0') || 0;
    var ship = 0;
    if (o.total_shipping_price_set && o.total_shipping_price_set.shop_money) {
      ship = parseFloat(o.total_shipping_price_set.shop_money.amount || '0') || 0;
    }
    return Math.max(0, Math.round(Math.max(0, gross - tax - ship) * 1000000));
  }

  function computeRefundGmvMicros(refundPayload, basis) {
    var r = refundPayload && typeof refundPayload === 'object' ? refundPayload : {};
    var normBasis = normalizeCommissionBasis(basis);
    var lineSum = 0;
    if (Array.isArray(r.refund_line_items)) {
      for (var i = 0; i < r.refund_line_items.length; i++) {
        var li = r.refund_line_items[i] || {};
        var sub = parseFloat(li.subtotal || '0') || 0;
        var tax = parseFloat(li.total_tax || '0') || 0;
        lineSum += normBasis === 'order_total_gross' ? (sub + tax) : sub;
      }
    }
    if (lineSum > 0) {
      return Math.max(0, Math.round(lineSum * 1000000));
    }
    var txSum = 0;
    if (Array.isArray(r.transactions)) {
      for (var j = 0; j < r.transactions.length; j++) {
        txSum += Math.abs(parseFloat((r.transactions[j] && r.transactions[j].amount) || '0') || 0);
      }
    }
    return Math.max(0, Math.round(txSum * 1000000));
  }

  function relayShopifyWebhook(topic, rawBody, shopifyHmacSha256, config, fetchImpl) {
    var norm = normalizeConfig(config);
    var fn = fetchImpl || (typeof fetch === 'function' ? fetch : null);
    var base = norm.publisherApiOrigin || norm.displayOrigin;
    if (!fn || !base) return Promise.resolve({ ok: false, status: 0 });
    var bodyStr = typeof rawBody === 'string' ? rawBody : JSON.stringify(rawBody || {});
    var headers = {
      'Content-Type': 'application/json',
      'X-Shopify-Topic': String(topic || 'orders/paid'),
      'X-Shopify-Shop-Domain': norm.ctx.shopDomain || norm.siteId || '',
      'X-Shopify-Hmac-Sha256': String(shopifyHmacSha256 || ''),
      'X-AdsOS-Commission-Basis': norm.commissionAmountBasis
    };
    if (norm.brandId) headers['X-AdsOS-Brand-ID'] = norm.brandId;
    if (norm.trackerId) headers['X-AdsOS-Tracker-ID'] = norm.trackerId;
    return fn(base + SHOPIFY_WEBHOOK_PATH, {
      method: 'POST',
      headers: headers,
      body: bodyStr
    }).then(function (resp) {
      return resp.text ? resp.text().then(function (txt) {
        var data = null;
        try { data = txt ? JSON.parse(txt) : null; } catch (_) {}
        return { ok: Boolean(resp.ok), status: resp.status, data: data };
      }) : { ok: Boolean(resp && resp.ok), status: resp ? resp.status : 0 };
    });
  }

  function loadScript(src, onload, onerror, sri) {
    if (typeof document === 'undefined' || !src) return;
    var s = document.createElement('script');
    s.src = src;
    s.async = true;
    if (sri && typeof sri === 'string' && String(sri).trim()) {
      s.integrity = String(sri).trim();
      s.crossOrigin = 'anonymous';
    }
    s.onload = onload;
    s.onerror = onerror || onload;
    (document.head || document.documentElement).appendChild(s);
  }

  function loadScriptWithFallback(primarySrc, fallbackSrc, onload, onerror, primarySri) {
    if (!primarySrc) {
      if (onerror) onerror();
      return;
    }
    loadScript(primarySrc, onload, function () {
      if (fallbackSrc && fallbackSrc !== primarySrc) {
        loadScript(fallbackSrc, onload, onerror || onload);
      } else if (onerror) {
        onerror();
      } else if (onload) {
        onload();
      }
    }, primarySri);
  }

  function isCmpModeOff(mode) {
    var m = String(mode || '').toLowerCase().trim();
    return m === 'off' || m === 'none' || m === 'false' || m === '0' || m === 'disabled';
  }

  function resolveEmbedScriptEl(scriptEl) {
    if (scriptEl) return scriptEl;
    if (typeof document !== 'undefined' && document.currentScript) return document.currentScript;
    if (bootScriptEl) return bootScriptEl;
    if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
      var list = document.querySelectorAll('script[src*="adsos4-embed.js"]');
      if (list && list.length) return list[list.length - 1];
    }
    return null;
  }

  function inferOriginFromScript(scriptEl) {
    var sc = resolveEmbedScriptEl(scriptEl);
    if (!sc || !sc.src) return '';
    try {
      return new URL(sc.src, typeof location !== 'undefined' ? location.href : 'https://localhost').origin;
    } catch (_) {
      return '';
    }
  }

  function readAttr(sc, names) {
    if (!sc || typeof sc.getAttribute !== 'function') return '';
    for (var i = 0; i < names.length; i++) {
      var v = sc.getAttribute(names[i]);
      if (v !== null && v !== undefined && String(v).trim() !== '') return String(v).trim();
    }
    return '';
  }

  function extractShopifyContext() {
    var analytics = root.ShopifyAnalytics && root.ShopifyAnalytics.meta ? root.ShopifyAnalytics.meta : {};
    var product = analytics.product || {};
    var page = analytics.page || {};
    var sku = '';
    if (Array.isArray(product.variants) && product.variants.length > 0) {
      sku = String(product.variants[0].sku || product.variants[0].id || '');
    } else if (product.id) {
      sku = String(product.id);
    }
    var currency = (root.Shopify && root.Shopify.currency && root.Shopify.currency.active)
      ? String(root.Shopify.currency.active)
      : (analytics.currency ? String(analytics.currency) : 'USD');
    return {
      shopDomain: root.Shopify && root.Shopify.shop ? String(root.Shopify.shop) : (typeof location !== 'undefined' ? location.hostname : ''),
      currency: currency,
      locale: root.Shopify && root.Shopify.locale ? String(root.Shopify.locale) : 'auto',
      pageType: page.pageType ? String(page.pageType) : 'page',
      productId: product.id ? String(product.id) : '',
      sku: sku,
      visitorId: root.AdsOS && root.AdsOS.visitorId ? String(root.AdsOS.visitorId) : ''
    };
  }

  function normalizeConfig(config, scriptEl) {
    var sc = resolveEmbedScriptEl(scriptEl);
    var bundled = loadBundledConfig();
    var cfg = Object.assign({}, bundled, root.__ADSOS4_SHOPIFY_CONFIG__ || {}, config || {});
    var ctx = extractShopifyContext();

    var explicitDisplayOrigin = String(
      cfg.display_origin ||
      cfg.displayOrigin ||
      cfg.endpoint ||
      readAttr(sc, ['data-adsos-endpoint', 'data-endpoint', 'data-origin']) ||
      ''
    ).trim();
    var rawDisplayOrigin = explicitDisplayOrigin ||
      String(cfg.sdk_origin || cfg.sdkOrigin || cfg.cdn_origin || cfg.cdnOrigin || inferOriginFromScript(sc) || '').trim();
    var displayOrigin = sanitizeOrigin(rawDisplayOrigin);

    var rawSdkOrigin = String(
      cfg.sdk_origin ||
      cfg.sdkOrigin ||
      cfg.cdn_origin ||
      cfg.cdnOrigin ||
      readAttr(sc, ['data-adsos-sdk-origin', 'data-sdk-origin']) ||
      inferOriginFromScript(sc) ||
      displayOrigin ||
      ''
    ).trim();
    var sdkOrigin = sanitizeOrigin(rawSdkOrigin) || displayOrigin;

    var rawCdnOrigin = String(cfg.cdn_origin || cfg.cdnOrigin || sdkOrigin || '').trim();
    var cdnOrigin = sanitizeOrigin(rawCdnOrigin) || sdkOrigin;

    var rawPubApi = String(cfg.publisher_api_origin || cfg.publisherApiOrigin || displayOrigin || '').trim();
    var publisherApiOrigin = sanitizeOrigin(rawPubApi) || displayOrigin;

    var explicitSdkUrl = String(cfg.sdk_url || cfg.sdkUrl || readAttr(sc, ['data-adsos-sdk-url', 'data-sdk-url']) || '').trim();
    var universalSdkUrl = String(cfg.universal_sdk_url || cfg.universalSdkUrl || '').trim();
    var sriSha384 = String(cfg.sri_sha384 || cfg.sriSha384 || cfg.sdk_sri || cfg.sdkSri || readAttr(sc, ['data-adsos-sdk-sri', 'data-sdk-sri']) || '').trim();
    var universalSriSha384 = String(cfg.universal_sri_sha384 || cfg.universalSriSha384 || '').trim();
    var resolvedSdkUrlRaw = explicitSdkUrl || universalSdkUrl;
    var resolvedSdkUrl = resolvedSdkUrlRaw && (isSecureOrigin(resolvedSdkUrlRaw) || (resolvedSdkUrlRaw.charAt(0) === '/' && resolvedSdkUrlRaw.charAt(1) !== '/'))
      ? resolvedSdkUrlRaw
      : '';
    var resolvedSdkSri = explicitSdkUrl ? sriSha384 : (universalSdkUrl ? (universalSriSha384 || sriSha384) : sriSha384);

    var rawProxyBase = String(cfg.proxyBase || cfg.proxy_base || readAttr(sc, ['data-proxy-base']) || '').trim();
    var explicitAntiAdblock = cfg.anti_adblock_proxy !== undefined
      ? Boolean(cfg.anti_adblock_proxy)
      : (cfg.antiAdblockProxy !== undefined ? Boolean(cfg.antiAdblockProxy) : null);
    var antiAdblockProxy = explicitAntiAdblock !== null ? explicitAntiAdblock : Boolean(rawProxyBase);
    var proxyBase = antiAdblockProxy
      ? (sanitizeProxyBase(rawProxyBase) || '/apps/adsos4')
      : (sanitizeProxyBase(rawProxyBase) || displayOrigin);

    var rawEventsOrigin = String(cfg.events_origin || cfg.eventsOrigin || readAttr(sc, ['data-adsos-events-origin', 'data-events-origin']) || '').trim();
    var eventsOrigin = sanitizeOrigin(rawEventsOrigin);

    var brandId = String(cfg.brand_id || cfg.brandId || readAttr(sc, ['data-adsos-brand', 'data-brand']) || '').trim();
    var siteId = String(cfg.site_id || cfg.siteId || readAttr(sc, ['data-adsos-site', 'data-site']) || ctx.shopDomain || '').trim();
    var defaultZoneId = String(cfg.default_zone_id || cfg.defaultZoneId || cfg.zone_id || cfg.zoneId || readAttr(sc, ['data-adsos-zone', 'data-zone']) || '').trim();
    var zoneId = String(cfg.zoneId || cfg.zone_id || readAttr(sc, ['data-adsos-zone', 'data-zone']) || defaultZoneId || '').trim();
    var companionGroup = String(cfg.companionGroup || cfg.companion_group || readAttr(sc, ['data-adsos-companion-group', 'data-companion-group']) || '').trim();
    var locale = String(cfg.locale || readAttr(sc, ['data-adsos-locale', 'data-locale']) || ctx.locale || 'auto').trim();
    var format = String(cfg.format || readAttr(sc, ['data-adsos-format', 'data-format']) || 'banner').trim();
    var presentation = String(cfg.presentation || readAttr(sc, ['data-adsos-presentation', 'data-presentation']) || '').trim();

    var rawCmpAttr = readAttr(sc, ['data-cmp']);
    var cmpEnabled = cfg.cmp_enabled !== undefined
      ? Boolean(cfg.cmp_enabled)
      : (cfg.cmpEnabled !== undefined ? Boolean(cfg.cmpEnabled) : !isCmpModeOff(cfg.cmp_mode || cfg.cmpMode || rawCmpAttr));
    var cmpMode = cmpEnabled ? String(cfg.cmp_mode || cfg.cmpMode || rawCmpAttr || 'auto') : 'off';
    var rawWaitMs = cfg.cmpWaitTimeoutMs !== undefined ? cfg.cmpWaitTimeoutMs : cfg.cmp_wait_timeout_ms;
    var cmpWaitTimeoutMs = typeof rawWaitMs === 'number' && rawWaitMs >= 0 ? rawWaitMs : 2000;

    var trackerId = String(cfg.tracker_id || cfg.trackerId || '').trim();
    var commissionAmountBasis = normalizeCommissionBasis(cfg.commission_amount_basis || cfg.commissionAmountBasis);
    var probeScriptUrl = String(
      cfg.probeScriptUrl ||
      cfg.probe_script_url ||
      cfg.probe ||
      readAttr(sc, ['data-adsos-probe', 'data-adsos-probe-script', 'data-probe-script']) ||
      ''
    ).trim();
    var lazyLoadMarginPx = Number(cfg.lazyLoadMarginPx || cfg.lazy_load_margin_px || readAttr(sc, ['data-adsos-lazy-margin']) || 0) || 0;
    var maxAdsPerPage = Number(cfg.maxAdsPerPage || cfg.max_ads_per_page || readAttr(sc, ['data-adsos-max-ads-per-page']) || 0) || 0;

    return {
      ctx: ctx,
      displayOrigin: displayOrigin,
      sdkOrigin: sdkOrigin,
      cdnOrigin: cdnOrigin,
      publisherApiOrigin: publisherApiOrigin,
      sdkUrl: resolvedSdkUrl,
      universalSdkUrl: universalSdkUrl,
      sdkSri: resolvedSdkSri,
      sriSha384: sriSha384,
      universalSriSha384: universalSriSha384,
      eventsOrigin: eventsOrigin,
      proxyBase: proxyBase,
      antiAdblockProxy: antiAdblockProxy,
      brandId: brandId,
      siteId: siteId,
      defaultZoneId: defaultZoneId,
      zoneId: zoneId,
      companionGroup: companionGroup,
      locale: locale,
      format: format,
      presentation: presentation,
      slot: cfg.slot || '',
      sandbox: cfg.sandbox !== undefined ? Boolean(cfg.sandbox) : true,
      cmpEnabled: cmpEnabled,
      cmpMode: cmpMode,
      cmpWaitTimeoutMs: cmpWaitTimeoutMs,
      consent: cfg.consent,
      trackerId: trackerId,
      commissionAmountBasis: commissionAmountBasis,
      probeScriptUrl: probeScriptUrl,
      lazyLoadMarginPx: lazyLoadMarginPx,
      maxAdsPerPage: maxAdsPerPage
    };
  }

  function syncAdsTxt(config, fetchImpl) {
    var norm = normalizeConfig(config);
    var fn = fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!fn || !norm.publisherApiOrigin || !norm.siteId) {
      return Promise.resolve('');
    }
    var headers = { 'Accept': 'text/plain' };
    if (norm.brandId) headers['X-AdsOS-Brand-ID'] = norm.brandId;
    var publicUrl = norm.publisherApiOrigin + '/v1/public/ads.txt?site_id=' + encodeURIComponent(norm.siteId);
    var authFallbackUrl = norm.publisherApiOrigin + '/v1/sites/' + encodeURIComponent(norm.siteId) + '/ads-txt';
    return fn(publicUrl, {
      method: 'GET',
      headers: headers
    }).then(function (resp) {
      if (resp && resp.ok) {
        return resp.text().then(function (txt) {
          if (txt) return txt;
          return fn(authFallbackUrl, { method: 'GET', headers: headers }).then(function (r2) {
            return r2 && r2.ok ? r2.text() : '';
          });
        });
      }
      return fn(authFallbackUrl, { method: 'GET', headers: headers }).then(function (r2) {
        return r2 && r2.ok ? r2.text() : '';
      });
    });
  }

  function reportAdFeedback(config, feedback, fetchImpl) {
    var norm = normalizeConfig(config);
    var fn = fetchImpl || (typeof fetch === 'function' ? fetch : null);
    var base = norm.antiAdblockProxy && norm.proxyBase ? norm.proxyBase : norm.displayOrigin;
    if (!fn || !base) return Promise.resolve({ ok: false });
    var fb = feedback || {};
    var headers = { 'Content-Type': 'application/json' };
    if (norm.brandId) headers['X-AdsOS-Brand-ID'] = norm.brandId;
    var body = Object.assign({}, fb, {
      site_id: fb.site_id || norm.siteId,
      zone_id: fb.zone_id || norm.zoneId,
      action: fb.action || 'report',
      reason_code: fb.reason_code || 'other'
    });
    if (norm.brandId && !body.brand_id) body.brand_id = norm.brandId;
    return fn(base + '/v1/public/ad-feedback', {
      method: 'POST',
      headers: headers,
      body: JSON.stringify(body)
    }).then(function (r) { return r.json ? r.json() : { ok: Boolean(r && r.ok) }; });
  }

  function submitCmpReceipt(config, receipt, fetchImpl) {
    var norm = normalizeConfig(config);
    var fn = fetchImpl || (typeof fetch === 'function' ? fetch : null);
    var base = norm.antiAdblockProxy && norm.proxyBase ? norm.proxyBase : norm.displayOrigin;
    if (!fn || !base) return Promise.resolve({ ok: false });
    var rc = receipt || {};
    var headers = { 'Content-Type': 'application/json' };
    if (norm.brandId) headers['X-AdsOS-Brand-ID'] = norm.brandId;
    var body = Object.assign({}, rc, { site_id: rc.site_id || norm.siteId });
    if (norm.brandId && !body.brand_id) body.brand_id = norm.brandId;
    return fn(base + '/v1/public/cmp/receipt', {
      method: 'POST',
      headers: headers,
      body: JSON.stringify(body)
    }).then(function (r) { return r.json ? r.json() : { ok: Boolean(r && r.ok) }; });
  }

  function initZones(norm, sdkBase) {
    if (!root.AdsOS || typeof root.AdsOS.init !== 'function') return;
    var cmpApi = root.AdsOSCMP || root.AdsosCMP;
    var consent = (cmpApi && typeof cmpApi.getConsent === 'function') ? cmpApi.getConsent() : norm.consent;
    var zoneNodes = typeof document !== 'undefined' && typeof document.querySelectorAll === 'function'
      ? document.querySelectorAll('[data-adsos-zone]')
      : [];
    var initialized = false;
    if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function' && typeof root.AdsOS.scanSlots === 'function') {
      var insNodes = document.querySelectorAll('ins.adsos-slot, ins[data-adsos-zone], ins[data-revive-zoneid]');
      if (insNodes && insNodes.length > 0) {
        initialized = true;
        var spcOpts = {
          endpoint: sdkBase,
          publisherApiOrigin: norm.publisherApiOrigin,
          siteId: norm.siteId,
          brandId: norm.brandId,
          locale: norm.locale,
          probeScriptUrl: norm.probeScriptUrl || undefined,
          renderOptions: { sandbox: norm.sandbox },
          consent: consent
        };
        if (norm.eventsOrigin) spcOpts.eventsOrigin = norm.eventsOrigin;
        if (norm.maxAdsPerPage > 0) spcOpts.maxAdsPerPage = norm.maxAdsPerPage;
        void root.AdsOS.scanSlots(spcOpts);
        if (typeof root.AdsOS.observeInsSlots === 'function') {
          root.AdsOS.observeInsSlots(spcOpts);
        }
      }
    }
    // Two-step priority slot resolution: [data-adsos-slot] first, then unclaimed :not(script)[data-adsos-zone].
    var orderedZoneNodes = [];
    if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
      var slotFirstNodes = document.querySelectorAll('[data-adsos-slot]');
      for (var sfi = 0; sfi < slotFirstNodes.length; sfi++) orderedZoneNodes.push(slotFirstNodes[sfi]);
      for (var zni = 0; zni < zoneNodes.length; zni++) orderedZoneNodes.push(zoneNodes[zni]);
    }
    var seenZoneNodes = [];
    for (var i = 0; i < orderedZoneNodes.length; i++) {
      var node = orderedZoneNodes[i];
      if (!node || (node.tagName && String(node.tagName).toUpperCase() === 'SCRIPT')) continue;
      if (node.tagName && String(node.tagName).toUpperCase() === 'INS' && typeof root.AdsOS.scanSlots === 'function') continue;
      if (seenZoneNodes.indexOf(node) !== -1) continue;
      seenZoneNodes.push(node);
      var mState = String((node.getAttribute && node.getAttribute('data-adsos-mount-state')) || '').toLowerCase();
      if (mState === 'loading' || mState === 'mounted') continue;
      if (node.getAttribute && (node.getAttribute('data-adsos-mounted') === '1' || node.getAttribute('data-adsos-universal-mounted') === '1') && mState !== 'retryable_error') continue;
      var z = node.getAttribute('data-adsos-zone') || node.getAttribute('data-zone');
      if (!z) continue;
      initialized = true;
      var rawNodeEp = node.getAttribute('data-adsos-endpoint') || node.getAttribute('data-endpoint') || '';
      var nodeEndpoint = (rawNodeEp && (sanitizeProxyBase(rawNodeEp) || sanitizeOrigin(rawNodeEp))) || sdkBase;
      var cfg = {
        endpoint: nodeEndpoint,
        publisherApiOrigin: norm.publisherApiOrigin,
        zoneId: z,
        siteId: node.getAttribute('data-adsos-site') || node.getAttribute('data-site') || norm.siteId,
        locale: norm.locale,
        format: node.getAttribute('data-adsos-format') || norm.format,
        probeScriptUrl: node.getAttribute('data-adsos-probe') || node.getAttribute('data-adsos-probe-script') || node.getAttribute('data-probe-script') || norm.probeScriptUrl || undefined,
        renderOptions: { sandbox: norm.sandbox },
        slot: node,
        consent: consent
      };
      var pres = node.getAttribute('data-adsos-presentation') || node.getAttribute('data-presentation') || norm.presentation;
      if (pres) cfg.presentation = pres;
      var b = node.getAttribute('data-adsos-brand') || node.getAttribute('data-brand') || norm.brandId;
      if (b) cfg.brandId = b;
      var evOrig = sanitizeOrigin(node.getAttribute('data-adsos-events-origin') || node.getAttribute('data-events-origin') || '') || norm.eventsOrigin;
      if (evOrig) cfg.eventsOrigin = evOrig;
      var compGrp = node.getAttribute('data-adsos-companion-group') || norm.companionGroup;
      if (compGrp) cfg.companionGroup = compGrp;
      var lazyM = Number((node.getAttribute && node.getAttribute('data-adsos-lazy-margin')) || norm.lazyLoadMarginPx || 0) || 0;
      if (lazyM > 0) cfg.lazyLoadMarginPx = lazyM;
      var maxAds = Number((node.getAttribute && node.getAttribute('data-adsos-max-ads-per-page')) || norm.maxAdsPerPage || 0) || 0;
      if (maxAds > 0) cfg.maxAdsPerPage = maxAds;
      void root.AdsOS.init(cfg);
    }
    if (!initialized && norm.zoneId) {
      var singleCfg = {
        endpoint: sdkBase,
        publisherApiOrigin: norm.publisherApiOrigin,
        zoneId: norm.zoneId,
        siteId: norm.siteId,
        locale: norm.locale,
        format: norm.format,
        probeScriptUrl: norm.probeScriptUrl || undefined,
        renderOptions: { sandbox: norm.sandbox },
        slot: norm.slot || '[data-zone="' + norm.zoneId + '"],[data-adsos-zone="' + norm.zoneId + '"]',
        consent: consent
      };
      if (norm.presentation) singleCfg.presentation = norm.presentation;
      if (norm.brandId) singleCfg.brandId = norm.brandId;
      if (norm.eventsOrigin) singleCfg.eventsOrigin = norm.eventsOrigin;
      if (norm.companionGroup) singleCfg.companionGroup = norm.companionGroup;
      if (norm.lazyLoadMarginPx > 0) singleCfg.lazyLoadMarginPx = norm.lazyLoadMarginPx;
      if (norm.maxAdsPerPage > 0) singleCfg.maxAdsPerPage = norm.maxAdsPerPage;
      void root.AdsOS.init(singleCfg);
    }
  }

  function bootShopifyEmbed(config, scriptEl) {
    var norm = normalizeConfig(config, scriptEl);
    var endpoint = norm.displayOrigin;
    if (!endpoint) return;
    var sdkBase = norm.antiAdblockProxy && norm.proxyBase ? norm.proxyBase : endpoint;
    var scriptBase = norm.antiAdblockProxy && norm.proxyBase ? norm.proxyBase : (norm.sdkOrigin || sdkBase);

    var trackingActivated = false;
    var cmpSettled = false;
    var cmpTimer = null;

    function activateConsentedTracking(consentPayload) {
      if (trackingActivated) return;
      if (!isConsentGrantedForTracking(consentPayload)) return;
      trackingActivated = true;
      var attribution = captureAttributionParams(undefined, { consentGranted: true });
      if (attribution.clickId || attribution.promoCode) {
        void syncShopifyCartAttributes(attribution, norm.commissionAmountBasis);
      }
      loadScriptWithFallback(scriptBase + '/sdk/adsos-rt.js', sdkBase + '/sdk/adsos-rt.js', function () {
        if (!root.AdsOSRT) return;
        var rtCfg = {
          endpoint: sdkBase,
          autoPageView: true
        };
        if (norm.brandId) rtCfg.brandId = norm.brandId;
        var px = root.AdsOSRT.init(rtCfg);
        if (norm.ctx.sku && (norm.ctx.pageType === 'product' || norm.ctx.productId)) {
          void px.trackProductView(norm.ctx.sku, { currency: norm.ctx.currency });
        }
        if (typeof document !== 'undefined') {
          document.addEventListener('submit', function (ev) {
            var form = ev.target;
            if (!form || !form.getAttribute) return;
            var action = String(form.getAttribute('action') || '');
            if (action.indexOf('/cart/add') !== -1) {
              void px.trackAddToCart(norm.ctx.sku || norm.ctx.productId || 'cart_item', { currency: norm.ctx.currency, beacon: true });
            }
          });
        }
      });
    }

    function evaluateConsent(payload) {
      if (cmpTimer) {
        clearTimeout(cmpTimer);
        cmpTimer = null;
      }
      cmpSettled = true;
      if (isConsentGrantedForTracking(payload)) {
        activateConsentedTracking(payload);
      }
    }

    function onConsentEvent(ev) {
      var detail = ev && ev.detail ? ev.detail : null;
      if (!detail) return;
      evaluateConsent(detail);
    }

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('adsos:cmp:updated', onConsentEvent);
      document.addEventListener('adsos:consent', onConsentEvent);
    }

    // EXT-P1-21: Never write 30-day attribution cookies, load retargeting pixel, or fire ad requests
    // before delayed CMP script initializes (with bounded timeout fallback to unconsented mode).
    var preCmpApi = root.AdsOSCMP || root.AdsosCMP;
    var preConsent = norm.consent || (preCmpApi && typeof preCmpApi.getConsent === 'function' ? preCmpApi.getConsent() : null);
    var zonesStarted = false;
    var adsReady = Boolean(root.AdsOS && typeof root.AdsOS.init === 'function');
    var cmpActive = Boolean(norm.cmpEnabled && !isCmpModeOff(norm.cmpMode));
    var needCmpLoad = Boolean(!hasDecidedCmpConsent(preConsent) && !preCmpApi && cmpActive);
    var cmpInitDone = !needCmpLoad;

    function maybeStartZones() {
      if (zonesStarted || !adsReady || !cmpInitDone) return;
      zonesStarted = true;
      initZones(norm, sdkBase);
    }

    function finishCmpReady() {
      if (cmpTimer) {
        clearTimeout(cmpTimer);
        cmpTimer = null;
      }
      cmpSettled = true;
      cmpInitDone = true;
      maybeStartZones();
    }

    if (hasDecidedCmpConsent(preConsent)) {
      evaluateConsent(preConsent);
    } else if (preCmpApi && cmpActive) {
      if (typeof preCmpApi.init === 'function') {
        preCmpApi.init({
          endpoint: sdkBase,
          brandId: norm.brandId,
          siteId: norm.siteId,
          zoneId: norm.zoneId,
          locale: norm.locale,
          autoOpen: norm.cmpMode === 'modal'
        });
      }
      var preResolved = typeof preCmpApi.getConsent === 'function' ? preCmpApi.getConsent() : null;
      if (hasDecidedCmpConsent(preResolved)) evaluateConsent(preResolved);
    } else if (needCmpLoad) {
      if (typeof setTimeout === 'function') {
        cmpTimer = setTimeout(function () {
          if (!cmpSettled) {
            cmpSettled = true;
            // Timeout: default to unconsented (no attribution cookie, no retargeting pixel).
          }
          finishCmpReady();
        }, norm.cmpWaitTimeoutMs);
      }
      loadScriptWithFallback(
        scriptBase + '/sdk/adsos-cmp.js',
        sdkBase + '/sdk/adsos-cmp.js',
        function () {
          var cmpApi = root.AdsOSCMP || root.AdsosCMP;
          if (cmpApi && typeof cmpApi.init === 'function') {
            cmpApi.init({
              endpoint: sdkBase,
              brandId: norm.brandId,
              siteId: norm.siteId,
              zoneId: norm.zoneId,
              locale: norm.locale,
              autoOpen: norm.cmpMode === 'modal'
            });
            var resolved = typeof cmpApi.getConsent === 'function' ? cmpApi.getConsent() : null;
            if (hasDecidedCmpConsent(resolved)) {
              evaluateConsent(resolved);
            }
          }
          finishCmpReady();
        },
        finishCmpReady
      );
    }

    if (adsReady) {
      maybeStartZones();
    } else {
      var primarySdkSrc = norm.sdkUrl || (scriptBase + '/sdk/adsos.js');
      var fallbackSdkSrc = sdkBase + '/sdk/adsos.js';
      loadScriptWithFallback(primarySdkSrc, fallbackSdkSrc, function () {
        adsReady = true;
        maybeStartZones();
      }, undefined, norm.sdkUrl ? norm.sdkSri : '');
    }
  }

  var api = {
    ALLOWED_PROXY_PATHS: ALLOWED_PROXY_PATHS,
    isAllowedProxyPath: isAllowedProxyPath,
    isSecureOrigin: isSecureOrigin,
    SHOPIFY_WEBHOOK_PATH: SHOPIFY_WEBHOOK_PATH,
    boot: bootShopifyEmbed,
    isConsentGrantedForTracking: isConsentGrantedForTracking,
    loadBundledConfig: loadBundledConfig,
    normalizeConfig: normalizeConfig,
    normalizeCommissionBasis: normalizeCommissionBasis,
    captureAttributionParams: captureAttributionParams,
    syncShopifyCartAttributes: syncShopifyCartAttributes,
    computeCommissionAmountMicros: computeCommissionAmountMicros,
    computeRefundGmvMicros: computeRefundGmvMicros,
    relayShopifyWebhook: relayShopifyWebhook,
    syncAdsTxt: syncAdsTxt,
    reportAdFeedback: reportAdFeedback,
    submitCmpReceipt: submitCmpReceipt,
    extractShopifyContext: extractShopifyContext
  };
  root.AdsOS4Shopify = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }

  var autoScriptEl = resolveEmbedScriptEl(bootScriptEl);
  var hasDomZones = Boolean(
    autoScriptEl &&
    autoScriptEl.src &&
    typeof document !== 'undefined' &&
    typeof document.querySelector === 'function' &&
    document.querySelector('[data-adsos-zone], ins.adsos-slot, ins[data-revive-zoneid]')
  );
  if (
    root.__ADSOS4_SHOPIFY_CONFIG__ ||
    hasDomZones ||
    (autoScriptEl && autoScriptEl.getAttribute && (
      autoScriptEl.getAttribute('data-zone') ||
      autoScriptEl.getAttribute('data-adsos-zone') ||
      autoScriptEl.getAttribute('data-site') ||
      autoScriptEl.getAttribute('data-adsos-site') ||
      autoScriptEl.getAttribute('data-endpoint') ||
      autoScriptEl.getAttribute('data-origin')
    ))
  ) {
    if (typeof document !== 'undefined' && document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function () { bootShopifyEmbed(undefined, autoScriptEl); });
    } else {
      bootShopifyEmbed(undefined, autoScriptEl);
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
