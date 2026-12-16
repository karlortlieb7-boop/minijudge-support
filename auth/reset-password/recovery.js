import { createClient } from "@supabase/supabase-js";

const config = globalThis.__MINIJUDGE_RECOVERY_CONFIG__;
if (!config || typeof config.url !== "string" || typeof config.publishableKey !== "string") {
  throw new Error("Password recovery is unavailable.");
}

const pageTitle = document.getElementById("page-title");
const pageStatus = document.getElementById("page-status");
const passwordSection = document.getElementById("password-section");
const retrySection = document.getElementById("retry-section");
const successSection = document.getElementById("success-section");
const retrySessionRow = document.getElementById("retry-session-row");
const passwordForm = document.getElementById("password-form");
const recoveryForm = document.getElementById("recovery-form");
const passwordError = document.getElementById("password-error");
const recoveryError = document.getElementById("recovery-error");
const recoveryStatus = document.getElementById("recovery-status");
const retrySessionButton = document.getElementById("retry-session");
const savePasswordButton = document.getElementById("save-password");
const sendRecoveryButton = document.getElementById("send-recovery");

function createBoundedFetch() {
  return async (input, init = {}) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    const upstreamSignal = init.signal || input?.signal;
    const abortFromUpstream = () => controller.abort();
    if (upstreamSignal) {
      if (upstreamSignal.aborted) controller.abort();
      else upstreamSignal.addEventListener("abort", abortFromUpstream, { once: true });
    }
    try {
      return await fetch(input, {
        ...init,
        cache: "no-store",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
      upstreamSignal?.removeEventListener("abort", abortFromUpstream);
    }
  };
}

const supabase = createClient(config.url, config.publishableKey, {
  auth: {
    autoRefreshToken: false,
    detectSessionInUrl: false,
    persistSession: false,
  },
  global: { fetch: createBoundedFetch() },
});

let pendingTokens = null;
let recoveryAttemptCount = 0;
let currentMode = "initial";
let requestInFlight = false;
let recoverySessionReady = false;

function takeRecoveryMaterial() {
  const query = new URLSearchParams(window.location.search);
  const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const queryError = query.get("error_code") || query.get("error") || "";
  const queryType = query.get("type") || "";
  const material = {
    accessToken: fragment.get("access_token"),
    refreshToken: fragment.get("refresh_token"),
    fragmentType: fragment.get("type"),
    queryType,
    queryError: queryError.toLowerCase().slice(0, 80),
    urlCleaned: false,
  };

  // Remove URL-carried credentials and provider details before any asynchronous work.
  try {
    window.history.replaceState(null, document.title, window.location.pathname);
    material.urlCleaned = true;
  } catch (_) {
    // Do not exchange recovery credentials if they could not be removed from the URL.
  }
  return material;
}

function clearSensitiveMemory() {
  if (pendingTokens) {
    pendingTokens.accessToken = null;
    pendingTokens.refreshToken = null;
  }
  pendingTokens = null;
}

function showRetryLink(message) {
  currentMode = "retry";
  pageTitle.textContent = "Recovery link unavailable";
  pageStatus.textContent = message;
  passwordSection.hidden = true;
  retrySection.hidden = false;
  retrySessionRow.hidden = true;
  document.getElementById("account-email").focus();
}

function showSessionRetry(message) {
  currentMode = "session-retry";
  pageTitle.textContent = "We could not verify this link yet";
  pageStatus.textContent = message;
  passwordSection.hidden = true;
  retrySessionRow.hidden = false;
  retrySessionButton.disabled = recoveryAttemptCount >= 2;
  retrySection.hidden = recoveryAttemptCount < 2;
  if (recoveryAttemptCount >= 2) {
    clearSensitiveMemory();
    recoverySessionReady = false;
    void supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
    pageStatus.textContent = "We could not verify this link. Request a new recovery email to continue.";
    retrySection.hidden = false;
    retrySessionRow.hidden = true;
    document.getElementById("account-email").focus();
  }
}

function showExpiredOrUsed() {
  clearSensitiveMemory();
  recoverySessionReady = false;
  showRetryLink("This recovery link is expired, already used, or incomplete. Request a fresh email to choose a new password.");
}

function isDefinitiveAuthFailure(error) {
  const status = Number(error?.status);
  const code = typeof error?.code === "string" ? error.code.toLowerCase() : "";
  return status === 400 || status === 401 || [
    "otp_expired",
    "otp_disabled",
    "invalid_otp",
    "invalid_grant",
    "refresh_token_not_found",
    "session_not_found",
  ].includes(code);
}

async function establishRecoverySession() {
  if ((!pendingTokens && !recoverySessionReady) || requestInFlight) return;
  requestInFlight = true;
  recoveryAttemptCount += 1;
  retrySessionButton.disabled = true;
  pageTitle.textContent = "Verifying your recovery link";
  pageStatus.textContent = "Please wait while MiniJudge securely checks your link.";
  try {
    if (!recoverySessionReady) {
      const { data, error } = await supabase.auth.setSession({
        access_token: pendingTokens.accessToken,
        refresh_token: pendingTokens.refreshToken,
      });
      if (error) {
        if (isDefinitiveAuthFailure(error)) {
          showExpiredOrUsed();
        } else {
          showSessionRetry("Check your connection and try once more, or request a fresh recovery email.");
        }
        return;
      }
      const session = data?.session;
      if (!session?.access_token || !session?.refresh_token) {
        clearSensitiveMemory();
        showExpiredOrUsed();
        return;
      }
      clearSensitiveMemory();
      recoverySessionReady = true;
    }
    const { data: userResult, error: userError } = await supabase.auth.getUser();
    if (userError || typeof userResult?.user?.id !== "string") {
      if (isDefinitiveAuthFailure(userError)) {
        recoverySessionReady = false;
        await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
        showExpiredOrUsed();
      } else {
        showSessionRetry("Check your connection and try once more, or request a fresh recovery email.");
      }
      return;
    }
    currentMode = "password";
    pageTitle.textContent = "Choose a new password";
    pageStatus.textContent = "Your recovery link is verified. Enter your new password below.";
    retrySection.hidden = true;
    retrySessionRow.hidden = true;
    passwordSection.hidden = false;
    document.getElementById("new-password").focus();
  } catch (_) {
    showSessionRetry("Check your connection and try once more, or request a fresh recovery email.");
  } finally {
    requestInFlight = false;
    retrySessionButton.disabled = recoveryAttemptCount >= 2;
  }
}

async function submitNewPassword(event) {
  event.preventDefault();
  if (currentMode !== "password" || requestInFlight) return;
  const passwordInput = document.getElementById("new-password");
  const confirmInput = document.getElementById("confirm-password");
  passwordError.hidden = true;
  if (!passwordInput.value || !confirmInput.value) {
    passwordError.textContent = "Enter and confirm your new password.";
    passwordError.hidden = false;
    (passwordInput.value ? confirmInput : passwordInput).focus();
    return;
  }
  if (passwordInput.value !== confirmInput.value) {
    passwordError.textContent = "The passwords do not match. Check both fields and try again.";
    passwordError.hidden = false;
    confirmInput.focus();
    return;
  }

  requestInFlight = true;
  savePasswordButton.disabled = true;
  savePasswordButton.textContent = "Updating password…";
  pageStatus.textContent = "Updating your password securely…";
  try {
    const { error } = await supabase.auth.updateUser({ password: passwordInput.value });
    passwordInput.value = "";
    confirmInput.value = "";
    if (error) {
      const errorCode = typeof error.code === "string" ? error.code.toLowerCase() : "";
      const expiredSession = isDefinitiveAuthFailure(error) && !["weak_password", "weak_password_error"].includes(errorCode);
      if (expiredSession) {
        await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
        recoverySessionReady = false;
        showRetryLink("This recovery session is no longer active. Request a fresh recovery email to choose a new password.");
        return;
      }
      passwordError.textContent = error.code === "weak_password"
        ? "Choose a stronger password that meets MiniJudge’s requirements."
        : "We could not update your password. Check your connection and request a fresh recovery email if the link has expired.";
      passwordError.hidden = false;
      pageStatus.textContent = "Your password was not confirmed as updated.";
      return;
    }

    await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
    clearSensitiveMemory();
    recoverySessionReady = false;
    currentMode = "success";
    passwordSection.hidden = true;
    retrySection.hidden = true;
    retrySessionRow.hidden = true;
    successSection.hidden = false;
    pageTitle.textContent = "Password updated";
    pageStatus.textContent = "Your password was changed successfully.";
    document.getElementById("success-heading").focus?.();
  } catch (_) {
    passwordInput.value = "";
    confirmInput.value = "";
    passwordError.textContent = "We could not confirm the password update. Request a fresh recovery email before trying again.";
    passwordError.hidden = false;
    pageStatus.textContent = "The update could not be confirmed.";
  } finally {
    requestInFlight = false;
    savePasswordButton.disabled = false;
    savePasswordButton.textContent = "Save new password";
  }
}

async function requestAnotherRecoveryEmail(event) {
  event.preventDefault();
  if (requestInFlight) return;
  const emailInput = document.getElementById("account-email");
  const email = emailInput.value.trim();
  recoveryError.hidden = true;
  recoveryStatus.hidden = true;
  if (!emailInput.checkValidity() || !email) {
    recoveryError.textContent = "Enter a valid email address.";
    recoveryError.hidden = false;
    emailInput.focus();
    return;
  }

  requestInFlight = true;
  sendRecoveryButton.disabled = true;
  sendRecoveryButton.textContent = "Sending…";
  try {
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: config.redirectTo });
    if (error) {
      recoveryError.textContent = "We could not request a recovery email right now. Wait a moment, check your connection, and try again.";
      recoveryError.hidden = false;
      return;
    }
    recoveryStatus.textContent = "If an account with that address can receive recovery email, a fresh link has been sent.";
    recoveryStatus.hidden = false;
    emailInput.value = "";
    pageStatus.textContent = "Check your inbox for a fresh recovery link.";
  } catch (_) {
    recoveryError.textContent = "We could not request a recovery email right now. Wait a moment, check your connection, and try again.";
    recoveryError.hidden = false;
  } finally {
    requestInFlight = false;
    sendRecoveryButton.disabled = false;
    sendRecoveryButton.textContent = "Send recovery email";
  }
}

passwordForm.addEventListener("submit", submitNewPassword);
recoveryForm.addEventListener("submit", requestAnotherRecoveryEmail);
retrySessionButton.addEventListener("click", establishRecoverySession);

const material = takeRecoveryMaterial();
const expectedType = material.fragmentType || material.queryType;
const validPair = Boolean(material.accessToken && material.refreshToken &&
  material.accessToken.length <= 8192 && material.refreshToken.length <= 2048);
if (material.urlCleaned && validPair && expectedType === "recovery") {
  pendingTokens = {
    accessToken: material.accessToken,
    refreshToken: material.refreshToken,
  };
  material.accessToken = null;
  material.refreshToken = null;
  material.fragmentType = null;
  material.queryType = null;
  void establishRecoverySession();
} else {
  material.accessToken = null;
  material.refreshToken = null;
  if (material.queryError || expectedType || window.location.hash) {
    showExpiredOrUsed();
  } else {
    showRetryLink("Open this page from a MiniJudge password recovery email, or request a new recovery email below.");
  }
}
