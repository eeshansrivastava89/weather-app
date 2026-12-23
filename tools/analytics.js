// Inlined in the public build only. Keep initialization and named clicks aligned
// with SiteHead.astro and ClickAnalytics.astro in eeshans-portfolio.
;(() => {
  const { phKey, phHost, phUiHost, phAllowedHosts } = document.currentScript.dataset
  const allowed = phAllowedHosts.split(',').map((host) => host.trim().toLowerCase())
  if (!allowed.includes(location.hostname.toLowerCase())) return

  // Portfolio PostHog loader. Queue events while the proxy serves the SDK.
  // prettier-ignore
  !function(t,e){var o,n,p,r;e.__SV||(window.posthog=e,e._i=[],e.init=function(i,s,a){function g(t,e){var o=e.split(".");2==o.length&&(t=t[o[0]],e=o[1]),t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}}(p=t.createElement("script")).type="text/javascript",p.async=!0,p.src=s.api_host.replace(/\/$/, "")+"/static/array.js",(r=t.getElementsByTagName("script")[0]).parentNode.insertBefore(p,r);var u=e;for(void 0!==a?u=e[a]=[]:a="posthog",u.people=u.people||[],u.toString=function(t){var e="posthog";return"posthog"!==a&&(e+="."+a),t||(e+=" (stub)"),e},u.people.toString=function(){return u.toString(1)+".people (stub)"},o="capture identify alias people.set people.set_once set_config register register_once unregister opt_out_capturing has_opted_out_capturing opt_in_capturing reset isFeatureEnabled onFeatureFlags getFeatureFlag getFeatureFlagPayload reloadFeatureFlags group updateEarlyAccessFeatureEnrollment getEarlyAccessFeatures getActiveMatchingSurveys onSessionId".split(" "),n=0;n<o.length;n++)g(u,o[n]);e._i.push([i,s,a])},e.__SV=1)}(document,window.posthog||[])
  // The proxy and project match the portfolio. The clock accepts only
  // fixed event names and categories. SDK URL and person fields can contain
  // search parameters even when a DOM element is excluded from autocapture.
  const loading = {
    history: ['short', 'comparable', 'full'],
    load: ['under_1s', '1_3s', '3_10s', 'over_10s'],
  }
  const signals = ['snow', 'ridge', 'temperature', 'precip', 'visibility', 'green', 'daylight']
  const inputs = ['suggestion', 'recent', 'search', 'zip']
  const card = { orientation: ['portrait', 'landscape'], kind: ['none', ...signals] }
  const entries = ['clock', 'link', 'history']
  const handoff = { ...card, entry: entries, method: ['native', 'copy'] }
  const events = {
    $pageview: {},
    nav_clicked: { target: ['portfolio'], placement: ['header', 'footer'], source_path: ['/'] },
    clock_ready: loading,
    location_explored: { ...loading, input: inputs, transfer: ['other', 'none'] },
    history_loaded: { ...loading, landscape: ['complete', 'partial'] },
    date_examined: { input: ['dial', 'step', 'keyboard', 'pause'] },
    season_compared: { separation: ['90_179', '180_plus'] },
    place_compared: {},
    search_started: {},
    place_resumed: {},
    story_opened: {
      kind: signals,
      tier: ['event', 'comparison'],
      input: ['marker', 'pause'],
    },
    story_dismissed: { input: ['close', 'marker', 'escape', 'outside'], mode: ['replay', 'held'] },
    story_transferred: {},
    replay_started: {},
    methods_opened: {},
    print_viewed: {},
    postcard_created: { ...card, entry: ['clock'] },
    postcard_download_requested: { ...card, entry: entries },
    postcard_share_requested: handoff,
    postcard_shared: handoff,
    postcard_received: card,
    postcard_to_clock: card,
    postcard_city_explored: { ...card, input: inputs },
    postcard_reshared: { ...handoff, entry: ['clock'] },
    export_requested: { format: ['png', 'scene'] },
    experience_error: { category: ['search', 'no_match', 'weather', 'limit', 'history', 'export'] },
  }
  // The only free-varying postcard values allowed through both filters are
  // random v4 UUIDs. Never forward the URL, its fragment, or arbitrary text.
  const shareId = (id) =>
    typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)
  function categories(name, props) {
    if (!Object.hasOwn(events, name)) return null
    const safe = {}
    for (const [key, values] of Object.entries(events[name])) {
      if (!values.includes(props?.[key])) return null
      safe[key] = props[key]
    }
    if (name.startsWith('postcard_')) {
      if (!['postcard_created', 'postcard_download_requested'].includes(name)) {
        if (!shareId(props.share_id)) return null
        safe.share_id = props.share_id
      }
      if (safe.entry && (props.parent_share_id !== undefined || name === 'postcard_reshared')) {
        if (
          !shareId(props.parent_share_id) ||
          props.parent_share_id === safe.share_id ||
          !['same', 'other'].includes(props.relation)
        )
          return null
        safe.parent_share_id = props.parent_share_id
        safe.relation = props.relation
      }
    }
    return safe
  }
  function beforeSend(event) {
    const { event: name, properties: props, uuid, timestamp } = event
    const safe = categories(name, props)
    if (!safe) return null
    // Retain SDK transport, anonymous visitor and session fields. Drop
    // arbitrary super properties, campaign data, referrers and nested sets.
    for (const key of [
      'token',
      'distinct_id',
      '$device_id',
      '$session_id',
      '$window_id',
      '$lib',
      '$lib_version',
      '$is_identified',
      '$process_person_profile',
      '$insert_id',
    ]) {
      const value = props?.[key]
      if (['boolean', 'string', 'number'].includes(typeof value)) safe[key] = value
    }
    safe.$current_url = 'https://weather.eeshans.com/'
    safe.$host = 'weather.eeshans.com'
    safe.$pathname = '/'
    safe.$geoip_disable = true
    safe.renderer = 'scene_v1'
    safe.layout = window.innerWidth <= 760 ? 'compact' : 'wide'
    return { event: name, properties: safe, uuid, timestamp }
  }
  window.posthog.init(phKey, {
    api_host: phHost,
    ui_host: phUiHost,
    person_profiles: 'always',
    capture_pageview: true,
    capture_pageleave: false,
    autocapture: false,
    rageclick: false,
    capture_performance: false,
    disable_session_recording: true,
    disable_surveys: true,
    disable_external_dependency_loading: true,
    advanced_disable_flags: true,
    save_campaign_params: false,
    save_referrer: false,
    before_send: beforeSend,
  })

  window.weatherCapture = (name, props, options) => {
    const safe = categories(name, props)
    if (safe) window.posthog.capture(name, safe, options)
  }
  document.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return
    const target = event.target.closest('[data-ph-event]')
    if (target?.dataset.phEvent !== 'nav_clicked') return
    window.weatherCapture(
      'nav_clicked',
      {
        source_path: '/',
        target: target.dataset.phTarget,
        placement: target.dataset.phPlacement,
      },
      { send_instantly: true },
    )
  })
})()
