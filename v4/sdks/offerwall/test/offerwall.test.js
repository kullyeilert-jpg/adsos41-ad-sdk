'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const {
  AdsosOfferwallClient,
  buildOfferwallAdRequest,
  resolveOfferwallStyleTokens,
  renderOfferwallHtml,
  mountOfferwall
} = require('../index.js');

test('Offerwall renderOfferwallHtml renders commercial task hall with light/dark L1 tokens and XSS sanitization', () => {
  const offers = [
    {
      id: 'ow_1',
      taskId: 'task_1',
      brandName: 'NovaBank',
      title: 'Open Checking & Deposit $10',
      subtitle: 'Fast 2-minute signup with instant verification',
      rewardAmount: 500,
      currency: 'Coins',
      steps: ['1. Install App', '2. Verify Email', 'Instant Credit'],
      status: 'available',
      landingUrl: 'https://partner.example/novabank',
      compliance: { ad_label_text: 'Sponsored', why_this_ad_url: 'https://ads.example/why' }
    },
    {
      id: 'ow_2',
      taskId: 'task_2',
      brandName: 'SkyQuest',
      title: 'Reach Level 5 in SkyQuest',
      subtitle: 'Play tutorial and unlock chapter 2',
      rewardAmount: 1.5,
      currency: 'USD',
      steps: ['1. Download Game', '2. Reach Lv.5'],
      status: 'in_progress',
      landingUrl: 'javascript:alert(1)'
    },
    {
      id: 'ow_3',
      taskId: 'task_3',
      brandName: 'CloudVPN <script>evil()</script>',
      title: 'Start Free 7-Day Trial',
      subtitle: 'Cancel anytime in one tap',
      rewardAmount: 250,
      currency: 'Coins',
      status: 'claimed'
    }
  ];

  const lightHtml = renderOfferwallHtml(offers, {
    balance: 1250,
    currency: 'Coins',
    theme: 'light',
    style: {
      tokens: {
        cta_bg: '#1e40af',
        bg_color: 'url(javascript:alert(1))'
      }
    }
  });

  assert.match(lightHtml, /data-adsos-offerwall="1"/);
  assert.match(lightHtml, /data-adsos-theme="light"/);
  assert.match(lightHtml, /1,250 Coins/);
  assert.match(lightHtml, /\+500 Coins/);
  assert.match(lightHtml, /\+\$1\.50/);
  assert.match(lightHtml, /Claimed ✓/);
  assert.match(lightHtml, /Claim Reward/);
  assert.match(lightHtml, /Sponsored · ⓘ/);
  assert.match(lightHtml, /#1e40af/);
  assert.ok(!lightHtml.includes('<script>evil()</script>'), 'raw script must be HTML-escaped');
  assert.ok(!lightHtml.includes('javascript:alert(1)'), 'unsafe URLs/tokens must be stripped');

  // WCAG auto-contrast: light pastel CTA background MUST flip ctaText to dark #0f172a (>=4.5:1)
  const pastelTokens = resolveOfferwallStyleTokens({ tokens: { cta_bg: '#fef08a' } });
  assert.equal(pastelTokens.ctaText, '#0f172a', 'light cta_bg must auto-pick high-contrast dark text');

  const darkTokens = resolveOfferwallStyleTokens({ tokens: { theme: 'dark', cta_bg: '#2563eb' } });
  assert.equal(darkTokens.theme, 'dark');
  assert.equal(darkTokens.ctaBg, '#2563eb');
  assert.equal(darkTokens.bgColor, '#0b1120');

  const darkHtml = renderOfferwallHtml(offers, { theme: 'dark', balance: 500 });
  assert.match(darkHtml, /data-adsos-theme="dark"/);
  assert.match(darkHtml, /#0b1120/);
});

test('Offerwall mountOfferwall wires requestOffer, startOffer, submitTaskCallback, balance update, and reportAd', async () => {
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
            campaignId: 'cmp_ow_1',
            creativeId: 'cr_ow_1',
            title: 'Try Pulse Fitness',
            body: 'Complete your first 5-minute workout',
            rewardAmount: 300,
            currency: 'Coins',
            payoutMicros: 300000,
            landingUrl: 'https://partner.example/pulse',
            style: { tokens: { theme: 'dark', cta_bg: '#1d4ed8' } }
          }
        }));
        return;
      }
      if (req.url === '/v1/offerwall/callback') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          event_id: 'ev_ow_srv_1',
          task_id: body.task_id,
          user_id: body.user_id
        }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
  });

  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const port = srv.address().port;
    const client = new AdsosOfferwallClient(`http://127.0.0.1:${port}`, 'br_ow');
    const container = { innerHTML: '' };
    const opened = [];
    const claimed = [];

    const ctrl = mountOfferwall(container, client, {
      siteId: 's_ow',
      zoneId: 'z_ow',
      publisherId: 'pub_ow',
      userId: 'usr_42',
      balance: 100,
      currency: 'Coins',
      autoLoad: false,
      onOpenOffer: (offer) => opened.push(offer.landingUrl),
      onOfferClaimed: (offer) => claimed.push(offer.id)
    });

    await ctrl.refresh();
    assert.equal(seen[0].url, '/v1/ad/request');
    assert.equal(seen[0].brand, 'br_ow');
    assert.equal(ctrl.getState().offers.length, 1);
    assert.match(container.innerHTML, /Try Pulse Fitness/);
    assert.match(container.innerHTML, /data-adsos-theme="dark"/);

    const offerId = ctrl.getState().offers[0].id;
    ctrl.startOffer(offerId);
    assert.equal(opened[0], 'https://partner.example/pulse');
    assert.equal(ctrl.getState().offers[0].status, 'in_progress');

    const res = await ctrl.completeOffer(offerId, { nonce: 'n_1', signature: 'sig_1' });
    assert.equal(res.callbackResp.status, 200);
    assert.equal(ctrl.getState().offers[0].status, 'claimed');
    assert.equal(ctrl.getState().balance, 400);
    assert.equal(claimed.length, 1);
    assert.ok(seen.some((s) => s.url === '/v1/offerwall/callback' && s.body.user_id === 'usr_42'));
    assert.match(container.innerHTML, /400 Coins/);

    const fb = await ctrl.reportOffer(offerId, 'misleading', 'report');
    assert.equal(fb.status, 200);
    assert.ok(seen.some((s) => s.url === '/v1/public/ad-feedback' && s.body.reason_code === 'misleading'));

    const reqPayload = buildOfferwallAdRequest({ siteId: 's_ow', zoneId: 'z_ow', brandId: 'br_ow' });
    assert.equal(reqPayload.presentation, 'rewarded_card');
    assert.equal(reqPayload.brand_id, 'br_ow');
  } finally {
    srv.close();
  }
});


