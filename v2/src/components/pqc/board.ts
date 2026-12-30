// Paints what is printed on the launch computer's board into one image the board shader reads: red is the silkscreen
// ink, green the copper under the solder mask, blue the bare plated pads.

import type { Print, Shape } from "./scene";

export function paintPrint(p: Print, R: number, size: number): HTMLCanvasElement {
  const cv = document.createElement("canvas");
  cv.width = cv.height = size;
  const x = cv.getContext("2d")!;
  x.fillStyle = "#000";
  x.fillRect(0, 0, size, size);
  // each layer only adds to its own channel
  x.globalCompositeOperation = "lighter";
  x.lineCap = "round";
  x.lineJoin = "round";
  const k = size / (2 * R);
  const px = (v: number) => v * k + size / 2;
  const draw = (s: Shape) => {
    switch (s.t) {
      case "rect":
        if (s.lw) {
          x.lineWidth = s.lw * k;
          x.strokeRect(px(s.x - s.w / 2), px(s.z - s.h / 2), s.w * k, s.h * k);
        } else x.fillRect(px(s.x - s.w / 2), px(s.z - s.h / 2), s.w * k, s.h * k);
        break;
      case "line":
        x.lineWidth = s.w * k;
        x.beginPath();
        s.pts.forEach(([a, b], i) => (i ? x.lineTo(px(a), px(b)) : x.moveTo(px(a), px(b))));
        x.stroke();
        break;
      case "dot":
        x.beginPath();
        x.arc(px(s.x), px(s.z), s.r * k, 0, Math.PI * 2);
        if (s.ring) {
          x.lineWidth = s.ring * k;
          x.stroke();
        } else x.fill();
        break;
      case "text":
        x.save();
        x.translate(px(s.x), px(s.z));
        if (s.rot) x.rotate(s.rot);
        x.font = `600 ${Math.max(4, s.size * k)}px ui-sans-serif, "Helvetica Neue", Arial, sans-serif`;
        x.textBaseline = "alphabetic";
        x.fillText(s.s, 0, 0);
        x.restore();
        break;
    }
  };
  const layer = (shapes: Shape[], col: string) => {
    x.fillStyle = col;
    x.strokeStyle = col;
    shapes.forEach(draw);
  };
  layer(p.copper, "#00ff00");
  layer(p.gold, "#0000ff");
  layer(p.ink, "#ff0000");
  return cv;
}
