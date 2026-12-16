(() => {
  "use strict";

  const SUPABASE_URL = 'https://ovlwupsqzyjeoqxdjfvh.supabase.co';
  const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_sjLGfuNee3ggYd1oG6hf-g_CDZcmqsi';
  const title = document.getElementById("title");
  const status = document.getElementById("status");
  const detail = document.getElementById("detail");
  const retry = document.getElementById("retry");

  let tokenHash = null;
  let verificationType = null;
  let requestInFlight = false;
  let requestAttempts = 0;

  function readAndRemoveCredentials() {
    const query = new URLSearchParams(window.location.search);
    const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    tokenHash = query.get("token_hash") || fragment.get("token_hash");
    verificationType = query.get("type") || fragment.get("type");

    // Remove one-time confirmation material before making any network request.
    try {
      window.history.replaceState(null, document.title, window.location.pathname);
    } catch (_) {
      // The no-referrer policy still prevents sending the address to Supabase.
    }
  }

  function showUnavailable() {
    title.textContent = "This confirmation link cannot be used";
    status.textContent = "The link may have expired or already been used.";
    detail.textContent = "Return to MiniJudge. If your email is still unconfirmed, request a new confirmation link from the same account.";
    retry.hidden = true;
    tokenHash = null;
  }

  async function confirmEmail() {
    if (!tokenHash || verificationType !== "email_change") {
      showUnavailable();
      return;
    }
    if (requestInFlight) return;
    if (requestAttempts >= 3) {
      retry.hidden = true;
      return;
    }
    requestAttempts += 1;
    requestInFlight = true;
    retry.disabled = true;
    let controller = null;
    let timeoutId = null;
    title.textContent = "Confirming your MiniJudge email";
    status.textContent = "Please wait while Supabase verifies your confirmation link.";
    detail.textContent = "This updates the email on the account that requested the change. Your account history and subscription ownership stay with that account.";

    try {
      controller = new AbortController();
      timeoutId = setTimeout(() => controller.abort(), 15000);
      const response = await fetch(`${SUPABASE_URL}/auth/v1/verify`, {
        method: "POST",
        headers: {
          "apikey": SUPABASE_PUBLISHABLE_KEY,
          "content-type": "application/json"
        },
        body: JSON.stringify({ token_hash: tokenHash, type: "email_change" }),
        cache: "no-store",
        credentials: "omit",
        mode: "cors",
        redirect: "error",
        referrerPolicy: "no-referrer",
        signal: controller.signal
      });
      // Keep the token only in memory until the request returns so a network
      // failure can be retried without putting it back in the URL or storage.
      tokenHash = null;
      verificationType = null;
      if (!response.ok) {
        showUnavailable();
        return;
      }
      const result = await response.json();
      const verified = Boolean(result && result.user && typeof result.user.id === "string" && result.user.id.length > 0);
      // Do not retain the returned session or expose any identity in this page.
      if (result) {
        result.access_token = undefined;
        result.refresh_token = undefined;
        result.user = undefined;
      }
      if (!verified) {
        showUnavailable();
        return;
      }
      title.textContent = "Email confirmed";
      status.textContent = "Your new email address is confirmed on the same MiniJudge account.";
      detail.textContent = "Open MiniJudge to continue. Your miniature history and subscription ownership remain attached to this account.";
      retry.hidden = true;
    } catch (_) {
      // Do not log request errors, response bodies, tokens, or session values.
      title.textContent = "We could not complete email confirmation";
      const canRetry = Boolean(tokenHash) && requestAttempts < 3;
      status.textContent = canRetry ? "Check your connection and try again." : "The link may have expired, already been used, or could not be confirmed.";
      detail.textContent = "Return to MiniJudge. If your new email is not confirmed, request a fresh confirmation link from the same account.";
      retry.hidden = !canRetry;
      retry.disabled = !canRetry;
    } finally {
      if (timeoutId !== null) clearTimeout(timeoutId);
      requestInFlight = false;
    }
  }

  retry.addEventListener("click", confirmEmail);
  readAndRemoveCredentials();
  confirmEmail();
})();
