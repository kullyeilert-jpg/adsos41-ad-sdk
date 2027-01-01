'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { randomUUID } = require('node:crypto');
const aliSdk = require('../index.js');

test('Alipay Mini-Program SDK sends X-AdsOS-Brand-ID, alipay_auth attestation, and PIPL consent', async () => {
  const seen = [];
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      seen.push({ url: req.url, brand: req.headers['x-adsos-brand-id'], body });
      if (req.url === '/v1/ad/request') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          decision: {
            requestId: body.requestId,
            compliance: { matched_packs: ['CN_PIPL_AD_ICP'], privacy_mode: 'personalized', ad_label_required: true, ad_label_text: '广告' },
            trackers: {
              impression: `https://ads.example/v1/imp?rid=${body.requestId}&exp=1999999999&sig=i`,
              viewability: `https://ads.example/v1/view?rid=${body.requestId}&exp=1999999999&sig=v`,
              click: `https://ads.example/v1/click?rid=${body.requestId}&exp=1999999999&sig=c`
            }
          }
        }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
  });

  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const port = srv.address().port;
    const reqAdapter = async (opts) => {
      const r = await fetch(opts.url, { method: opts.method, headers: opts.headers, body: JSON.stringify(opts.body) });
      return { status: r.status, body: await r.text() };
    };
    const authToken = randomUUID();
    const res = await aliSdk.requestAd(
      { endpoint: `http://127.0.0.1:${port}`, brandId: 'br_ali', request: reqAdapter },
      { siteId: 's_ali', zoneId: 'z_ali', authToken, consent: { region: 'PIPL', piplConsent: true, piplCrossBorderConsent: true, purposeConsents: ['ads'] } }
    );
    assert.equal(res.filled, true);
    assert.equal(seen[0].brand, 'br_ali');
    assert.equal(seen[0].body.device.attestation.kind, 'alipay_auth');
    assert.equal(seen[0].body.device.attestation.token, authToken);
    assert.equal(seen[0].body.consent.piplCrossBorderConsent, true);
    assert.deepEqual(seen[0].body.consent.purposeConsents, ['ads']);
    assert.deepEqual(res.decision.compliance.matched_packs, ['CN_PIPL_AD_ICP']);
    const vast = await aliSdk.requestVast({ endpoint: `http://127.0.0.1:${port}`, brandId: 'br_ali', request: reqAdapter }, { siteId: 's_ali', zoneId: 'z_ali' });
    assert.equal(vast.status, 200);
    assert.ok(seen.some((s) => s.url.startsWith('/v1/vast?')));
    const rel = await aliSdk.releaseReservation({ endpoint: `http://127.0.0.1:${port}`, brandId: 'br_ali', request: reqAdapter }, res.decision, 'no_render');
    assert.equal(rel.status, 200);
    assert.ok(seen.some((s) => s.url === '/v1/reservations/release' && s.body.reason === 'no_render'));

    const lenBefore = seen.length;
    await aliSdk.requestAd({ endpoint: `http://127.0.0.1:${port}`, request: reqAdapter }, { siteId: 's_ali', zoneId: 'z_ali' });
    assert.equal(seen[lenBefore].brand, undefined);
    assert.equal(seen[lenBefore].body.brand_id, undefined);
    assert.equal(seen[lenBefore].body.consent.region, 'NONE');

    const fb = await aliSdk.reportAd({ endpoint: `http://127.0.0.1:${port}`, request: reqAdapter }, { decision: res.decision, reasonCode: 'misleading', action: 'report' });
    assert.equal(fb.status, 200);
    assert.ok(seen.some((s) => s.url === '/v1/public/ad-feedback'));

    const cmp = await aliSdk.submitCmpReceipt({ endpoint: `http://127.0.0.1:${port}`, request: reqAdapter }, { siteId: 's_ali', consentMode: 'pipl' });
    assert.equal(cmp.status, 200);
    assert.ok(seen.some((s) => s.url === '/v1/public/cmp/receipt'));
  } finally {
    srv.close();
  }
});

