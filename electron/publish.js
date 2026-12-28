const { setTimeout: delay } = require("node:timers/promises");
const { groupUrl } = require("./validation");
const { step, noTrace } = require("./execution-step");
const { uploadStatus } = require("./composer-media");

const postButton = /^(?:Đăng(?: bài viết)?|Post(?: to (?:this )?group)?|Publish(?: post)?|Pubblica)$/i;
const signals = '[role="alert"]:visible,[role="status"]:visible,[aria-live="polite"]:visible,[aria-live="assertive"]:visible';
const postingBlocked = /^(?:Bạn không thể đăng bài ngay lúc này|Bạn tạm thời bị chặn đăng bài|You (?:can't post right now|are temporarily blocked from posting))[.!]?$/i;
const groupPostingBlocked = /^(?:Bạn không thể đăng bài trong nhóm này|You can't post in this group)[.!]?$/i;

async function visibleSignals(scope) {
  return scope.locator(signals).evaluateAll((nodes) => nodes.map((el) => {
    const links = Array.from(el.querySelectorAll("a[href]"));
    let text = el.innerText.trim();
    for (const link of links) {
      const suffix = link.innerText.trim();
      if (suffix && text.endsWith(suffix)) text = text.slice(0, -suffix.length).trim();
    }
    return { text: text.replace(/\s+/g, " "), links: links.map((link) => link.href) };
  }));
}

async function postingRestricted(scope) {
  return (await visibleSignals(scope)).some(({ text }) => postingBlocked.test(text));
}

async function groupPostingRestricted(scope) {
  return (await visibleSignals(scope)).some(({ text }) => groupPostingBlocked.test(text));
}

async function until(ms, probe) {
  const deadline = Date.now() + ms;
  do {
    const result = await probe();
    if (result) return result;
    if (Date.now() >= deadline) return null;
    await delay(150);
  } while (true);
}

async function submitPost({ page, dialog, caption, images, destination, verifyDestination,
  beforeSubmit, verifyIdentity, trace = noTrace, uploadMs = 45_000, buttonMs = 8000, resultMs = 15_000 }) {
  const submit = dialog.getByRole("button", { name: postButton });
  const editor = dialog.getByRole("textbox");
  const normalize = (value) => value.replace(/\r\n/g, "\n");
  async function checkComposer() {
    verifyDestination();
    if (await dialog.count() !== 1 || !(await dialog.isVisible()) || await editor.count() !== 1)
      throw Error("composer_changed");
    if (await editor.evaluate(normalizeEditor, undefined, { timeout: 350 }) !== normalize(caption))
      throw Error("text_mismatch");
    if (await postingRestricted(page)) throw Error("posting_restricted");
    if (await groupPostingRestricted(page)) throw Error("invalid_group");
  }
  async function describe() {
    const dialogs = await dialog.count();
    const buttons = await submit.count();
    const unique = dialogs === 1 && buttons === 1;
    const geometry = unique ? await submit.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const x = (Math.max(rect.left, 0) + Math.min(rect.right, innerWidth)) / 2;
      const y = (Math.max(rect.top, 0) + Math.min(rect.bottom, innerHeight)) / 2;
      const inViewport = rect.width > 0 && rect.height > 0 &&
        rect.right > 0 && rect.bottom > 0 && rect.left < innerWidth && rect.top < innerHeight;
      return { inViewport, centerReachable: inViewport ? el.contains(document.elementFromPoint(x,y)) : null };
    }, undefined, { timeout: 350 }).catch(() => null) : null;
    return {
      dialogRole: "dialog", dialogs, buttonRole: "button", labelRule: "Đăng / Đăng bài viết / Post / Publish / Pubblica",
      buttons, allRoleButtons: dialogs === 1 ? await dialog.getByRole("button", { includeHidden: true }).count() : null,
      namedIncludingHidden: dialogs === 1 ? await dialog.getByRole("button", { name: postButton, includeHidden: true }).count() : null,
      visible: unique ? await submit.isVisible() : null,
      enabled: unique ? await submit.isEnabled({ timeout: 350 }) : null,
      ...geometry,
    };
  }
  let media;
  const uploadNote = "Không xác minh số lượng ảnh trước khi đăng";
  async function uploadDetails() {
    const button = await describe();
    return { note: uploadNote, ...media,
      visibleDialogs: await page.getByRole("dialog").count(), button };
  }
  async function uploadIdle() {
    media = await uploadStatus(dialog);
    if (media.uploadError) throw Error("upload_error");
    return !media.busy;
  }
  async function waitForUpload() {
    if (!await until(uploadMs, async () => {
      verifyDestination();
      if (await dialog.count() !== 1 || await editor.count() !== 1) return false;
      await checkComposer();
      return uploadIdle();
    })) throw Error(media?.busy ? "upload_busy" : "composer_changed");
  }
  if (!images.length) trace("wait_upload", "skipped", null, { expected: 0 });
  else {
    trace("upload_policy", "ok", null, { note: uploadNote });
    await step(trace, "wait_upload", "composer_changed", waitForUpload, uploadDetails);
  }

  await step(trace, "find_button", "button_missing", async () => {
    if (!await until(buttonMs, async () => {
      verifyDestination();
      if (await dialog.count() !== 1) return false;
      if (images.length && !await uploadIdle()) await waitForUpload();
      return await submit.count() === 1;
    })) {
      const state = await describe();
      throw Error(state.buttons > 1 ? "button_ambiguous" :
        state.namedIncludingHidden ? "button_hidden" : "button_missing");
    }
  }, images.length ? uploadDetails : describe);
  const button = await step(trace, "wait_button", "button_not_actionable", async () => {
    if (!await until(buttonMs, async () => {
      if (images.length && await dialog.count() === 1 && !await uploadIdle()) {
        await waitForUpload();
      }
      return await submit.count() === 1 && await submit.isVisible() && await submit.isEnabled({ timeout: 350 });
    })) {
      const state = await describe();
      throw Error(state.buttons !== 1 ? "composer_changed" :
        !state.visible ? "button_hidden" : "button_disabled");
    }
    // Locators re-resolve after a React render; the one real click uses a single handle.
    await submit.click({ trial: true, timeout: 2500 });
    await checkComposer();
    return submit.elementHandle({ timeout: 1500 });
  }, images.length ? uploadDetails : describe);

  try {
    await step(trace, "preflight", "composer_changed", async () => {
      await checkComposer();
      if (images.length && !await uploadIdle()) await waitForUpload();
      if (await submit.count() !== 1 ||
          !await submit.evaluate((candidate, approved) => candidate === approved, button, { timeout: 350 }))
        throw Error("composer_changed");
      verifyDestination();
    }, images.length ? uploadDetails : describe);
    const existing = new Set((await visibleSignals(page)).map(({text}) => text));
    if (verifyIdentity) await step(trace, 'verify_identity_before_submit', 'publish_identity_unverified', verifyIdentity);
    verifyDestination();
    trace("reserve_submit", "waiting");
    let decision;
    try {
      decision = beforeSubmit();
    } catch {
      trace("reserve_submit", "failed", "submit_unknown");
      throw Error("fill_failed");
    }
    trace("reserve_submit", decision === "send" ? "ok" : "skipped",
      decision === "send" ? null : decision);
    if (decision !== "send") return { state: decision };

    trace("click", "waiting");
    try {
      await button.click({ timeout: 4000, noWaitAfter: true });
      trace("click", "ok");
    } catch (error) {
      trace("click", "failed", error.name === "TimeoutError" ? "click_timeout" : "click_failed");
      return { state: "unknown", reason: "submit_unknown", halt: true };
    }
    try {
      trace("observe_submit", "waiting");
      const outcome = await until(resultMs, async () => {
        verifyDestination();
        const fresh = (await visibleSignals(page)).filter(({text}) => !existing.has(text));
        if (fresh.some(({text}) => postingBlocked.test(text)))
          return { state: "unknown", reason: "posting_restricted", halt: true };
        if (fresh.some(({text}) => /^(?:Could not publish (?:your|the) post|Không thể đăng bài viết)[.!]?$/iu.test(text)))
          return { state: "failed", reason: "submit_rejected" };
        if (await dialog.count()) return null;
        if (fresh.some(({text}) => /^(?:Your post is pending approval|Bài viết đang chờ phê duyệt)[.!]?$/iu.test(text)))
          return { state: "pending_review" };
        if (fresh.some(({text}) => /^(?:Your post was published|Đã đăng bài viết)[.!]?$/iu.test(text)))
          return { state: "submit_clicked" };
        return null;
      });
      trace("observe_submit", outcome ? "ok" : "failed", outcome?.reason ?? (outcome ? null : "submit_unknown"),
        { signal: outcome?.state ?? "no_recognized_signal" });
      return outcome ?? { state: "unknown", reason: "submit_unknown", halt: true };
    } catch {
      trace("observe_submit", "failed", "submit_unknown", { signal: "observation_interrupted" });
      return { state: "unknown", reason: "submit_unknown", halt: true };
    }
  } finally {
    await button.dispose().catch(() => {});
  }
}


// This function executes in the page, not in Electron Main.
function normalizeEditor(el) {
  return (el.value ?? el.innerText).replace(/\r\n/g, "\n");
}

module.exports = { submitPost, postingRestricted, groupPostingRestricted };
