const reasons = new Set([
  "session_unavailable", "posting_restricted", "destination_mismatch", "navigation_failed",
  "composer_unverified", "editor_unverified", "text_mismatch", "attachment_failed",
  "attachment_count", "upload_busy", "upload_signal_missing", "upload_unverified", "upload_error",
  "button_missing", "button_ambiguous", "button_hidden", "button_disabled",
  "button_not_actionable", "composer_changed", "submit_rejected", "submit_unknown",
  "click_timeout", "click_failed", "hold", "cancel", "stop", "invalid", "mode_mismatch",
  "publish_identity_unverified", "image_unavailable", "invalid_group", "fill_failed",
]);

async function step(trace, name, fallback, action, failedDetails) {
  trace(name, "waiting");
  try {
    const value = await action();
    trace(name, "ok");
    return value;
  } catch (error) {
    const reason = reasons.has(error.message) ? error.message : fallback;
    const details = await failedDetails?.().catch(() => undefined);
    trace(name, "failed", reason, details);
    throw Error(reason);
  }
}

const noTrace = () => {};
module.exports = { step, reasons, noTrace };
