export function wireReordering(app, {enabled, commit, settled}) {
  let drag = null, frame = 0;

  function clearMark() {
    if (!drag) return;
    for (const row of drag.rows) row.classList.remove("drop-before","drop-after");
  }
  function mark() {
    if (!drag?.active) return;
    const rest = drag.rows.filter(row => row !== drag.row);
    const next = rest.findIndex(row => {
      const box = row.getBoundingClientRect();
      return drag.y < box.top + box.height / 2;
    });
    drag.index = next < 0 ? rest.length : next;
    clearMark();
    if (drag.index === drag.from || !rest.length) return;
    (rest[next] || rest.at(-1)).classList.add(next < 0 ? "drop-after" : "drop-before");
  }
  function scroll() {
    if (!drag?.active) return;
    const {y} = drag;
    const bottom = window.innerHeight - (app.querySelector(".bottomnav")?.offsetHeight || 0);
    const dy = y < 70 ? -Math.min(18,Math.ceil((70-y)/4)) : y > bottom-66 ? Math.min(18,Math.ceil((y-bottom+66)/4)) : 0;
    if (dy) window.scrollBy(0,dy);
    mark();
    frame = requestAnimationFrame(scroll);
  }
  function finish(drop) {
    if (!drag) return;
    const d = drag;
    clearMark();
    drag = null;
    cancelAnimationFrame(frame);
    d.row.classList.remove("sorting");
    if (d.handle.hasPointerCapture?.(d.pointer)) d.handle.releasePointerCapture(d.pointer);
    const box = d.timeline.getBoundingClientRect();
    if (drop && d.active && enabled() && d.index !== d.from &&
        d.x >= box.left-20 && d.x <= box.right+20) {
      commit(d.row.dataset.stop,d.index,d.rows.map(r=>r.dataset.stop));
    }
    settled();
  }
  app.addEventListener("pointerdown", e => {
    const handle = e.target.closest("[data-sort-handle]");
    if (!handle || !enabled() || drag || e.button !== 0 || e.isPrimary === false) return;
    const row = handle.closest("[data-stop]"), timeline = row.closest(".timeline-body");
    const rows = Array.from(timeline.querySelectorAll("[data-stop]"));
    if (rows.length < 2) return;
    drag = {handle,row,timeline,rows,from:rows.indexOf(row),index:rows.indexOf(row),pointer:e.pointerId,
      originX:e.clientX,originY:e.clientY,x:e.clientX,y:e.clientY,active:false};
    try { handle.setPointerCapture?.(e.pointerId); } catch { /* Document listeners also track an uncaptured pointer. */ }
    e.preventDefault();
  });
  document.addEventListener("pointermove", e => {
    if (!drag || drag.pointer !== e.pointerId) return;
    drag.x=e.clientX; drag.y=e.clientY;
    if (!drag.active && Math.hypot(drag.x-drag.originX,drag.y-drag.originY)>=5) {
      drag.active=true; drag.row.classList.add("sorting"); scroll();
    } else mark();
  });
  document.addEventListener("pointerup", e => {
    if (drag?.pointer !== e.pointerId) return;
    drag.x=e.clientX; drag.y=e.clientY; mark(); finish(true);
  });
  for (const type of ["pointercancel","lostpointercapture"]) {
    document.addEventListener(type,e=>{if (drag?.pointer===e.pointerId) finish(false);});
  }
  document.addEventListener("keydown",e=>{if(e.key==="Escape") finish(false);});
  window.addEventListener("blur",()=>finish(false));
  return {busy:()=>!!drag,cancel:()=>finish(false)};
}
