// Inlined in the public build only. Keep initialization and named clicks aligned
// with SiteHead.astro and ClickAnalytics.astro in eeshans-portfolio.
;(() => {
  const { phKey, phHost, phUiHost, phAllowedHosts } = document.currentScript.dataset
  const allowed = phAllowedHosts.split(',').map((host) => host.trim().toLowerCase())
  if (!allowed.includes(location.hostname.toLowerCase())) return

  // Portfolio PostHog loader. Queue events while the proxy serves the SDK.
  // prettier-ignore
  !function(t,e){var o,n,p,r;e.__SV||(window.posthog=e,e._i=[],e.init=function(i,s,a){function g(t,e){var o=e.split(".");2==o.length&&(t=t[o[0]],e=o[1]),t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}}(p=t.createElement("script")).type="text/javascript",p.async=!0,p.src=s.api_host.replace(/\/$/, "")+"/static/array.js",(r=t.getElementsByTagName("script")[0]).parentNode.insertBefore(p,r);var u=e;for(void 0!==a?u=e[a]=[]:a="posthog",u.people=u.people||[],u.toString=function(t){var e="posthog";return"posthog"!==a&&(e+="."+a),t||(e+=" (stub)"),e},u.people.toString=function(){return u.toString(1)+".people (stub)"},o="capture identify alias people.set people.set_once set_config register register_once unregister opt_out_capturing has_opted_out_capturing opt_in_capturing reset isFeatureEnabled onFeatureFlags getFeatureFlag getFeatureFlagPayload reloadFeatureFlags group updateEarlyAccessFeatureEnrollment getEarlyAccessFeatures getActiveMatchingSurveys onSessionId".split(" "),n=0;n<o.length;n++)g(u,o[n]);e._i.push([i,s,a])},e.__SV=1)}(document,window.posthog||[])
  window.posthog.init(phKey, {
    api_host: phHost,
    ui_host: phUiHost,
    person_profiles: 'always',
    capture_pageview: true,
  })

  // Named event capture: any [data-ph-event] click reports to PostHog.
  // send_instantly flushes the event before a same-tab navigation can cancel it.
  document.addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return
    const target = event.target.closest('[data-ph-event]')
    if (!target || !window.posthog) return
    const props = { source_path: window.location.pathname }
    for (const [key, value] of Object.entries(target.dataset)) {
      if (!key.startsWith('ph') || key === 'phEvent' || value === undefined) continue
      props[
        key
          .slice(2)
          .replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)
          .replace(/^_/, '')
      ] = value
    }
    window.posthog.capture(target.dataset.phEvent, props, { send_instantly: true })
  })
})()
