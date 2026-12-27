const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { _electron } = require("playwright");
const { normalBounds } = require("../electron/window-layout");

test("Normal bounds are centered in DIP work areas, including offset small displays", () => {
  assert.deepEqual(normalBounds({ x: 0, y: 0, width: 1366, height: 728 }),
    { x: 43, y: 4, width: 1280, height: 720 });
  assert.deepEqual(normalBounds({ x: -1024, y: 40, width: 1024, height: 680 }),
    { x: -1024, y: 40, width: 1024, height: 680 });
});

test("Native Windows maximize, restore, minimize and close preserve a fixed normal window", {
  skip: !process.env.FT_SMOKE || process.platform !== "win32",
}, async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ft-window-"));
  const scale = process.env.FT_TEST_WINDOW_SCALE;
  const executablePath = process.env.FT_PACKAGED_EXE;
  const app = await _electron.launch({
    executablePath,
    args: [...(executablePath ? [] : ["."]), "--user-data-dir=" + dir, ...(scale ? ["--force-device-scale-factor=" + scale] : [])],
  });
  t.after(async () => {
    await app.close().catch(() => {});
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const page = await app.firstWindow();
  const initial = await app.evaluate(({ BrowserWindow, screen }) => {
    const win = BrowserWindow.getAllWindows()[0];
    const bounds = win.getBounds();
    let prevented = false;
    win.emit("will-resize", { preventDefault() { prevented = true; } }, { ...bounds, width: bounds.width + 80 });
    return {
      bounds, prevented, area: screen.getDisplayMatching(bounds).workArea,
      maximizable: win.isMaximizable(), minimized: win.isMinimized(), maximized: win.isMaximized(),
      handle: win.getNativeWindowHandle().readBigUInt64LE().toString(),
    };
  });
  assert.equal(initial.prevented, true);
  assert.equal(initial.maximizable, true);
  assert.equal(initial.maximized || initial.minimized, false);
  assert.deepEqual(initial.bounds, normalBounds(initial.area));
  t.diagnostic(JSON.stringify({ bounds: initial.bounds, workArea: initial.area, forcedScale: scale ?? null }));
  async function screenshot(name) {
    const folder = process.env.FT_SCREENSHOTS;
    if (!folder) return;
    await fs.mkdir(folder, { recursive: true });
    await page.getByRole("heading", { level: 1, name: "Tổng quan" }).waitFor();
    await page.screenshot({ path: path.join(folder, name + ".png") });
  }
  await screenshot("cua-so-thuong");

  const script = path.join(dir, "window-command.ps1");
  await fs.writeFile(script, `param ([long]$Window, [int]$Command, [int]$Drag = 0)
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class NativeWindowTest {
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hwnd, uint message, UIntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out Point point);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hwnd, uint message, UIntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint x, uint y, uint data, UIntPtr extra);
  public struct Rect { public int Left, Top, Right, Bottom; }
  public struct Point { public int X, Y; }
  public static void Drag(IntPtr hwnd, bool caption) {
    SetProcessDPIAware();
    if (GetForegroundWindow() != hwnd) throw new InvalidOperationException("Fixture window is not foreground");
    Rect rect;
    Point original;
    if (!GetWindowRect(hwnd, out rect) || !GetCursorPos(out original))
      throw new InvalidOperationException("No interactive desktop");
    int x = caption ? (rect.Left + rect.Right) / 2 : rect.Right - 1;
    int y = caption ? rect.Top + 1 : (rect.Top + rect.Bottom) / 2;
    bool hit = false;
    for (int inset = 0; inset < 50; inset++) {
      int px = caption ? x : x - inset, py = caption ? y + inset : y;
      IntPtr point = (IntPtr)((px & 0xffff) | ((py & 0xffff) << 16));
      if (SendMessage(hwnd,0x84,UIntPtr.Zero,point).ToInt32() == (caption ? 2 : 11)) {
        x = px; y = py; hit = true; break;
      }
    }
    if (!hit) throw new InvalidOperationException("Native hit-test target not found");
    try {
      SetCursorPos(x, y);
      mouse_event(2,0,0,0,UIntPtr.Zero);
      for (int step = 1; step <= 6; step++) {
        System.Threading.Thread.Sleep(35);
        SetCursorPos(x - step * 10, y);
      }
    } finally {
      mouse_event(4,0,0,0,UIntPtr.Zero);
      System.Threading.Thread.Sleep(150);
      SetCursorPos(original.X, original.Y);
    }
  }
}
'@
if ($Drag -ne 0) { [NativeWindowTest]::Drag([IntPtr]$Window, $Drag -eq 2); exit }
if (-not [NativeWindowTest]::PostMessage([IntPtr]$Window, 0x0112, [UIntPtr]::new([uint32]$Command), [IntPtr]::Zero)) { exit 1 }
`);
  async function command(code, drag = 0) {
    await promisify(execFile)("powershell.exe", ["-NoProfile", "-File", script, initial.handle, String(code), String(drag)]);
  }
  const state = () => app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    return { bounds: win.getBounds(), content: win.getContentBounds(),
      maximized: win.isMaximized(), minimized: win.isMinimized(), full: win.isFullScreen() };
  });
  await command(0xf030);
  const maximized = await state();
  assert.equal(maximized.maximized, true);
  assert.equal(maximized.full, false);
  assert.ok(maximized.bounds.width >= initial.area.width);
  assert.ok(maximized.bounds.height >= initial.area.height);
  assert.ok(maximized.content.y + maximized.content.height <= initial.area.y + initial.area.height + 2);
  await screenshot("cua-so-phong-to");
  await command(0xf120);
  assert.deepEqual((await state()).bounds, initial.bounds);
  await command(0xf020);
  assert.equal((await state()).minimized, true);
  await command(0xf120);
  assert.deepEqual((await state()).bounds, initial.bounds);
  if (process.env.FT_NATIVE_DRAG) {
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.focus();
      globalThis.fixtureResizeRequests = 0;
      win.on("will-resize", () => globalThis.fixtureResizeRequests++);
    });
    await command(0, 1);
    assert.ok(await app.evaluate(() => globalThis.fixtureResizeRequests) > 0);
    assert.deepEqual((await state()).bounds, initial.bounds);
    await command(0, 2);
    const moved = (await state()).bounds;
    assert.ok(moved.x < initial.bounds.x);
    assert.equal(moved.width, initial.bounds.width);
    assert.equal(moved.height, initial.bounds.height);
  }
  const closed = page.waitForEvent("close");
  await command(0xf060);
  await closed;
});
