function normalBounds(workArea) {
  const width = Math.min(1280, workArea.width);
  const height = Math.min(720, workArea.height);
  return {
    width,
    height,
    x: workArea.x + Math.floor((workArea.width - width) / 2),
    y: workArea.y + Math.floor((workArea.height - height) / 2),
  };
}

function lockInteractiveResize(win) {
  // Windows still needs a sizable native frame for maximize/restore.
  // will-resize is emitted for manual sizing, not maximize, move or setBounds.
  win.on("will-resize", (event) => event.preventDefault());
}

module.exports = { normalBounds, lockInteractiveResize };
