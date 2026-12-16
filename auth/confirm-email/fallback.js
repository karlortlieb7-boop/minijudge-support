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
  let previousAttemptWasUncertain = false;

  function isSupportedConfirmationType(type) {
    return type === "email" || type === "signup" || type === "email_change";
  }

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
    status.textContent = "Supabase could not verify this confirmation link.";
    detail.textContent = "Return to MiniJudge. If your email is still unconfirmed, request a new confirmation link from the same account.";
    retry.hidden = true;
    tokenHash = null;
    verificationType = null;
  }

  function showExpiredOrPossiblyCompleted() {
    if (previousAttemptWasUncertain) {
      title.textContent = "Check MiniJudge to continue";
      status.textContent = "The confirmation may have completed before the connection was interrupted.";
      detail.textContent = "Return to MiniJudge and check the same account before requesting another link.";
    } else {
      title.textContent = "This confirmation link has expired or was already used";
      status.textContent = "Request a fresh link from the same MiniJudge account to continue.";
      detail.textContent = "Your existing account and its data have not been replaced.";
    }
    retry.hidden = true;
    tokenHash = null;
    verificationType = null;
  }

  function showTemporaryFailure() {
    title.textContent = "We could not complete email confirmation";
    status.textContent = "Check your connection and try confirmation again.";
    detail.textContent = "MiniJudge will verify the same account before finishing setup.";
    const canRetry = Boolean(tokenHash) && requestAttempts < 3;
    retry.hidden = !canRetry;
    retry.disabled = !canRetry;
  }

  async function confirmEmail() {
    if (!tokenHash || !isSupportedConfirmationType(verificationType)) {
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
    detail.textContent = verificationType === "email_change"
      ? "This updates the email on the account that requested the change. Your account history and subscription ownership stay with that account."
      : "This confirms the email for the account that requested it. Your account history and subscription ownership stay with that account.";

    try {
      controller = new AbortController();
      timeoutId = setTimeout(() => controller.abort(), 15000);
      const response = await fetch(`${SUPABASE_URL}/auth/v1/verify`, {
        method: "POST",
        headers: {
          "apikey": SUPABASE_PUBLISHABLE_KEY,
          "content-type": "application/json"
        },
        body: JSON.stringify({ token_hash: tokenHash, type: verificationType }),
        cache: "no-store",
        credentials: "omit",
        mode: "cors",
        redirect: "error",
        referrerPolicy: "no-referrer",
        signal: controller.signal
      });
      if (!response.ok) {
        const failure = await response.json().catch(() => null);
        const code = typeof failure?.code === "string" ? failure.code.toLowerCase() : "";
        const message = typeof failure?.msg === "string" ? failure.msg : typeof failure?.message === "string" ? failure.message : "";
        const definitiveInvalid = code === "otp_expired" || code === "otp_disabled" || code === "invalid_otp" ||
          (response.status === 400 && /token has expired or is invalid|otp has expired|token.*expired/i.test(message));
        if (definitiveInvalid) {
          showExpiredOrPossiblyCompleted();
        } else {
          showTemporaryFailure();
        }
        return;
      }
      const result = await response.json();
      const verified = Boolean(result && result.user && typeof result.user.id === "string" && result.user.id.length > 0);
      const confirmedType = verificationType;
      // Do not retain the returned session or expose any identity in this page.
      if (result) {
        result.access_token = undefined;
        result.refresh_token = undefined;
        result.user = undefined;
      }
      tokenHash = null;
      verificationType = null;
      if (!verified) {
        title.textContent = "Check MiniJudge to continue";
        status.textContent = "The confirmation request completed, but its status could not be read.";
        detail.textContent = "Return to MiniJudge and check the same account before requesting another link.";
        retry.hidden = true;
        return;
      }
      title.textContent = "Email confirmed";
      status.textContent = confirmedType === "email_change"
        ? "Your new email address is confirmed on the same MiniJudge account."
        : "Your email is confirmed for the MiniJudge account that requested it.";
      detail.textContent = "Open MiniJudge to continue. Your miniature history and subscription ownership remain attached to this account.";
      retry.hidden = true;
    } catch (_) {
      // Do not log request errors, response bodies, tokens, or session values.
      previousAttemptWasUncertain = true;
      showTemporaryFailure();
    } finally {
      if (timeoutId !== null) clearTimeout(timeoutId);
      requestInFlight = false;
    }
  }

  retry.addEventListener("click", confirmEmail);
  readAndRemoveCredentials();
  confirmEmail();
})();