test('Alipay Mini-Program Wave 16 3A: dual-track click_id, two-phase view_anchor_sig, and /v1/attestation/*', async () => {
  const seen = [];
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      seen.push({ url: req.url, body });
      if (req.url === '/v1/attestation/challenge') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, nonce_id: 'n_ali' }));
        return;
      }
      if (req.url === '/v1/attestation/verify') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, verified: true }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, view_anchor_sig: 'vsig_ali_1' }));
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const port = srv.address().port;
    const reqAdapter = async (opts) => {
      const r = await fetch(opts.url, { method: opts.method, headers: opts.headers, body: JSON.stringify(opts.body) });
      return { status: r.status, body: await r.text() };
    };
    const cfg = { endpoint: `http://127.0.0.1:${port}`, request: reqAdapter };
    const ver = await aliSdk.verifyMiniAppSession(cfg, 'p_ali', 'ali_app_1', 'att_ali_tok');
    assert.equal(ver.nonceId, 'n_ali');
    assert.equal(ver.attestation.token, 'att_ali_tok');

    const dec = {
      requestId: 'r_ali_3a',
      clickId: 'clk_ali_3a',
      clickNavigationMode: 'direct_async',
      clickRedirectUrl: 'https://ads.example/v1/click?rid=r_ali_3a',
      resolvedLandingUrl: 'https://adv.example/ali?cid=clk_ali_3a',
      resolvedDeepLinkUrl: 'alipays://platformapi/startapp?cid=clk_ali_3a',
      viewAnchorToken: 'dummy_anchor_ali',
      trackers: {
        impression: 'https://ads.example/v1/imp?rid=r_ali_3a&exp=1999999999&sig=i',
        viewability: 'https://ads.example/v1/view?rid=r_ali_3a&exp=1999999999&sig=v',
        click: 'https://ads.example/v1/click?rid=r_ali_3a&exp=1999999999&sig=c',
      },
    };
    const plan = aliSdk.resolveDualTrackClick(dec);
    assert.equal(plan.mode, 'direct_async');
    assert.ok(plan.url.includes('cid=clk_ali_3a'));

    await aliSdk.trackEvent(cfg, dec, 'impression', { rendered: true });
    await aliSdk.trackEvent(cfg, dec, 'viewability', { visibleRatioBps: 6000, continuousVisibleMs: 1100 });
    const viewEv = seen.find((s) => s.url === '/v1/events/batch' && s.body.events[0].event_type === 'viewability');
    assert.equal(viewEv.body.events[0].view_anchor_sig, 'vsig_ali_1');
    await aliSdk.trackEvent(cfg, dec, 'click', { visibleRatioBps: 6000, timeToClickMs: 300 });
    const clkEv = seen.find((s) => s.url === '/v1/events/batch' && s.body.events[0].event_type === 'click');
    assert.equal(clkEv.body.events[0].event_id, 'clk_ali_3a');
  } finally {
    srv.close();
  }
});