test('Offerwall Wave 2 Lane J: zoneControls theme/colors/radius, rewardPolicy (+500 Gems), promoCode pill, and hideAfterClickSec', () => {
  const { resolveZoneControls, isOfferHidden, clearHiddenOffers } = require('../index.js');
  clearHiddenOffers();

  const zc = resolveZoneControls({
    themeMode: 'custom',
    bgColor: '#ecfdf5',
    textColor: '#064e3b',
    accentColor: '#059669',
    borderRadiusPx: 18,
    closeDelaySec: 3,
    videoStartMuted: true,
    appNativeRequireViewport1px: true
  });
  assert.equal(zc.accentColor, '#059669');
  assert.equal(zc.borderRadiusPx, 18);
  assert.equal(zc.closeDelaySec, 3);
  assert.equal(zc.videoStartMuted, true);
  assert.equal(zc.appNativeRequireViewport1px, true);

  const offer = {
    id: 'ow_lane_j',
    campaignId: 'cmp_gems',
    brandName: 'GemRealm',
    title: 'Unlock Starter Pack',
    rewardPolicy: { rewardItem: 'Gems', rewardAmount: 500 },
    promoCode: 'GEMS500',
    hideAfterClickSec: 60,
    zoneControls: { themeMode: 'custom', accentColor: '#059669', borderRadiusPx: 18 }
  };

  const html = renderOfferwallHtml([offer], { balance: 100, currency: 'Gems' });
  assert.match(html, /\+500 Gems/);
  assert.match(html, /data-adsos-promo-code="GEMS500"/);
  assert.match(html, /Code: GEMS500/);
  assert.match(html, /#059669/);
  assert.match(html, /18px/);

  const container = { innerHTML: '' };
  const ctrl = mountOfferwall(container, null, { offers: [offer], autoLoad: false });
  assert.match(container.innerHTML, /Unlock Starter Pack/);
  ctrl.startOffer('ow_lane_j');
  assert.equal(isOfferHidden(offer), true);
  assert.ok(!container.innerHTML.includes('Unlock Starter Pack'), 'clicked offer with hideAfterClickSec must hide');
  clearHiddenOffers();
});

test('Offerwall Wave 15: captures server-signed task_start_token at task start and forwards it on completion/reward callback', async () => {
  const { clearClaimedOffers } = require('../index.js');
  clearClaimedOffers();
  const seen = [];
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      seen.push({ url: req.url, body });
      if (req.url === '/v1/ad/request') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          decision: {
            requestId: body.requestId,
            taskId: 'task_tok_1',
            campaignId: 'cmp_tok_1',
            creativeId: 'cr_tok_1',
            title: 'Verified Offer With Start Token',
            rewardAmount: 200,
            currency: 'Coins',
            payoutMicros: 200000,
            task_start_token: 'v4owt_example_srv_signed_ad_req',
            landingUrl: 'https://partner.example/verified',
          },
        }));
        return;
      }
      if (req.url === '/v1/offerwall/task-start') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          task_start_token: 'v4owt_example_srv_signed_start_ep',
        }));
        return;
      }
      if (req.url === '/v1/offerwall/callback') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          event_id: 'ev_ow_tok_' + body.task_id,
          task_id: body.task_id,
          user_id: body.user_id,
        }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });

  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const port = srv.address().port;
    const client = new AdsosOfferwallClient(`http://127.0.0.1:${port}`, 'br_ow_tok');
    const container = { innerHTML: '' };

    // Case 1: task_start_token delivered on /v1/ad/request decision, preserved across refresh(), forwarded to /v1/offerwall/callback
    const ctrl = mountOfferwall(container, client, {
      siteId: 's_ow',
      zoneId: 'z_ow',
      publisherId: 'pub_ow',
      userId: 'usr_tok_1',
      autoLoad: false,
      onOpenOffer: () => {},
    });
    await ctrl.refresh();
    const offer1 = ctrl.getState().offers[0];
    assert.equal(offer1.taskStartToken, 'v4owt_example_srv_signed_ad_req');
    ctrl.startOffer(offer1.id);
    const done1 = await ctrl.completeOffer(offer1.id, { nonce: 'n_tok_1', signature: 'sig_tok_1' });
    assert.equal(done1.ok, true);
    const cb1 = seen.find((s) => s.url === '/v1/offerwall/callback' && s.body.task_id === 'task_tok_1');
    assert.ok(cb1);
    assert.equal(cb1.body.task_start_token, 'v4owt_example_srv_signed_ad_req');

    // Case 2: beginOffer() calls /v1/offerwall/task-start to obtain server-signed task_start_token when not pre-populated
    const ctrl2 = mountOfferwall({ innerHTML: '' }, client, {
      siteId: 's_ow',
      zoneId: 'z_ow',
      publisherId: 'pub_ow',
      userId: 'usr_tok_2',
      autoLoad: false,
      offers: [
        {
          id: 'ow_start_2',
          taskId: 'task_tok_2',
          campaignId: 'cmp_tok_2',
          title: 'Two-Step Server Start Task',
          rewardAmount: 150,
          currency: 'Coins',
          payoutMicros: 150000,
        },
      ],
      onOpenOffer: () => {},
    });
    const started = await ctrl2.beginOffer('ow_start_2');
    assert.equal(started.taskStartToken, 'v4owt_example_srv_signed_start_ep');
    const done2 = await ctrl2.completeOffer('ow_start_2', { nonce: 'n_tok_2', signature: 'sig_tok_2' });
    assert.equal(done2.ok, true);
    const cb2 = seen.find((s) => s.url === '/v1/offerwall/callback' && s.body.task_id === 'task_tok_2');
    assert.ok(cb2);
    assert.equal(cb2.body.task_start_token, 'v4owt_example_srv_signed_start_ep');
  } finally {
    clearClaimedOffers();
    srv.close();
  }
});

