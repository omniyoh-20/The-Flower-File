(function () {
  const root = document.documentElement;
  const enterBtn = document.getElementById("fullscreen-btn");
  const exitBtn = document.getElementById("exit-fs-btn");

  const requestFs = root.requestFullscreen || root.webkitRequestFullscreen;
  const exitFs = document.exitFullscreen || document.webkitExitFullscreen;

  if (!enterBtn || !exitBtn) return;

  if (!requestFs) {
    enterBtn.hidden = true;
    exitBtn.hidden = true;
    return;
  }

  function isFullscreen() {
    return !!(document.fullscreenElement || document.webkitFullscreenElement);
  }

  function sync() {
    const on = isFullscreen();
    enterBtn.hidden = on;
    exitBtn.hidden = !on;
  }

  enterBtn.addEventListener("click", function () {
    const p = requestFs.call(root);
    if (p && p.catch) p.catch(function () {});
  });

  if (exitFs) {
    exitBtn.addEventListener("click", function () {
      const p = exitFs.call(document);
      if (p && p.catch) p.catch(function () {});
    });
  }

  document.addEventListener("fullscreenchange", sync);
  document.addEventListener("webkitfullscreenchange", sync);
  sync();
})();