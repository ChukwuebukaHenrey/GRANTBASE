const HEALTH_URL = 'https://grantbase-staging-watchdog.chukwuebukahlove.workers.dev/health';
const LABELS = {
  catalogue: 'Catalogue metadata',
  discover: 'Discover page',
  dispatcher: 'Scheduled jobs',
};
const REASONS = {
  timeout: 'Check timed out',
  network_error: 'Network error',
  redirect: 'Unexpected redirect',
  http_error: 'Unexpected HTTP status',
  invalid_content_type: 'Unexpected response type',
  invalid_body: 'Invalid response',
  body_too_large: 'Response exceeded the size limit',
  heartbeat_unhealthy: 'Dispatcher heartbeat is unhealthy',
  catalogue_empty: 'Catalogue is empty',
  catalogue_future: 'Catalogue build time is in the future',
};

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

function logoUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) {
      return escapeHtml(url.href);
    }
  } catch {
    // The text wordmark works without a separate image.
  }
  return null;
}

function checkDetails(checks) {
  return Object.entries(checks).map(([name, check]) => {
    const reason = check.ok ? 'Passing' : REASONS[check.reason];
    const status = check.httpStatus ? ` (HTTP ${check.httpStatus})` : '';
    return [LABELS[name], `${reason}${status}`];
  });
}

function detailsHtml(details) {
  return details.length ? `<ul style="padding-left:22px;font-size:15px;line-height:1.7">${details.map(([label, value]) => `<li><strong>${escapeHtml(label)}</strong> · ${escapeHtml(value)}</li>`).join('')}</ul>` : '';
}

export function alertEmail(event, snapshot, brandLogo, incident) {
  const heading = {
    degraded: 'Staging needs attention',
    recovered: 'Staging has recovered',
    test: 'Watchdog delivery test',
  }[event];
  const introduction = {
    degraded: 'The watchdog detected a failure in one or more GrantBase staging checks.',
    recovered: 'All GrantBase staging checks are passing again.',
    test: 'This is a one-time delivery test for staging alerts. It does not indicate an outage.',
  }[event];
  const details = event === 'test' ? [] : checkDetails(snapshot.checks);
  const incidentDetails = incident
    ? checkDetails(Object.fromEntries(Object.entries(incident.checks).filter(([, check]) => !check.ok)))
    : [];
  const incidentHeading = incident ? `Earlier failures at ${incident.checkedAt} (UTC)` : '';
  const image = logoUrl(brandLogo);
  const subject = `[GrantBase] ${heading}`;
  return {
    subject,
    textContent: [
      introduction, `Checked at ${snapshot.checkedAt} (UTC)`,
      ...details.map(([label, value]) => `${label} · ${value}`),
      ...(incident ? [incidentHeading, ...incidentDetails.map(([label, value]) => `${label} · ${value}`)] : []),
      `View staging status\n${HEALTH_URL}`,
    ].join('\n'),
    htmlContent: `<!doctype html>
<html lang="en">
<body style="margin:0;background:#f5f3e9;color:#171b18;font-family:Arial,sans-serif">
  <table role="presentation" width="100%" style="background:#f5f3e9">
    <tr><td align="center" style="padding:24px 12px">
      <table role="presentation" width="100%" style="max-width:560px;background:#fff;border:1px solid #dcd8c8;border-radius:12px">
        <tr><td style="padding:28px">
          ${image ? `<img src="${image}" width="128" alt="GrantBase" style="display:block;max-width:128px;height:auto">` : '<strong style="color:#142c25">GrantBase</strong>'}
          <h1 style="font-size:25px;line-height:1.3;margin:20px 0 12px">${escapeHtml(heading)}</h1>
          <p style="font-size:16px;line-height:1.5">${escapeHtml(introduction)}</p>
          <p style="font-size:14px;color:#53635a">Checked at ${escapeHtml(snapshot.checkedAt)} (UTC)</p>
          ${detailsHtml(details)}
          ${incident ? `<p style="font-size:15px">${escapeHtml(incidentHeading)}</p>${detailsHtml(incidentDetails)}` : ''}
          <p style="margin:24px 0 8px"><a href="${HEALTH_URL}" style="display:inline-block;background:#142c25;color:#fff;border-radius:6px;padding:12px 16px;font-weight:bold">View staging status</a></p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`,
  };
}