test('Offerwall R3-05: rewardProxyUrl/onRewardCallback host S2S proxy, DOM beginOffer wiring, impression/click/release beacons, and cross-session replay dedup (zero double-credit)', async () => {
  const { clearClaimedOffers } = require('../index.js');
  clearClaimedOffers();
  const seen = [];
  let proxyHits = 0;
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      seen.push({ url: req.url, body });
      if (req.url === '/v1/ad/request') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          decision: {
            requestId: body.requestId,
            taskId: 'task_r3_1',
            campaignId: 'cmp_r3_1',
            title: 'Proxy Signed Offer',
            rewardAmount: 250,
            currency: 'Coins',
            payoutMicros: 250000,
            clickId: 'clk_r3_1',
            clickNavigationMode: 'direct_with_beacon',
            clickRedirectUrl: 'https://ads.example/v1/click?rid=' + body.requestId,
            resolvedLandingUrl: 'https://partner.example/r3',
            trackers: {
              impression: `https://ads.example/v1/imp?rid=${body.requestId}&exp=1999999999&sig=imp_r3`,
              viewability: `https://ads.example/v1/view?rid=${body.requestId}&exp=1999999999&sig=view_r3`,
              click: `https://ads.example/v1/click?rid=${body.requestId}&exp=1999999999&sig=clk_r3`
            }
          }
        }));
        return;
      }
      if (req.url === '/v1/offerwall/task-start') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, task_start_token: 'v4owt_example_dom_start_1' }));
        return;
      }
      if (req.url === '/host-s2s-proxy/reward') {
        proxyHits++;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        // Second session returns replay: true -> MUST NOT credit balance!
        if (proxyHits === 2) {
          res.end(JSON.stringify({ ok: true, replay: true, event_id: 'ev_proxy_1', task_id: body.task_id, user_id: body.user_id }));
          return;
        }
        res.end(JSON.stringify({ ok: true, replay: false, event_id: 'ev_proxy_1', task_id: body.task_id, user_id: body.user_id }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
  });

  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const port = srv.address().port;
    const client = new AdsosOfferwallClient(`http://127.0.0.1:${port}`, 'br_ow_r3', {
      rewardProxyUrl: `http://127.0.0.1:${port}/host-s2s-proxy/reward`
    });
    const listeners = {};
    const container = {
      innerHTML: '',
      addEventListener(ev, fn) { listeners[ev] = fn; },
      removeEventListener(ev) { delete listeners[ev]; }
    };
    const ctrl = mountOfferwall(container, client, {
      siteId: 's_r3',
      zoneId: 'z_r3',
      publisherId: 'pub_r3',
      userId: 'usr_r3',
      balance: 100,
      currency: 'Coins',
      autoLoad: false,
      onOpenOffer: () => {}
    });

    await ctrl.refresh();
    await new Promise((r) => setTimeout(r, 30));
    assert.ok(seen.some((s) => s.url === '/v1/events/batch' && s.body.events[0].event_type === 'impression'), 'impression beacon must be emitted');

    const offerId = ctrl.getState().offers[0].id;
    // Simulate DOM CTA click -> must invoke beginOffer (calling /v1/offerwall/task-start + emitting click beacon)
    listeners.click({
      target: {
        closest(sel) {
          if (sel === '[data-adsos-ow-cta]') {
            return { getAttribute: (name) => (name === 'data-adsos-ow-cta' ? offerId : null) };
          }
          return null;
        }
      }
    });
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(seen.some((s) => s.url === '/v1/offerwall/task-start'), 'DOM click must invoke beginOffer -> /v1/offerwall/task-start');
    assert.ok(seen.some((s) => s.url === '/v1/events/batch' && s.body.events[0].event_type === 'click'), 'DOM start must emit click beacon');
    assert.equal(ctrl.getState().offers[0].taskStartToken, 'v4owt_example_dom_start_1');

    // Complete offer via host S2S proxy (first time -> credits +250 => 350)
    const first = await ctrl.completeOffer(offerId);
    assert.equal(first.ok, true);
    assert.equal(ctrl.getState().balance, 350);
    assert.ok(seen.some((s) => s.url === '/host-s2s-proxy/reward'));
    assert.ok(!seen.some((s) => s.url === '/v1/offerwall/callback'), 'must route through host rewardProxyUrl, not direct browser S2S callback');

    // Cross-session replay (after clearClaimedOffers simulates page reload) -> server returns body.replay === true -> MUST NOT double-credit balance!
    clearClaimedOffers();
    let reloadClaimedCallbacks = 0;
    const ctrlReload = mountOfferwall({ innerHTML: '' }, client, {
      siteId: 's_r3',
      zoneId: 'z_r3',
      publisherId: 'pub_r3',
      userId: 'usr_r3',
      balance: 350,
      currency: 'Coins',
      autoLoad: false,
      onOfferClaimed: () => { reloadClaimedCallbacks++; },
      offers: [Object.assign({}, ctrl.getState().offers[0], { status: 'in_progress' })]
    });
    const replayRes = await ctrlReload.completeOffer(offerId);
    assert.equal(replayRes.replay, true);
    assert.equal(reloadClaimedCallbacks, 0, 'cross-session replay MUST NOT invoke onOfferClaimed');
    assert.equal(ctrlReload.getState().balance, 350, 'cross-session replay MUST NEVER double-credit balance');

    // Canonical Go clickNavigationMode enum (force_302_redirect navigates to clickRedirectUrl without duplicate async click)
    const openedRedirect = [];
    const ctrlRedir = mountOfferwall({ innerHTML: '' }, client, {
      autoLoad: false,
      onOpenOffer: (_offer, url) => openedRedirect.push(url),
      offers: [{
        id: 'ow_redir_1',
        taskId: 't_redir_1',
        title: 'Redirect Offer',
        rewardAmount: 50,
        clickId: 'clk_red',
        clickNavigationMode: 'force_302_redirect',
        clickRedirectUrl: 'https://ads.example/v1/click?rid=r_red',
        resolvedLandingUrl: 'https://adv.example/l'
      }]
    });
    ctrlRedir.startOffer('ow_redir_1');
    assert.equal(openedRedirect[0], 'https://ads.example/v1/click?rid=r_red');

    // HTTPS enforcement
    assert.throws(() => new AdsosOfferwallClient('http://insecure.example'), /requires https:\/\//);
    ctrl.destroy();
  } finally {
    clearClaimedOffers();
    srv.close();
  }
});