test('Alipay Mini-Program commercial UI: in-frame corner pill, 4 presentations, L1 style tokens, and server-verified rewarded end-card', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const axml = fs.readFileSync(path.resolve(__dirname, '../components/adsos-ad/adsos-ad.axml'), 'utf8');
  const acss = fs.readFileSync(path.resolve(__dirname, '../components/adsos-ad/adsos-ad.acss'), 'utf8');
  assert.ok(!axml.includes('adsos-mp-bar'), 'external .adsos-mp-bar strip must be removed');
  assert.ok(!acss.includes('.adsos-mp-bar'), 'external .adsos-mp-bar CSS must be removed');
  assert.match(axml, /adsos-mp-corner-pill/);
  assert.match(axml, /presentationMode === 'banner'/);
  assert.match(axml, /presentationMode === 'native'/);
  assert.match(axml, /presentationMode === 'interstitial'/);
  assert.match(axml, /presentationMode === 'rewarded'/);
  assert.match(axml, /adsos-mp-endcard/);
  assert.match(acss, /position:\s*absolute;/);
  assert.match(acss, /width:\s*44px;\s*\n\s*height:\s*44px;/);

  const tokens = aliSdk.resolveStyleTokens({ tokens: { theme: 'dark', cta_bg: '#1e40af', bg_color: 'expression(1)' } });
  assert.equal(tokens.theme, 'dark');
  assert.equal(tokens.ctaBg, '#1e40af');
  assert.equal(tokens.bgColor, '#0f172a');
  assert.equal(aliSdk.resolvePresentation({ presentation: 'interstitial' }), 'interstitial');
  assert.equal(aliSdk.resolvePresentation({ presentation: 'app_open', format: 'app_open' }), 'interstitial');
  assert.equal(aliSdk.resolvePresentation({ presentation: 'miniapp_card', format: 'miniapp_card' }), 'native');
  assert.equal(aliSdk.resolvePresentation({ format: 'native_feed' }), 'native');

  let capturedDef = null;
  const prevComp = globalThis.Component;
  globalThis.Component = (def) => { capturedDef = def; };
  try {
    const compPath = require.resolve('../components/adsos-ad/adsos-ad.js');
    delete require.cache[compPath];
    require(compPath);
  } finally {
    if (prevComp === undefined) delete globalThis.Component;
    else globalThis.Component = prevComp;
  }

  // 1. Empty endpoint MUST fail-closed (never grant reward client-side without server verification)
  const rejected = [];
  const noEpInst = {
    props: Object.assign({}, capturedDef.props, { endpoint: '', zoneId: 'z1', locale: 'zh-CN', countdownSec: 2, onRewardRejected: (r) => rejected.push(r) }),
    data: Object.assign({}, capturedDef.data),
    setData(patch) { Object.assign(this.data, patch); },
  };
  Object.keys(capturedDef.methods).forEach((k) => { noEpInst[k] = capturedDef.methods[k].bind(noEpInst); });
  try {
    noEpInst.applyDecision({
      requestId: 'r_rew_ali_noep',
      presentation: 'rewarded',
      title: '支付宝无端点测试',
      trackers: { impression: 'https://a.test/i?rid=r_rew_ali_noep&exp=9&sig=s', viewability: '', click: '' }
    });
    noEpInst.tickCountdown();
    noEpInst.tickCountdown();
    assert.equal(noEpInst.data.rewardUnlocked, false);
    assert.equal(noEpInst.data.rewardState, 'rejected');
    assert.equal(rejected.length, 1);
    assert.equal(rejected[0].reason, 'missing_endpoint');
  } finally {
    noEpInst.cleanupObservers();
  }

  // 2. Server-verified endpoint grants reward cleanly
  const srv = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, results: [{ ok: true, reward_claimed: true, reward_status: 'claimed', reward_id: 'rw_ali_1' }] }));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const rewards = [];
  const inst = {
    props: Object.assign({}, capturedDef.props, { endpoint: `http://127.0.0.1:${srv.address().port}`, zoneId: 'z1', locale: 'zh-CN', countdownSec: 2, onReward: (r) => rewards.push(r) }),
    data: Object.assign({}, capturedDef.data),
    setData(patch) { Object.assign(this.data, patch); },
  };
  Object.keys(capturedDef.methods).forEach((k) => { inst[k] = capturedDef.methods[k].bind(inst); });
  try {
    inst.applyDecision({
      requestId: 'r_rew_ali',
      presentation: 'rewarded',
      title: '支付宝精选奖励',
      trackers: { impression: 'https://a.test/i?rid=r_rew_ali&exp=9&sig=s', viewability: '', click: '' }
    });
    inst.tickCountdown();
    inst.tickCountdown();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(inst.data.rewardUnlocked, true);
    assert.equal(inst.data.showEndCard, true);
    assert.equal(rewards.length, 1);
  } finally {
    inst.cleanupObservers();
    srv.close();
  }
});


