// Show a failed reminder opt-in once on the sign-in destination.
try {
  const message = document.getElementById('consent-error');
  if (message && sessionStorage.getItem('gb.consent-error') === '1') {
    message.hidden = false;
    sessionStorage.removeItem('gb.consent-error');
  }
} catch { /* storage unavailable */ }
