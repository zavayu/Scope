import { $ } from "./types";
for (const side of ["left", "right"]) {
  const split = $(side + "Split");
  const size = localStorage.getItem(side);
  if (size) document.body.style.setProperty("--" + side, size);
  split.onpointerdown = (e) => split.setPointerCapture(e.pointerId);
  split.onpointermove = (e) => {
    if (!split.hasPointerCapture(e.pointerId)) return;
    const px =
      (side === "left" ? e.clientX : document.body.clientWidth - e.clientX) +
      "px";
    document.body.style.setProperty("--" + side, px);
    localStorage.setItem(side, px);
  };
  split.ondblclick = () => {
    document.body.style.removeProperty("--" + side);
    localStorage.removeItem(side);
  };
}