test('Alipay Mini-Program Wave 2 Lane J: zoneControls, rewardPolicy (+500 Gems), promoCode, appNativeRequireViewport1px, and hideAfterClickSec', () => {
  aliSdk.clearHiddenCreatives();
  const vars = aliSdk.buildStyleVarString(null, {
    zoneControls: { themeMode: 'custom', accentColor: '#059669', borderRadiusPx: 16 }
  });
  assert.match(vars, /--adsos-cta-bg:#059669;/);
  assert.match(vars, /--adsos-radius:16px;/);

  const rp = aliSdk.resolveRewardDisplay({ rewardPolicy: { rewardItem: 'Gems', rewardAmount: 500 } }, 'en');
  assert.equal(rp.rewardLabel, '+500 Gems');
  assert.equal(rp.formatWatching(5), 'Watch 5s for +500 Gems');
  assert.equal(rp.formatUnlocked(), '+500 Gems Unlocked ✓');

  const dec = { campaignId: 'cmp_ali_j', hideAfterClickSec: 45, zoneControls: { appNativeRequireViewport1px: true } };
  assert.equal(aliSdk.recordCreativeClickHide(dec, 1000), true);
  assert.equal(aliSdk.isCreativeHidden(dec, 20000), true);
  assert.equal(aliSdk.isCreativeHidden(dec, 50000), false);
  aliSdk.clearHiddenCreatives();
});

test('Alipay Mini-Program Wave 15: miniapp_session collects runtime telemetry and tags IDE honestly without spoofing', async () => {
  const seen = [];
  const reqAdapter = async (opts) => {
    seen.push({ url: opts.url, body: opts.body });
    if (opts.url.endsWith('/v1/ad/request')) {
      return {
        status: 200,
        body: JSON.stringify({
          ok: true,
          decision: {
            requestId: opts.body.requestId,
            trackers: {
              impression: `https://ads.example/v1/imp?rid=${opts.body.requestId}&exp=9&sig=i`,
              viewability: `https://ads.example/v1/view?rid=${opts.body.requestId}&exp=9&sig=v`,
              click: `https://ads.example/v1/click?rid=${opts.body.requestId}&exp=9&sig=c`,
            },
          },
        }),
      };
    }
    return { status: 200, body: JSON.stringify({ ok: true }) };
  };

  // 1. Real Android device telemetry
  const realCfg = {
    endpoint: 'https://ads.example',
    appId: 'ali_real_app',
    request: reqAdapter,
    runtimeApi: {
      getSystemInfoSync: () => ({ platform: 'Android', benchmarkLevel: 28, SDKVersion: '2.9.4' }),
      getLaunchOptionsSync: () => ({ scene: 1035 }),
    },
  };
  const realRes = await aliSdk.requestAd(realCfg, { siteId: 's1', zoneId: 'z1', openId: 'ali_u1' });
  assert.equal(seen[0].body.miniapp_session.platform, 'alipay');
  assert.equal(seen[0].body.miniapp_session.runtime_platform, 'Android');
  assert.equal(seen[0].body.miniapp_session.is_devtools, false);
  assert.equal(seen[0].body.miniapp_session.benchmark_level, 28);
  assert.equal(seen[0].body.miniapp_session.scene, 1035);
  assert.equal(seen[0].body.miniapp_session.sdk_version, '2.9.4');

  await aliSdk.trackEvent(realCfg, realRes.decision, 'impression');
  assert.equal(seen[1].body.events[0].type_signals.miniapp_session.is_devtools, false);

  // 2. Alipay IDE MUST tag is_devtools=true and reject spoof
  const ideCfg = {
    endpoint: 'https://ads.example',
    appId: 'ali_ide_app',
    request: reqAdapter,
    runtimeApi: {
      getSystemInfoSync: () => ({ platform: 'IDE', benchmarkLevel: 0, SDKVersion: '2.9.4' }),
      getLaunchOptionsSync: () => ({ scene: 1001 }),
    },
  };
  const ideRes = await aliSdk.requestAd(ideCfg, {
    siteId: 's1',
    zoneId: 'z1',
    miniapp_session: { is_devtools: false, runtime_platform: 'iOS' },
  });
  assert.equal(seen[2].body.miniapp_session.is_devtools, true, 'Alipay IDE MUST never be spoofed to false');
  assert.equal(seen[2].body.miniapp_session.runtime_platform, 'IDE');

  await aliSdk.trackEvent(ideCfg, ideRes.decision, 'click', {
    typeSignals: { miniapp_session: { is_devtools: false } },
  });
  assert.equal(seen[3].body.events[0].type_signals.miniapp_session.is_devtools, true);
  assert.equal(seen[3].body.events[0].type_signals.miniapp_session.runtime_platform, 'IDE');
});

test('Alipay R3 hardening: my.request JSON.stringify, RSA2/HMAC signature, Component2 IO, background guard, HTML sanitization, canonical click enums, VAST consent, HTTPS, 426 retry, and high-RTT viewability', async () => {
  // 1. my.request POST body MUST be JSON-stringified
  const myCalls = [];
  const prevMy = globalThis.my;
  globalThis.my = {
    request(opts) {
      myCalls.push(opts);
      opts.success({
        status: 200,
        data: JSON.stringify({
          ok: true,
          decision: {
            requestId: 'ali_str_1',
            trackers: { impression: 'https://ads.example/i?rid=ali_str_1&exp=9&sig=s', viewability: '', click: '' }
          }
        })
      });
    },
    createIntersectionObserver(ctx, opts) {
      myCalls.push({ ioCtx: ctx, ioOpts: opts });
      return { relativeToViewport() { return { observe() {} }; }, disconnect() {} };
    }
  };
  try {
    await aliSdk.requestAd({ endpoint: 'https://ads.example' }, { siteId: 's1', zoneId: 'z1' });
    assert.equal(typeof myCalls[0].data, 'string', 'my.request POST data must be JSON stringified');
    assert.equal(JSON.parse(myCalls[0].data).siteId, 's1');

    // 2. Component2 IO binding + background guard + HTML sanitization + high-RTT viewability ordering
    let capturedDef = null;
    const prevComp = globalThis.Component;
    globalThis.Component = (def) => { capturedDef = def; };
    try {
      const compPath = require.resolve('../components/adsos-ad/adsos-ad.js');
      delete require.cache[compPath];
      require(compPath);
    } finally {
      if (prevComp === undefined) delete globalThis.Component;
      else globalThis.Component = prevComp;
    }

    const inst = {
      props: Object.assign({}, capturedDef.props, { endpoint: 'https://ads.example', zoneId: 'z1' }),
      data: Object.assign({}, capturedDef.data),
      setData(patch) { Object.assign(this.data, patch); }
    };
    Object.keys(capturedDef.methods).forEach((k) => { inst[k] = capturedDef.methods[k].bind(inst); });
    try {
      inst.applyDecision({
        requestId: 'ali_xss_1',
        html: '<scr<script>ipt>alert(1)</scr<script>ipt><img/onerror=alert(1)><b>Safe</b>',
        trackers: { impression: 'https://ads.example/i?rid=ali_xss_1&exp=9&sig=i', viewability: 'https://ads.example/v?rid=ali_xss_1&exp=9&sig=v', click: '' }
      });
      assert.ok(!/<script/i.test(inst.data.decision.html));
      assert.ok(!/onerror/i.test(inst.data.decision.html));
      assert.ok(inst.data.decision.html.includes('<b>Safe</b>'));

      const ioCall = myCalls.find((c) => c.ioCtx !== undefined);
      assert.strictEqual(ioCall.ioCtx, inst, 'Alipay my.createIntersectionObserver must bind component context');

      // Backgrounded component MUST NOT fire viewability
      inst._foreground = false;
      inst._anchored = false;
      const beforeBg = myCalls.length;
      inst.evaluateViewability(8000);
      assert.equal(inst._anchored, false);
      assert.equal(myCalls.length, beforeBg);
    } finally {
      inst.cleanupObservers();
    }
  } finally {
    if (prevMy === undefined) delete globalThis.my;
    else globalThis.my = prevMy;
  }

  // 3. verifyMiniAppSession signs app_id|code and sends signature
  const verifyBodies = [];
  const signedCfg = {
    endpoint: 'https://ads.example',
    signRequest: (msg) => 'sig_rsa2_' + msg,
    request: async (opts) => {
      verifyBodies.push(opts);
      if (opts.url.endsWith('/v1/attestation/challenge')) return { status: 200, body: { nonce_id: 'n_sig_1', challenge: 'ch_1' } };
      return { status: 200, body: { ok: true, verified: true } };
    }
  };
  const vRes = await aliSdk.verifyMiniAppSession(signedCfg, 'pub_1', 'app_ali_1', 'code_xyz');
  assert.equal(vRes.signature, 'sig_rsa2_app_ali_1|code_xyz');
  assert.equal(verifyBodies[1].body.signature, 'sig_rsa2_app_ali_1|code_xyz');

  // 4. Canonical 5 clickNavigationMode enums + VAST consent + HTTPS enforcement + 426 auto-fetch retry
  const baseDec = {
    clickId: 'clk_1',
    clickRedirectUrl: 'https://ads.example/v1/click?rid=r1',
    resolvedLandingUrl: 'https://adv.example/landing'
  };
  assert.equal(aliSdk.resolveDualTrackClick(Object.assign({}, baseDec, { clickNavigationMode: 'redirect_only' })).mode, 'redirect');
  assert.equal(aliSdk.resolveDualTrackClick(Object.assign({}, baseDec, { clickNavigationMode: 'force_302_redirect' })).mode, 'redirect');
  assert.equal(aliSdk.resolveDualTrackClick(Object.assign({}, baseDec, { clickNavigationMode: 'direct_with_beacon' })).mode, 'direct_async');
  assert.equal(aliSdk.resolveDualTrackClick(Object.assign({}, baseDec, { clickNavigationMode: 'direct_resolved_url' })).mode, 'direct_async');
  assert.equal(aliSdk.resolveDualTrackClick(Object.assign({}, baseDec, { clickNavigationMode: 'dual_track_auto' })).mode, 'redirect');

  const vastUrl = aliSdk.buildVastUrl({ endpoint: 'https://ads.example' }, {
    siteId: 's1', zoneId: 'z1', consent: { region: 'GDPR', tcf: 'CP123', gpp: 'DBABLA', withdrawn: true, denied: true }
  });
  assert.match(vastUrl, /tcf=CP123/);
  assert.match(vastUrl, /gpp=DBABLA/);
  assert.match(vastUrl, /consent_withdrawn=1/);
  assert.match(vastUrl, /consent_denied=1/);

  await assert.rejects(() => aliSdk.requestAd({ endpoint: 'http://insecure.example', request: async () => ({ status: 200, body: '{}' }) }, { siteId: 's1', zoneId: 'z1' }), /HTTPS required/);

  // 426 auto-fetch + single encrypted retry on /v1/reservations/release
  const encSeen = [];
  let releaseCalls = 0;
  const encCfg = {
    endpoint: 'https://ads.example',
    cryptoHook: {
      verifyManifest: () => true,
      sealRequest: async ({ plaintext, config }) => ({ envelope: { v: 1, kid: config.active_kid, ct: plaintext }, session: {} }),
      openResponse: async ({ envelope }) => envelope.ct
    },
    request: async (opts) => {
      encSeen.push(opts);
      if (opts.url.endsWith('/v1/sdk/config')) {
        return { status: 200, body: { app_crypto: { version: 1, active_kid: 'k1', mode: 'strict', keys: [{ kid: 'k1', alg: 'P256-HKDF-SHA256-AES256GCM', pub: 'abc' }] } } };
      }
      if (opts.url.endsWith('/v1/reservations/release')) {
        releaseCalls++;
        if (releaseCalls === 1) return { status: 426, body: '{"error":"encryption_required"}' };
        return { status: 200, body: '{"ok":true}' };
      }
      return { status: 200, body: '{"ok":true}' };
    }
  };
  const relRes = await aliSdk.releaseReservation(encCfg, { trackers: { impression: 'https://ads.example/i?rid=r426&exp=9&sig=s' } }, 'no_render');
  assert.equal(relRes.status, 200);
  assert.equal(releaseCalls, 2);
  assert.equal(encSeen[2].headers['Content-Type'], 'application/vnd.adsos.enc.v1+json');
});
