(function () {
  const EDGE_PX = 8;
  // Windows resizes overlays at the frame; Linux compositors refuse to.
  const resizesHere = navigator.userAgent.includes("Linux");

  window.installOverlayDrag = function installOverlayDrag(options) {
    let dragging = false;
    let dragButton = -1;
    let lastScreenX = 0;
    let lastScreenY = 0;
    let pendingDx = 0;
    let pendingDy = 0;
    let flushScheduled = false;
    let resizeEdge = "";

    function isInteractive() {
      return !!options.isInteractive();
    }

    function edgeAt({ clientX: x, clientY: y }) {
      if (!resizesHere || !isInteractive()) return "";
      const vertical = y < EDGE_PX ? "n" : y >= window.innerHeight - EDGE_PX ? "s" : "";
      const horizontal = x < EDGE_PX ? "w" : x >= window.innerWidth - EDGE_PX ? "e" : "";
      return vertical + horizontal;
    }

    function showEdge(edge) {
      document.documentElement.style.cursor = edge && `${edge}-resize`;
      document.documentElement.classList.toggle("is-overlay-edge", !!edge);
    }

    // one move per frame; per-mousemove moves outpace the OS and rubber-band
    function flushMove() {
      flushScheduled = false;
      if (pendingDx === 0 && pendingDy === 0) return;
      const dx = pendingDx;
      const dy = pendingDy;
      pendingDx = 0;
      pendingDy = 0;
      options.moveBy(dx, dy, resizeEdge);
    }

    function stopDragging() {
      dragging = false;
      dragButton = -1;
      pendingDx = 0;
      pendingDy = 0;
      document.documentElement.classList.remove("is-overlay-dragging");
    }

    document.addEventListener("contextmenu", (event) => {
      if (isInteractive()) event.preventDefault();
    });

    // Main logs overlay console warnings; one line per event kind per mode change.
    // No line at all means the window never received the input.
    const logged = { mousemove: null, mousedown: null };

    function logFirstInput(kind) {
      const interactive = isInteractive();
      if (logged[kind] === interactive) return;
      logged[kind] = interactive;
      console.warn(`[Overlay] ${kind} reached the dom interactive=${interactive}`);
    }

    // A content change fires a synthetic move at the resting cursor, which says
    // nothing about routing; only a move with a delta is real pointer input.
    document.addEventListener(
      "mousemove",
      (event) => {
        if (!event.movementX && !event.movementY) return;
        logFirstInput("mousemove");
      },
      true,
    );
    document.addEventListener("mousedown", () => logFirstInput("mousedown"), true);

    document.addEventListener("mousedown", (event) => {
      if (!isInteractive()) return;
      if (event.button !== 0 && event.button !== 2) return;
      // Left-drag must not swallow real controls; right-drag works anywhere.
      if (
        event.button === 0 &&
        event.target instanceof Element &&
        event.target.closest("button, a, input, select, [data-no-drag]")
      ) {
        return;
      }
      event.preventDefault();
      resizeEdge = event.button === 0 ? edgeAt(event) : "";
      dragging = true;
      dragButton = event.button;
      lastScreenX = event.screenX;
      lastScreenY = event.screenY;
      if (resizeEdge) options.moveBy(0, 0, resizeEdge);
      else document.documentElement.classList.add("is-overlay-dragging");
    });

    document.addEventListener("mousemove", (event) => {
      if (!dragging) {
        showEdge(edgeAt(event));
        return;
      }
      const buttonMask = dragButton === 0 ? 1 : 2;
      if (!isInteractive() || (event.buttons & buttonMask) === 0) {
        stopDragging();
        return;
      }

      pendingDx += event.screenX - lastScreenX;
      pendingDy += event.screenY - lastScreenY;
      lastScreenX = event.screenX;
      lastScreenY = event.screenY;
      if (!flushScheduled) {
        flushScheduled = true;
        requestAnimationFrame(flushMove);
      }
    });

    document.addEventListener("mouseup", (event) => {
      if (event.button === dragButton) stopDragging();
    });

    document.documentElement.addEventListener("mouseleave", () => {
      if (!dragging) showEdge("");
    });

    window.addEventListener("blur", stopDragging);
  };
})();
