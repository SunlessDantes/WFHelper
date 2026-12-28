(function () {
  window.installOverlayDrag = function installOverlayDrag(options) {
    let dragging = false;
    let dragButton = -1;
    let resizingEdge = null;
    let lastScreenX = 0;
    let lastScreenY = 0;
    let pendingDx = 0;
    let pendingDy = 0;
    let pendingResizeDx = 0;
    let pendingResizeDy = 0;
    let flushScheduled = false;
    let resizeFlushScheduled = false;

    function isInteractive() {
      return !!options.isInteractive();
    }

    // one move per frame; per-mousemove moves outpace the OS and rubber-band
    function flushMove() {
      flushScheduled = false;
      if (pendingDx === 0 && pendingDy === 0) return;
      const dx = pendingDx;
      const dy = pendingDy;
      pendingDx = 0;
      pendingDy = 0;
      options.moveBy(dx, dy);
    }

    function flushResize() {
      resizeFlushScheduled = false;
      if (!resizingEdge || (pendingResizeDx === 0 && pendingResizeDy === 0)) return;
      const dx = pendingResizeDx;
      const dy = pendingResizeDy;
      const edge = resizingEdge;
      pendingResizeDx = 0;
      pendingResizeDy = 0;
      options.resizeBy(edge, dx, dy);
    }

    function stopDragging() {
      dragging = false;
      dragButton = -1;
      pendingDx = 0;
      pendingDy = 0;
      document.documentElement.classList.remove("is-overlay-dragging");
    }

    function stopResizing() {
      resizingEdge = null;
      pendingResizeDx = 0;
      pendingResizeDy = 0;
      document.documentElement.classList.remove("is-overlay-resizing");
    }

    function stopPointerOps() {
      stopDragging();
      stopResizing();
    }

    function installResizeHandles() {
      if (typeof options.resizeBy !== "function") return;
      if (!document.getElementById("wfh-overlay-resize-style")) {
        const style = document.createElement("style");
        style.id = "wfh-overlay-resize-style";
        style.textContent = [
          ".wfh-overlay-resize-handle { position: fixed; z-index: 2147483647; background: transparent; touch-action: none; }",
          '.wfh-overlay-resize-handle[data-overlay-resize-edge="n"] { top: 0; left: 12px; right: 12px; height: 6px; cursor: ns-resize; }',
          '.wfh-overlay-resize-handle[data-overlay-resize-edge="s"] { bottom: 0; left: 12px; right: 12px; height: 6px; cursor: ns-resize; }',
          '.wfh-overlay-resize-handle[data-overlay-resize-edge="e"] { right: 0; top: 12px; bottom: 12px; width: 6px; cursor: ew-resize; }',
          '.wfh-overlay-resize-handle[data-overlay-resize-edge="w"] { left: 0; top: 12px; bottom: 12px; width: 6px; cursor: ew-resize; }',
          '.wfh-overlay-resize-handle[data-overlay-resize-edge="ne"] { top: 0; right: 0; width: 12px; height: 12px; cursor: nesw-resize; }',
          '.wfh-overlay-resize-handle[data-overlay-resize-edge="nw"] { top: 0; left: 0; width: 12px; height: 12px; cursor: nwse-resize; }',
          '.wfh-overlay-resize-handle[data-overlay-resize-edge="se"] { bottom: 0; right: 0; width: 12px; height: 12px; cursor: nwse-resize; }',
          '.wfh-overlay-resize-handle[data-overlay-resize-edge="sw"] { bottom: 0; left: 0; width: 12px; height: 12px; cursor: nesw-resize; }',
        ].join("\n");
        document.head.appendChild(style);
      }

      const edges = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];
      for (const edge of edges) {
        if (document.querySelector(`[data-overlay-resize-edge="${edge}"]`)) continue;
        const handle = document.createElement("div");
        handle.className = "wfh-overlay-resize-handle";
        handle.setAttribute("data-no-drag", "");
        handle.setAttribute("data-overlay-resize-edge", edge);
        handle.addEventListener("mousedown", (event) => {
          if (!isInteractive() || event.button !== 0) return;
          event.preventDefault();
          event.stopPropagation();
          resizingEdge = edge;
          lastScreenX = event.screenX;
          lastScreenY = event.screenY;
          document.documentElement.classList.add("is-overlay-resizing");
        });
        document.body.appendChild(handle);
      }
    }

    installResizeHandles();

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
      dragging = true;
      dragButton = event.button;
      lastScreenX = event.screenX;
      lastScreenY = event.screenY;
      document.documentElement.classList.add("is-overlay-dragging");
    });

    document.addEventListener("mousemove", (event) => {
      if (resizingEdge) {
        if (!isInteractive() || (event.buttons & 1) === 0) {
          stopResizing();
          return;
        }
        pendingResizeDx += event.screenX - lastScreenX;
        pendingResizeDy += event.screenY - lastScreenY;
        lastScreenX = event.screenX;
        lastScreenY = event.screenY;
        if (!resizeFlushScheduled) {
          resizeFlushScheduled = true;
          requestAnimationFrame(flushResize);
        }
        return;
      }
      if (!dragging) return;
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
      if (resizingEdge && event.button === 0) stopResizing();
      if (event.button === dragButton) stopDragging();
    });

    window.addEventListener("blur", stopPointerOps);
  };
})();
