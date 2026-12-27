// Runs in the composer only. Return status flags, never DOM text or a media count.
function inspectUploadStatus(dialog) {
  const clean = (value) => (value || "").normalize("NFC").trim().replace(/\s+/g, " ");
  const visible = (el) => el.closest('dialog,[role="dialog"]') === dialog &&
    el.getClientRects().length > 0 && !el.closest('[hidden],[aria-hidden="true"]') &&
    getComputedStyle(el).visibility === "visible" &&
    !el.closest('[role="textbox"],[contenteditable="true"]');
  const label = (el) => clean(el.getAttribute("aria-label") ||
    (el.getAttribute("aria-labelledby") || "").split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent || "").join(" "));
  const error = /^(?:không thể tải(?: lên)? (?:ảnh|tệp)|tải ảnh lên thất bại|(?:photo |image )?upload failed|(?:failed|could not|unable) to upload (?:a |the |this )?(?:photo|image|file)s?)(?:[.!:]|$)/i;
  const uploading = /^(?:đang tải(?: lên)? (?:ảnh|tệp)|uploading (?:photo|image|file)s?)(?:[ .…:]|$)/i;
  const messages = [...dialog.querySelectorAll('[role="alert"],[role="status"],[aria-live="polite"],[aria-live="assertive"]')]
    .filter((el) => visible(el) && !el.querySelector('[role="textbox"],textarea,[contenteditable="true"]'))
    .flatMap((el) => [clean(el.innerText), label(el)]);
  const explicitText = [...dialog.querySelectorAll('span,p,div')]
    .filter((el) => el.childElementCount === 0 && visible(el))
    .map((el) => clean(el.innerText));
  messages.push(...explicitText);
  const indicators = [...dialog.querySelectorAll('progress,[role="progressbar"],[aria-busy="true"]')]
    .filter(visible);
  const busyIndicator = indicators.some((el) => {
    if (el.getAttribute("aria-busy") === "true") return true;
    if (el.tagName === "PROGRESS") return el.position < 1;
    const value = el.getAttribute("aria-valuenow");
    return value === null || Number(value) < Number(el.getAttribute("aria-valuemax") ?? 100);
  });
  return {
    busy: busyIndicator || dialog.getAttribute("aria-busy") === "true" || messages.some((text) => uploading.test(text)),
    uploadError: messages.some((text) => error.test(text)),
  };
}

async function uploadStatus(dialog) {
  return dialog.evaluate(inspectUploadStatus, undefined, { timeout: 350 });
}

module.exports = { uploadStatus };