test('Offerwall AdsosOfferwallClient.reportAd and submitCmpReceipt accept userId fallback when userKey is omitted', async () => {
  const seen = [];
  const srv = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      seen.push({ url: req.url, body: raw ? JSON.parse(raw) : {} });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
    });
  });

  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    const port = srv.address().port;
    const client = new AdsosOfferwallClient(`http://127.0.0.1:${port}`, 'br_ow_uid', { allowInsecureHttp: true });

    await client.reportAd({
      requestId: 'ow_req_1',
      campaignId: 'cmp_ow_uid',
      action: 'mute',
      reasonCode: 'irrelevant',
      userId: 'ow_user_from_userid'
    });
    await client.submitCmpReceipt({
      receiptId: 'rcpt_1',
      siteId: 's_ow',
      zoneId: 'z_ow',
      userId: 'ow_user_from_userid'
    });
    await client.reportAd({
      requestId: 'ow_req_2',
      campaignId: 'cmp_ow_uid',
      userKey: 'explicit_user_key',
      userId: 'ignored_user_id'
    });

    assert.equal(seen[0].url, '/v1/public/ad-feedback');
    assert.equal(seen[0].body.user_key, 'ow_user_from_userid');
    assert.equal(seen[1].url, '/v1/public/cmp/receipt');
    assert.equal(seen[1].body.user_key, 'ow_user_from_userid');
    assert.equal(seen[2].url, '/v1/public/ad-feedback');
    assert.equal(seen[2].body.user_key, 'explicit_user_key');
  } finally {
    srv.close();
  }
});
