import type { Item } from "@owlbear-rodeo/sdk";

// What's on Owlbear's Attachment layer over a token (a condition's picture, a ring drawn round it,
// a label), as SVG for the token's card in the Vistazo (see syncAttachments): each item where the map
// has it from the token's middle, in scene px (the card scales them), drawn as Owlbear draws it as
// near as SVG goes: shapes, curves, paths, lines, pictures (billboards too), texts and labels.

/** Owlbear's path commands (the SDK's Command, by number: this module takes no value from the SDK). */
const MOVE = 0;
const LINE = 1;
const QUAD = 2;
const CONIC = 3;
const CUBIC = 4;
const CLOSE = 5;

const esc = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const num = (v: unknown, fallback = 0) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);
const str = (v: unknown, fallback: string) => (typeof v === "string" ? v : fallback);
/**
 * A color as Owlbear keeps one (#hex, a name, rgb()/hsl()), else `fallback`: what anyone in the room
 * may write into an item never reaches the page's CSS as anything else (a url(), another property).
 */
const color = (v: unknown, fallback: string) =>
  typeof v === "string" && /^(#[0-9a-f]{3,8}|[a-z]+|(rgb|rgba|hsl|hsla)\([0-9.,%\s]+\))$/i.test(v.trim()) ? v.trim() : fallback;
/** A font's name (letters, spaces, dashes, commas, quotes), else Roboto. */
const font = (v: unknown) => (typeof v === "string" && /^[\w\s,'"-]+$/.test(v) ? v : "Roboto");

type Style = Partial<{ fillColor: string; fillOpacity: number; strokeColor: string; strokeOpacity: number; strokeWidth: number; strokeDash: number[] }>;

/** A shape's paint: its fill (none on a line or an open curve), its stroke and dashes. */
function paint(style: Style, filled = true): string {
  const fill = filled && num(style.fillOpacity) > 0 ? `fill="${color(style.fillColor, "#000")}" fill-opacity="${num(style.fillOpacity)}"` : `fill="none"`;
  const width = num(style.strokeWidth);
  const stroke = width > 0 && num(style.strokeOpacity, 1) > 0 ? ` stroke="${color(style.strokeColor, "#000")}" stroke-opacity="${num(style.strokeOpacity, 1)}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round"` : "";
  const dash = Array.isArray(style.strokeDash) && style.strokeDash.length > 0 ? ` stroke-dasharray="${style.strokeDash.map((d) => num(d)).join(" ")}"` : "";
  return `${fill}${stroke}${dash}`;
}

/** An outline through points; with tension, rounded through them as Owlbear's curves are (Konva's). */
function curveD(points: { x: number; y: number }[], tension: number, closed: boolean): string {
  if (points.length === 0) {
    return "";
  }
  const n = points.length;
  if (tension <= 0 || n < 3) {
    return `M${points.map((p) => `${p.x} ${p.y}`).join("L")}${closed ? "Z" : ""}`;
  }
  const at = (i: number) => points[closed ? (i + n) % n : Math.max(0, Math.min(n - 1, i))];
  const handles = (i: number) => {
    const [p0, p1, p2] = [at(i - 1), at(i), at(i + 1)];
    const d01 = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    const d12 = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const sum = d01 + d12 || 1;
    const fa = (tension * d01) / sum;
    const fb = (tension * d12) / sum;
    return { before: { x: p1.x - fa * (p2.x - p0.x), y: p1.y - fa * (p2.y - p0.y) }, after: { x: p1.x + fb * (p2.x - p0.x), y: p1.y + fb * (p2.y - p0.y) } };
  };
  const all = points.map((_, i) => handles(i));
  let d = `M${points[0].x} ${points[0].y}`;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const b = at(i + 1);
    const c1 = all[i].after;
    const c2 = all[(i + 1) % n].before;
    d += `C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${b.x} ${b.y}`;
  }
  return closed ? `${d}Z` : d;
}

/** A path's commands as SVG's (a conic as the quadratic through its control point: near enough). */
function pathD(commands: unknown): string {
  if (!Array.isArray(commands)) {
    return "";
  }
  return commands
    .map((c) => {
      if (!Array.isArray(c)) {
        return "";
      }
      const v = c.map((x) => num(x));
      switch (v[0]) {
        case MOVE:
          return `M${v[1]} ${v[2]}`;
        case LINE:
          return `L${v[1]} ${v[2]}`;
        case QUAD:
        case CONIC:
          return `Q${v[1]} ${v[2]} ${v[3]} ${v[4]}`;
        case CUBIC:
          return `C${v[1]} ${v[2]} ${v[3]} ${v[4]} ${v[5]} ${v[6]}`;
        case CLOSE:
          return "Z";
        default:
          return "";
      }
    })
    .join("");
}

/** A shape's outline in its own coordinates: a rectangle from its corner, the others round their middle (a triangle from its top). */
function shapeMarkup(shape: Record<string, unknown>, style: Style): string {
  const w = num(shape.width);
  const h = num(shape.height);
  switch (shape.shapeType) {
    case "CIRCLE":
      return `<ellipse cx="0" cy="0" rx="${w / 2}" ry="${h / 2}" ${paint(style)}/>`;
    case "TRIANGLE":
      return `<path d="M0 0L${w / 2} ${h}L${-w / 2} ${h}Z" ${paint(style)}/>`;
    case "HEXAGON": {
      const points = Array.from({ length: 6 }, (_, i) => {
        const angle = ((-90 + 60 * i) * Math.PI) / 180;
        return `${(Math.cos(angle) * w) / 2} ${(Math.sin(angle) * h) / 2}`;
      });
      return `<path d="M${points.join("L")}Z" ${paint(style)}/>`;
    }
    default:
      return `<rect x="0" y="0" width="${w}" height="${h}" ${paint(style)}/>`;
  }
}

/** A text's or a label's words in a box (an HTML one, so they wrap and align as Owlbear's). */
function textMarkup(content: Record<string, unknown> | undefined, label?: Record<string, unknown>): string {
  if (!content) {
    return "";
  }
  const style = (content.style ?? {}) as Record<string, unknown>;
  const words = str(content.plainText, "");
  if (!words.trim()) {
    return "";
  }
  const size = num(style.fontSize, 16);
  const padding = num(style.padding);
  const width = typeof content.width === "number" ? content.width : null;
  const height = typeof content.height === "number" ? content.height : null;
  const align = style.textAlign === "CENTER" ? "center" : style.textAlign === "RIGHT" ? "right" : "left";
  const vertical = style.textAlignVertical === "MIDDLE" ? "center" : style.textAlignVertical === "BOTTOM" ? "flex-end" : "flex-start";
  const strokeWidth = num(style.strokeWidth);
  const stroke = strokeWidth > 0 ? `-webkit-text-stroke:${strokeWidth}px ${color(style.strokeColor, "#000")};paint-order:stroke fill;` : "";
  const box =
    `position:relative;display:flex;flex-direction:column;justify-content:${vertical};box-sizing:border-box;padding:${padding}px;` +
    `${width !== null ? `width:${width}px;` : "width:max-content;"}${height !== null ? `height:${height}px;` : ""}` +
    `font-family:${font(style.fontFamily)},sans-serif;font-size:${size}px;font-weight:${num(style.fontWeight, 400)};line-height:${num(style.lineHeight, 1.5)};` +
    `color:${color(style.fillColor, "#fff")};text-align:${align};white-space:pre-wrap;overflow-wrap:anywhere;${stroke}`;
  // A label's background, at its own opacity (the words at theirs).
  const back = label
    ? `<div style="${esc(`position:absolute;inset:0;background:${color(label.backgroundColor, "#3d4051")};opacity:${num(label.backgroundOpacity, 1)};border-radius:${num(label.cornerRadius, 8)}px`)}"></div>`
    : "";
  const shown = `<div style="${esc(box)}">${back}<span style="position:relative;opacity:${num(style.fillOpacity, 1)}">${esc(words)}</span></div>`;
  // A label sits by its pointer, which is its position: over it (pointing down) unless it points elsewhere.
  const direction = label ? str(label.pointerDirection, "DOWN") : "";
  const place =
    !label ? "none" : direction === "UP" ? "translate(-50%,0)" : direction === "LEFT" ? "translate(0,-50%)" : direction === "RIGHT" ? "translate(-100%,-50%)" : "translate(-50%,-100%)";
  return `<foreignObject x="0" y="0" width="1" height="1" overflow="visible"><div xmlns="http://www.w3.org/1999/xhtml" style="width:max-content;transform:${place}">${shown}</div></foreignObject>`;
}

/** A picture (an image's, a billboard's) in its own coordinates: its grid offset at the item's position, sized for the scene's dpi. */
function pictureMarkup(item: Record<string, unknown>, dpi: number): string {
  const image = (item.image ?? {}) as Record<string, unknown>;
  const grid = (item.grid ?? {}) as Record<string, unknown>;
  const offset = (grid.offset ?? {}) as Record<string, unknown>;
  const k = dpi / num(grid.dpi, dpi);
  const [w, h] = [num(image.width) * k, num(image.height) * k];
  const [x, y] = [-num(offset.x) * k, -num(offset.y) * k];
  const url = esc(str(image.url, ""));
  if (str(image.mime, "").startsWith("video")) {
    return `<foreignObject x="${x}" y="${y}" width="${w}" height="${h}"><video xmlns="http://www.w3.org/1999/xhtml" src="${url}" muted="" loop="" autoplay="" playsinline="" style="width:100%;height:100%;object-fit:fill"></video></foreignObject>`;
  }
  return `<image href="${url}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="none"/>`;
}

/** An item's drawing in its own coordinates; "" for what isn't drawn (a light, a wall, a ruler…). */
function ownMarkup(item: Item, dpi: number): string {
  const any = item as unknown as Record<string, unknown>;
  const style = (any.style ?? {}) as Style & Record<string, unknown>;
  switch (item.type) {
    case "IMAGE":
    case "BILLBOARD":
      return pictureMarkup(any, dpi);
    case "SHAPE":
      return shapeMarkup(any, style);
    case "CURVE": {
      const closed = style.closed !== false;
      const points = Array.isArray(any.points) ? (any.points as { x: number; y: number }[]).map((p) => ({ x: num(p?.x), y: num(p?.y) })) : [];
      return `<path d="${curveD(points, num(style.tension), closed)}" ${paint(style, closed)}/>`;
    }
    case "PATH":
      return `<path d="${pathD(any.commands)}" fill-rule="${style.fillRule === "evenodd" ? "evenodd" : "nonzero"}" ${paint(style)}/>`;
    case "LINE": {
      const a = (any.startPosition ?? {}) as Record<string, unknown>;
      const b = (any.endPosition ?? {}) as Record<string, unknown>;
      return `<line x1="${num(a.x)}" y1="${num(a.y)}" x2="${num(b.x)}" y2="${num(b.y)}" ${paint(style, false)}/>`;
    }
    case "TEXT":
      return textMarkup(any.text as Record<string, unknown> | undefined);
    case "LABEL":
      return textMarkup(any.text as Record<string, unknown> | undefined, style);
    default:
      return "";
  }
}

/**
 * An item as SVG, where the map has it from `origin` (scene px): moved, turned and scaled as Owlbear
 * does (position + R(rotation)·(scale·own)). "" if it's nothing drawn.
 */
export function attachmentSvg(item: Item, origin: { x: number; y: number }, dpi: number): string {
  const own = ownMarkup(item, dpi);
  if (!own) {
    return "";
  }
  const dx = item.position.x - origin.x;
  const dy = item.position.y - origin.y;
  return `<g transform="translate(${dx} ${dy}) rotate(${num(item.rotation)}) scale(${num(item.scale?.x, 1)} ${num(item.scale?.y, 1)})">${own}</g>`;
}
