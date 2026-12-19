import type { TranslationKey } from "../../i18n/translate";
import type { DoorLook, DoorOpens, Group, Pt, ReliefData, Shape, StandEdge, UnderLook, UndersideLook, WallLook } from "../types";
import { DOOR_H } from "../trace/doors";
import { linkDoor } from "./doorsEdit";
import { corners } from "../stand";
import { HEIGHT_LIMIT, quarter } from "../relief";
import { inShape } from "../geom";
import { BRUSHES, type BrushKind } from "./brush";
import type { PickMode, ReliefEditor, RollerMode, ToolId } from "./editor";
import { icon, type IconName } from "./icons";
import { ancestors, groupsOf, membersOf, moveItem, pickGroup, toggleGroup, type ListDrop, type ListItem } from "./groups";
import { PREFABS, type PrefabId } from "./prefabs";
import { combine, defaultRamp, rampToward, setKind, setRel, setType, togglePick, type Combine, type ShapeType } from "./shapes";

// The editor's pieces over the map, as Owlbear's own: the tools in a column,
// the tool's options in the bar at the top, what's picked in a panel at the
// right (only while something is), the shapes' list at the bottom left, and
// right-click menus. What things do is told on the pointer (tooltips), not
// written out. Plain DOM: rebuilt whenever what's picked or the tool changes.

export type T = (key: TranslationKey, vars?: Record<string, string | number>) => string;

type ToolDef = { id: ToolId; icon: IconName; key: string; keys: [TranslationKey, TranslationKey][] };

const DRAWN: [TranslationKey, TranslationKey][] = [
  ["relief.key.handles", "relief.key.handlesDo"],
  ["relief.key.turnHandle", "relief.key.turnHandleDo"],
  ["relief.key.duplicate", "relief.key.duplicateDo"],
  ["relief.key.arrows", "relief.key.arrowsDo"],
  ["relief.key.escape", "relief.key.escapeDo"],
];
const boxed = (what: TranslationKey): [TranslationKey, TranslationKey][] => [["relief.key.shiftDrag", what], ["relief.key.altDrag", "relief.key.altDragDo"], ...DRAWN];

/** The tools, in the column's order; null between groups. */
export const TOOLS: (ToolDef | null)[] = [
  {
    id: "edit",
    icon: "select",
    key: "v",
    keys: [
      ["relief.key.ctrlClick", "relief.key.ctrlClickDo"],
      ["relief.key.ctrlG", "relief.key.ctrlGDo"],
      ["relief.key.ctrlShiftG", "relief.key.ctrlShiftGDo"],
      ["relief.key.clickSide", "relief.key.clickSideDo"],
      ["relief.key.dblInclined", "relief.key.dblInclinedDo"],
      ["relief.key.altClick", "relief.key.altClickDo"],
      ["relief.key.arrowEnds", "relief.key.arrowEndsDo"],
      ["relief.key.dragEmpty", "relief.key.dragEmptyDo"],
      ["relief.key.zx", "relief.key.zxDo"],
      ...DRAWN.slice(0, 4),
      ["relief.key.delete", "relief.key.deleteDo"],
      ["relief.key.escape", "relief.key.escapeDo"],
    ],
  },
  {
    id: "cut",
    icon: "cut",
    key: "k",
    keys: [
      ["relief.key.onePicked", "relief.key.onePickedDo"],
      ["relief.key.shift", "relief.key.by15Do"],
    ],
  },
  null,
  { id: "rect", icon: "rect", key: "r", keys: boxed("relief.key.square") },
  { id: "ellipse", icon: "ellipse", key: "e", keys: boxed("relief.key.circle") },
  { id: "lasso", icon: "lasso", key: "l", keys: DRAWN },
  {
    id: "polygon",
    icon: "pen",
    key: "p",
    keys: [
      ["relief.key.shift", "relief.key.freeDo"],
      ["relief.key.backspace", "relief.key.backspaceDo"],
      ["relief.key.escape", "relief.key.cancelDo"],
    ],
  },
  {
    id: "paintShape",
    icon: "roller",
    key: "f",
    keys: [
      ["relief.key.touching", "relief.key.touchingDo"],
      ["relief.key.alt", "relief.key.altCutsDo"],
      ["relief.key.ring", "relief.key.ringDo"],
      ["relief.key.escape", "relief.key.escapeNewDo"],
    ],
  },
  {
    id: "stamp",
    icon: "stamp",
    key: "t",
    keys: [["relief.key.clickPlace", "relief.key.clickPlaceDo"]],
  },
  null,
  {
    id: "door",
    icon: "door",
    key: "d",
    keys: [
      ["relief.key.doorDrag", "relief.key.doorDragDo"],
      ["relief.key.shift", "relief.key.by15Do"],
      ["relief.key.doorEnds", "relief.key.doorEndsDo"],
      ["relief.key.zx", "relief.key.doorZxDo"],
    ],
  },
  null,
  {
    id: "brush",
    icon: "brush",
    key: "b",
    keys: [
      ["relief.key.digits", "relief.key.digitsDo"],
      ["relief.key.ctrlPaint", "relief.key.ctrlPaintDo"],
      ["relief.key.altFlatten", "relief.key.altFlattenDo"],
    ],
  },
];
export const TOOL_LIST = TOOLS.filter((tool): tool is ToolDef => tool !== null);

/** The tools that make a shape: one button in the column ("Dibujar"), showing the last of them used. */
const DRAW_TOOLS: ToolId[] = ["rect", "ellipse", "lasso", "polygon", "paintShape", "stamp"];
let lastDraw: ToolId = "rect";
/** How long (ms) the "Dibujar" button is held for its menu to open. */
const HOLD_MS = 400;

/** Keys for everything, whatever the tool. */
export const GENERAL_KEYS: [TranslationKey, TranslationKey][] = [
  ["relief.key.undo", "relief.key.undoDo"],
  ["relief.key.redo", "relief.key.redoDo"],
  ["relief.key.delete", "relief.key.deleteDo"],
  ["relief.key.duplicate", "relief.key.duplicateDo"],
  ["relief.key.copy", "relief.key.copyDo"],
  ["relief.key.rename", "relief.key.renameDo"],
  ["relief.key.layers", "relief.key.layersDo"],
  ["relief.key.zx", "relief.key.zxDo"],
];

const toolLabel = (id: ToolId) => `relief.tool.${id}` as TranslationKey;
const toolHint = (id: ToolId) => `relief.tool.${id}Hint` as TranslationKey;

/** Text put in HTML as text. */
export const esc = (text: string) => String(text).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** The ramp's arrow buttons: which way, its unit vector (y down), the arrow icon's turn, its name. */
const RAMP_DIRS: [string, Pt, number, TranslationKey][] = [
  ["up", [0, -1], 0, "relief.shape.dirUp"],
  ["right", [1, 0], 90, "relief.shape.dirRight"],
  ["down", [0, 1], 180, "relief.shape.dirDown"],
  ["left", [-1, 0], 270, "relief.shape.dirLeft"],
];

const fmt = (h: number) => (Math.round(h * 100) / 100).toString();
const signed = (h: number) => (h > 0 ? `+${fmt(h)}` : fmt(h));

/** A shape's name: its own, or its place. */
export const nameOf = (t: T, s: Shape, i: number) => s.name || t("relief.shape.name", { n: i + 1 });

// ---------- Tooltips ----------

/** What something is, on the pointer and read out: its name, its key, a line of what it does. */
export const tip = (title: string, sub = "", key = "", side: "below" | "right" = "below") =>
  `data-tip="${esc(title)}"${sub ? ` data-tip-sub="${esc(sub)}"` : ""}${key ? ` data-tip-key="${esc(key)}"` : ""}${side === "right" ? ' data-tip-side="right"' : ""} aria-label="${esc(sub ? `${title}. ${sub}` : title)}"`;

/** A finger held this long (ms) on a button: its tip (see installTips). */
const TIP_HOLD_MS = 500;

/** The one tooltip of the editor, shown by whatever has `data-tip` under the pointer (or focused from the keyboard). */
export function installTips(root: HTMLElement): () => void {
  const box = document.createElement("div");
  box.className = "re-tip";
  box.hidden = true;
  root.append(box);
  let shown: HTMLElement | null = null;
  const show = (el: HTMLElement | null) => {
    if (el === shown) {
      return;
    }
    shown = el;
    if (!el) {
      box.hidden = true;
      return;
    }
    const key = el.dataset.tipKey ? `<span class="key">${esc(el.dataset.tipKey)}</span>` : "";
    const sub = el.dataset.tipSub ? `<span class="sub">${esc(el.dataset.tipSub)}</span>` : "";
    box.innerHTML = `<b>${esc(el.dataset.tip ?? "")}</b>${key}${sub}`;
    box.hidden = false;
    const r = el.getBoundingClientRect();
    const area = root.getBoundingClientRect();
    const [w, h] = [box.offsetWidth, box.offsetHeight];
    let [x, y] = el.dataset.tipSide === "right" ? [r.right + 8, r.top + (r.height - h) / 2] : [r.left + (r.width - w) / 2, r.bottom + 6];
    // Kept within the editor; above, if there's no room below.
    if (y + h > area.bottom - 4) {
      y = r.top - h - 6;
    }
    x = Math.max(area.left + 4, Math.min(area.right - w - 4, x));
    box.style.left = `${x - area.left}px`;
    box.style.top = `${y - area.top}px`;
  };
  // A mouse's (or a pen's) hover, or the keyboard's focus (Tab); not a finger's (the button it pressed keeps the focus, its tip would stay).
  const over = (event: PointerEvent) => {
    if (event.pointerType !== "touch") {
      show((event.target as HTMLElement).closest<HTMLElement>("[data-tip]"));
    }
  };
  const focus = (event: FocusEvent) => {
    const el = (event.target as HTMLElement).closest<HTMLElement>("[data-tip]");
    if (el?.matches(":focus-visible")) {
      show(el);
    }
  };
  const hide = () => show(null);
  // A finger held on a button (as a phone's long press): its tip, the button not pressed by that touch;
  // shown a moment after it lifts. Not on the shapes' rows (held, they're dragged).
  let held: { timer: ReturnType<typeof setTimeout>; x: number; y: number } | null = null;
  let fade: ReturnType<typeof setTimeout> | undefined;
  /** The button whose tip a held finger showed: the click its lift makes there isn't the button's (none elsewhere is touched). */
  let tipped: HTMLElement | null = null;
  const swallow = (event: MouseEvent) => {
    if (tipped && tipped.contains(event.target as Node)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
    tipped = null;
  };
  window.addEventListener("click", swallow, true);
  const letGo = () => {
    if (held) {
      clearTimeout(held.timer);
      held = null;
    }
  };
  const touchDown = (event: PointerEvent) => {
    letGo();
    clearTimeout(fade);
    tipped = null;
    const el = (event.target as HTMLElement).closest<HTMLElement>("[data-tip]");
    if (event.pointerType !== "touch" || !el || el.closest(".re-shapes .item")) {
      return;
    }
    held = {
      x: event.clientX,
      y: event.clientY,
      timer: setTimeout(() => {
        held = null;
        show(el);
        tipped = el;
      }, TIP_HOLD_MS),
    };
  };
  const touchMove = (event: PointerEvent) => {
    if (held && Math.hypot(event.clientX - held.x, event.clientY - held.y) > 8) {
      letGo();
    }
  };
  const touchUp = (event: PointerEvent) => {
    letGo();
    if (event.pointerType === "touch" && shown) {
      fade = setTimeout(hide, 1500);
    }
  };
  root.addEventListener("pointerover", over);
  root.addEventListener("focusin", focus);
  root.addEventListener("pointerdown", hide);
  root.addEventListener("pointerdown", touchDown);
  root.addEventListener("pointermove", touchMove);
  root.addEventListener("pointerup", touchUp);
  root.addEventListener("pointercancel", touchUp);
  // (A finger's leave comes as it lifts: its tip stays its moment, see touchUp.)
  const leave = (event: PointerEvent) => event.pointerType !== "touch" && hide();
  root.addEventListener("pointerleave", leave);
  root.addEventListener("focusout", hide);
  return () => {
    letGo();
    clearTimeout(fade);
    window.removeEventListener("click", swallow, true);
    root.removeEventListener("pointerdown", touchDown);
    root.removeEventListener("pointermove", touchMove);
    root.removeEventListener("pointerup", touchUp);
    root.removeEventListener("pointercancel", touchUp);
    box.remove();
    root.removeEventListener("pointerover", over);
    root.removeEventListener("focusin", focus);
    root.removeEventListener("pointerdown", hide);
    root.removeEventListener("pointerleave", leave);
    root.removeEventListener("focusout", hide);
  };
}

// ---------- Menus ----------

export type MenuItem =
  | "-"
  | {
      icon?: IconName;
      label: string;
      key?: string;
      run?: () => void;
      /** A menu of its own, opened beside it. */
      items?: MenuItem[];
      disabled?: boolean;
      /** Kept open after it runs (a second click to be sure). */
      keep?: boolean;
      /** The one in use (a tool): in the accent colour. */
      on?: boolean;
      /** Only told (a fact, not a choice): plain text, nothing to press. */
      info?: boolean;
    };

let openMenus: HTMLElement[] = [];

export function closeMenus() {
  dropMenus();
  menuOpener = null;
}

function dropMenus() {
  for (const menu of openMenus) {
    menu.remove();
  }
  openMenus = [];
}

/** The button whose menu is open (see menuToggle): set once it's open, cleared by any other opened. */
let menuOpener: HTMLElement | null = null;

/** A press anywhere (taken first, at the capture): the menus closed, unless it's on one, or on the button of the open one (its click closes it). */
export function pressedAt(target: HTMLElement) {
  if (target.closest(".re-menu") || (openMenus.length && menuOpener?.contains(target))) {
    return;
  }
  closeMenus();
}

/** A button that opens a menu: its click opens it, or closes it if it's open. */
export function menuToggle(button: HTMLElement, open: () => void | Promise<void>) {
  button.onclick = () => {
    if (openMenus.length && menuOpener === button) {
      closeMenus();
      return;
    }
    // Its opener once it's open (after what it waits for, the ⋯'s): another menu opened meanwhile isn't its.
    const opened = () => {
      if (openMenus.length) {
        menuOpener = button;
      }
    };
    const done = open();
    if (done instanceof Promise) {
      void done.then(opened);
    } else {
      opened();
    }
  };
}

/** A menu at (x, y) within `root` (px from its corner), as Owlbear's; gone on a click elsewhere or Esc. */
export function openMenu(root: HTMLElement, x: number, y: number, items: MenuItem[], level = 0): HTMLElement {
  if (level === 0) {
    dropMenus();
    menuOpener = null;
  } else {
    openMenus.splice(level).forEach((menu) => menu.remove());
  }
  const menu = document.createElement("div");
  menu.className = "re-menu glass";
  menu.setAttribute("role", "menu");
  const draw = () => {
    menu.innerHTML = items
      .map((item, i) =>
        item === "-"
          ? '<div class="sep" role="separator"></div>'
          : item.info
            ? `<div class="minfo">${esc(item.label)}</div>`
            : `<button type="button" role="menuitem" class="mi${item.items ? " more" : ""}${item.on ? " on" : ""}" data-i="${i}" ${item.disabled ? "disabled" : ""}${item.on ? ' aria-current="true"' : ""}>${item.icon ? icon(item.icon) : '<span class="ri"></span>'}<span class="ml">${esc(item.label)}</span>${item.key ? `<span class="mk">${esc(item.key)}</span>` : ""}</button>`
      )
      .join("");
  };
  draw();
  root.append(menu);
  openMenus.push(menu);
  const area = root.getBoundingClientRect();
  const [w, h] = [menu.offsetWidth, menu.offsetHeight];
  menu.style.left = `${Math.max(4, Math.min(area.width - w - 4, x))}px`;
  menu.style.top = `${Math.max(4, Math.min(area.height - h - 4, y))}px`;
  menu.onclick = (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button.mi");
    const item = button ? items[Number(button.dataset.i)] : null;
    if (!item || item === "-" || item.disabled) {
      return;
    }
    if (item.items) {
      openSub(button!, item.items);
      return;
    }
    item.run?.();
    if (item.keep) {
      draw();
    } else {
      closeMenus();
    }
  };
  /** Its own menu beside an item: at its right, or its left if there's no room; over it only if neither. */
  const openSub = (button: HTMLButtonElement, sub: MenuItem[]) => {
    const r = button.getBoundingClientRect();
    const box = openMenu(root, r.right - area.left + 2, r.top - area.top - 4, sub, level + 1);
    const w = box.offsetWidth;
    if (r.right - area.left + 2 + w > area.width - 4 && r.left - area.left - w - 2 >= 4) {
      box.style.left = `${r.left - area.left - w - 2}px`;
    }
    return box;
  };
  // Opened as the mouse comes over (a finger's press, its click opens it: what lands where the menu then is,
  // the finger let go, would be picked); not where it would cover the item itself (a click there picking
  // what's over it): a click opens it then.
  menu.onpointerover = (event) => {
    if (event.pointerType !== "mouse") {
      return;
    }
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button.mi");
    const item = button ? items[Number(button.dataset.i)] : null;
    if (item && item !== "-" && item.items && !item.disabled) {
      const box = openSub(button!, item.items);
      const [a, b] = [box.getBoundingClientRect(), button!.getBoundingClientRect()];
      if (a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top) {
        openMenus.splice(level + 1).forEach((m) => m.remove());
      }
    }
  };
  (menu.querySelector("button.mi:not([disabled])") as HTMLButtonElement | null)?.focus({ preventScroll: true });
  return menu;
}

// ---------- The pieces ----------

/** Icon buttons side by side, one of them on: [value, icon, name, what it does?]. */
const seg = (name: string, options: [string, IconName, string, string?][], value: string) =>
  `<span class="seg" role="group" data-seg="${name}">${options
    .map(([v, ic, label, sub]) => `<button type="button" class="ib sm${v === value ? " on" : ""}" data-v="${v}" aria-pressed="${v === value}" ${tip(label, sub)}>${icon(ic)}</button>`)
    .join("")}</span>`;

/** What a row of buttons does when one is pressed. */
function onSeg(el: HTMLElement, name: string, f: (v: string) => void) {
  for (const button of el.querySelectorAll<HTMLButtonElement>(`[data-seg="${name}"] button`)) {
    button.onclick = () => {
      if (!button.classList.contains("on")) {
        f(button.dataset.v!);
      }
    };
  }
}

/**
 * A row of buttons' stand-in in the touch layout (see the CSS: one or the other shown, right after the
 * row): one button with the one in use, its menu (their icons and names) over the bar.
 */
const segPick = (name: string, options: [string, IconName, string, string?][], value: string) => {
  const on = options.find(([v]) => v === value) ?? options[0];
  return `<button type="button" class="field under segpick" data-segpick="${name}" aria-haspopup="menu" ${tip(on[2])}>${icon(on[1])}${icon("expand", 180)}</button>`;
};

function onSegPick(el: HTMLElement, name: string, options: [string, IconName, string, string?][], value: string, f: (v: string) => void) {
  const button = el.querySelector<HTMLButtonElement>(`[data-segpick="${name}"]`)!;
  menuToggle(button, () => {
    const root = el.closest<HTMLElement>(".re-map");
    if (!root) {
      return;
    }
    const [r, area] = [button.getBoundingClientRect(), root.getBoundingClientRect()];
    const menu = openMenu(
      root,
      r.left - area.left,
      r.top - area.top,
      options.map(([v, ic, label]) => ({ icon: ic, label, on: v === value, run: () => v !== value && f(v) }))
    );
    menu.style.top = `${Math.max(4, r.top - area.top - menu.offsetHeight - 6)}px`;
  });
}

/**
 * How a slider shows its value: always as many decimals as its step has (1.00, 1.25, 1.50), so they
 * don't come and go as it's moved; and room for its longest (in ch, with tabular digits), so the width
 * of what shows it doesn't change either and move what's beside.
 */
type SliderValue = { format: (v: number) => string; width: string };
function sliderValue(input: HTMLInputElement): SliderValue {
  const steps = stepsOf(input);
  if (steps) {
    return { format: fmt, width: `${Math.max(...steps.map((v) => fmt(v).length))}ch` };
  }
  const min = Number(input.min);
  const max = Number(input.max);
  const step = Number(input.step) || 1;
  const decimals = (String(step).split(".")[1] ?? "").length;
  const format = (v: number) => v.toFixed(decimals);
  let longest = 1;
  for (let i = 0, v = min; v <= max + 1e-9 && i < 1000; i++, v = min + i * step) {
    longest = Math.max(longest, format(v).length);
  }
  return { format, width: `${longest}ch` };
}

/** The same, from a slider's HTML (see rangeHtml), for its button in the bar and the box under it. */
const sliderValues = new Map<string, SliderValue>();
function sliderValueOf(html: string): SliderValue {
  let value = sliderValues.get(html);
  if (!value) {
    const box = document.createElement("template");
    box.innerHTML = html;
    const input = box.content.querySelector<HTMLInputElement>('input[type="range"]');
    value = input ? sliderValue(input) : { format: fmt, width: "auto" };
    sliderValues.set(html, value);
  }
  return value;
}

/** A slider's own stops (`data-steps`: values not evenly apart, its positions their indexes), if it has them. */
const stepsOf = (input: HTMLInputElement) => (input.dataset.steps ? input.dataset.steps.split(",").map(Number) : null);

/** Where a slider stands for a value (with stops, the nearest one's; the value read out, not its place). */
function toSlider(input: HTMLInputElement, v: number): string {
  const steps = stepsOf(input);
  if (!steps) {
    return String(v);
  }
  input.setAttribute("aria-valuetext", fmt(v));
  const k = steps.reduce((best, s, i) => (Math.abs(s - v) < Math.abs(steps[best] - v) ? i : best), 0);
  return String(k);
}

/** The value where a slider stands (with stops, read out as it). */
function fromSlider(input: HTMLInputElement): number {
  const steps = stepsOf(input);
  if (!steps) {
    return Number(input.value);
  }
  const v = steps[Math.round(Number(input.value))];
  input.setAttribute("aria-valuetext", fmt(v));
  return v;
}

/** A slider, set as it's moved; `done` after each move. */
function bindRange(el: HTMLElement, key: string, get: () => number, set: (v: number) => void, done: () => void) {
  const input = el.querySelector<HTMLInputElement>(`[data-k="${key}"]`);
  if (!input) {
    return;
  }
  const show = el.querySelector<HTMLElement>(`[data-v="${key}"]`);
  input.value = toSlider(input, get());
  const shown = sliderValue(input);
  if (show) {
    show.style.minWidth = shown.width;
    show.textContent = shown.format(get());
  }
  input.oninput = () => {
    set(fromSlider(input));
    if (show) {
      show.textContent = shown.format(fromSlider(input));
    }
    done();
  };
}

/**
 * A step to undo taken once, at the first change after it's armed (entering
 * a field, pressing a slider): only entering it, nothing to undo.
 */
function undoOnce(ed: ReliefEditor) {
  let armed = true;
  return {
    arm: () => (armed = true),
    take: () => {
      if (armed) {
        ed.pushUndo();
        armed = false;
      }
    },
  };
}

/** A shape's name: as long as it can be. */
export const NAME_MAX = 40;

/**
 * A number field: text (not the browser's number field: its arrows, and what
 * it lets be typed, differ from one to another) that takes only a number's
 * characters, kept between its limits.
 */
const numField = (key: string, label: string, min: number, max: number, int = false) =>
  `<input type="text" class="num" inputmode="${int ? "numeric" : "decimal"}" maxlength="8" autocomplete="off" spellcheck="false" data-k="${key}" data-min="${min}" data-max="${max}"${int ? " data-int" : ""} aria-label="${esc(label)}" />`;

/** A height's field: ±HEIGHT_LIMIT. */
const heightField = (key: string, label: string) => numField(key, label, -HEIGHT_LIMIT, HEIGHT_LIMIT);

/** A value kept within a field's limits. */
function within(input: HTMLInputElement, v: number): number {
  const [min, max] = [Number(input.dataset.min ?? -Infinity), Number(input.dataset.max ?? Infinity)];
  const n = input.dataset.int !== undefined ? Math.round(v) : v;
  return Math.max(min, Math.min(max, n));
}

/** What's typed in a number field, cleaned (only a number's characters; a comma a point): its number, or null while it isn't one yet. */
function readNumber(input: HTMLInputElement): number | null {
  const int = input.dataset.int !== undefined;
  const min = Number(input.dataset.min ?? -Infinity);
  let text = input.value.replace(/,/g, ".").replace(int ? /[^\d-]/g : /[^\d.-]/g, "");
  // A minus only first (and only where it can be), a point only once.
  text = (text.startsWith("-") && min < 0 ? "-" : "") + text.replace(/-/g, "");
  const dot = text.indexOf(".");
  if (dot >= 0) {
    text = text.slice(0, dot + 1) + text.slice(dot + 1).replace(/\./g, "");
  }
  if (text !== input.value) {
    const at = Math.max(0, (input.selectionStart ?? text.length) - (input.value.length - text.length));
    input.value = text;
    input.setSelectionRange(at, at);
  }
  const v = Number(text);
  return text === "" || text === "-" || text === "." || text === "-." || !Number.isFinite(v) ? null : within(input, v);
}

/** A number field: the relief changed as it's typed, a step to undo from its first change. */
function bindNumber(el: HTMLElement, ed: ReliefEditor, key: string, get: () => number, set: (v: number) => void, changed = () => ed.changed()) {
  const input = el.querySelector<HTMLInputElement>(`[data-k="${key}"]`);
  if (!input) {
    return;
  }
  input.value = String(get());
  const step = undoOnce(ed);
  input.onfocus = () => {
    step.arm();
    // All of it picked, ready to be typed over (not a drag across it and into the labels beside).
    requestAnimationFrame(() => document.activeElement === input && input.select());
  };
  input.oninput = () => {
    const v = readNumber(input);
    if (v !== null) {
      step.take();
      set(v);
      changed();
    }
  };
  // Left: what it is (within its limits, or as it was if it was left empty).
  input.onchange = () => (input.value = String(get()));
}

/** A number in its box with − and + (no browser arrows), each a step of `by`; `extra`: what else sets it, in the box past a line. */
const stepper = (field: string, key: string, by: number, t: T, extra = "") =>
  `<span class="numbox">${field}<button type="button" class="ib sm" data-by="${-by}" data-for="${key}" ${tip(t("relief.less"))}>${icon("minus")}</button><button type="button" class="ib sm" data-by="${by}" data-for="${key}" ${tip(t("relief.plus"))}>${icon("plus")}</button>${extra ? `<span class="nsep"></span>${extra}` : ""}</span>`;

/** A stepper's field, and its −/+ (each a step to undo, when it changes anything). */
function bindStepper(el: HTMLElement, ed: ReliefEditor, key: string, get: () => number, set: (v: number) => void, changed = () => ed.changed()) {
  bindNumber(el, ed, key, get, set, changed);
  const input = el.querySelector<HTMLInputElement>(`[data-k="${key}"]`);
  if (!input) {
    return;
  }
  for (const button of el.querySelectorAll<HTMLButtonElement>(`[data-for="${key}"]`)) {
    button.onclick = () => {
      // Tried first: nothing changed (at its least, or its most), no step to undo.
      const before = get();
      const next = within(input, before + Number(button.dataset.by));
      set(next);
      const after = get();
      if (after === before) {
        return;
      }
      set(before);
      ed.pushUndo();
      set(next);
      input.value = String(after);
      changed();
    };
  }
}

/** The thinnest a slab can be (cells). */
const MIN_SLAB = 0.05;

/** A soft edge's widths (cells), finer where it's narrow: its slider's stops. */
export const SOFT_STEPS = [0, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8];

/** A slider from a wall (0) to a soft edge, an icon at each end. */
const edgeSlider = (t: T, key: string) =>
  `<span class="slider"><span class="end" ${tip(t("relief.edge.wall"), t("relief.edge.wallHint"))}>${icon("edge-wall")}</span><input type="range" min="0" max="${SOFT_STEPS.length - 1}" step="1" data-steps="${SOFT_STEPS}" data-k="${key}" aria-label="${esc(t("relief.shape.edge"))}" /><span class="end" ${tip(t("relief.edge.soft"), t("relief.edge.softHint"))}>${icon("edge-soft")}</span></span>`;

// ---------- Tools ----------

/**
 * The tools' column: an icon each, its name, key and what it does on the pointer. The shape tools
 * share one button, the last of them used: a click takes it, and held (or clicked with it in hand,
 * or right-clicked) it opens the menu of all of them, `menu` opening it beside it.
 */
export function renderTools(el: HTMLElement, ed: ReliefEditor, t: T, onTool: (id: ToolId) => void, menu: (button: HTMLElement, items: MenuItem[]) => void) {
  if (DRAW_TOOLS.includes(ed.tool)) {
    lastDraw = ed.tool;
  }
  const button = (tool: ToolDef, group: boolean) =>
    `<button type="button" class="ib${ed.tool === tool.id ? " on" : ""}${group ? " group" : ""}" data-tool="${tool.id}" aria-pressed="${ed.tool === tool.id}"${group ? ' aria-haspopup="menu"' : ""} ${tip(t(toolLabel(tool.id)), group ? `${t(toolHint(tool.id))} ${t("relief.drawMore")}` : t(toolHint(tool.id)), tool.key.toUpperCase(), "right")}>${icon(tool.icon)}</button>`;
  el.innerHTML = TOOLS.map((tool) =>
    tool === null
      ? '<div class="hsep" role="separator"></div>'
      : DRAW_TOOLS.includes(tool.id)
        ? tool.id === DRAW_TOOLS[0]
          ? button(TOOL_LIST.find((x) => x.id === lastDraw)!, true)
          : ""
        : button(tool, false)
  ).join("");
  const drawMenu = (): MenuItem[] =>
    TOOL_LIST.filter((tool) => DRAW_TOOLS.includes(tool.id)).map((tool) => ({
      icon: tool.icon,
      label: t(toolLabel(tool.id)),
      on: ed.tool === tool.id,
      key: tool.key.toUpperCase(),
      run: () => onTool(tool.id),
    }));
  for (const b of el.querySelectorAll<HTMLButtonElement>("[data-tool]")) {
    if (!b.classList.contains("group")) {
      b.onclick = () => onTool(b.dataset.tool as ToolId);
      continue;
    }
    // Held: the menu, and the click that ends the press does nothing more.
    let timer = 0;
    let held = false;
    // Its menu open at the press (closed by it, see session's outside): the click only closes it.
    let wasOpen = false;
    b.onpointerdown = () => {
      held = false;
      wasOpen = !!document.querySelector(".re-menu");
      timer = window.setTimeout(() => {
        held = true;
        menu(b, drawMenu());
      }, HOLD_MS);
    };
    b.onpointerup = b.onpointerleave = () => clearTimeout(timer);
    b.onclick = () => {
      // Once: a keyboard click has no press before it.
      const skip = held || wasOpen;
      held = wasOpen = false;
      if (skip) {
        return;
      }
      if (ed.tool === lastDraw) {
        menu(b, drawMenu());
      } else {
        onTool(lastDraw);
      }
    };
    b.oncontextmenu = (event) => {
      event.preventDefault();
      clearTimeout(timer);
      menu(b, drawMenu());
    };
  }
}

/** How long (ms) a finger held on a row of the list opens what its right click does. */
const ROW_HOLD_MS = 550;

/** A finger on a row (see holdRow): kept for the list, not the row (it's drawn again by what the hold does); off on any lift. */
let rowTouched = false;
let rowLiftInstalled = false;

/**
 * The click that ends a finger's hold (a row's, the map's), dropped wherever it lands: what the hold did
 * (the list closed, the panel shown) may have put a button under that finger.
 */
let swallowing = false;
let swallowInstalled = false;
export function swallowNextClick() {
  swallowing = true;
  if (swallowInstalled) {
    return;
  }
  swallowInstalled = true;
  document.addEventListener(
    "click",
    (event) => {
      if (swallowing) {
        swallowing = false;
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    true
  );
  // A new press: the hold's click didn't come (or went): nothing more dropped.
  document.addEventListener("pointerdown", () => (swallowing = false), true);
}

/**
 * A row held by a finger: `held`, as its right click (our own timer: an iPhone sends no contextmenu, an
 * Android one does, then taken as this). The click that ends the press does nothing more.
 */
function holdRow(row: HTMLElement, held: () => void) {
  if (!rowLiftInstalled) {
    rowLiftInstalled = true;
    for (const type of ["pointerup", "pointercancel"]) {
      document.addEventListener(type, () => (rowTouched = false), true);
    }
  }
  let timer = 0;
  let start: [number, number] | null = null;
  row.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "touch") {
      return;
    }
    rowTouched = true;
    start = [event.clientX, event.clientY];
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      swallowNextClick();
      held();
    }, ROW_HOLD_MS);
  });
  row.addEventListener("pointermove", (event) => {
    if (start && Math.hypot(event.clientX - start[0], event.clientY - start[1]) > 8) {
      clearTimeout(timer);
    }
  });
  const up = () => {
    clearTimeout(timer);
    start = null;
    rowTouched = false;
  };
  row.addEventListener("pointerup", up);
  row.addEventListener("pointercancel", up);
  // A finger's: the timer's (the right click's own handlers not run again).
  row.addEventListener(
    "contextmenu",
    (event) => {
      if (rowTouched || swallowing) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    true
  );
}

/** The tools as a menu (the column's stand-in on a narrow map). */
export function toolsMenu(ed: ReliefEditor, t: T, onTool: (id: ToolId) => void, hand?: { on: boolean; take: () => void }): MenuItem[] {
  const tools = TOOLS.map((tool): MenuItem =>
    tool === null
      ? "-"
      : { icon: tool.icon, label: t(toolLabel(tool.id)), on: ed.tool === tool.id && !hand?.on, key: tool.key.toUpperCase(), run: () => onTool(tool.id) }
  );
  return hand ? [{ icon: "hand", label: t("relief.hand"), on: hand.on, run: hand.take }, "-", ...tools] : tools;
}

/** The tool in hand, as the button that opens that menu shows it. */
export function toolButton(ed: ReliefEditor, t: T): string {
  const tool = TOOL_LIST.find((x) => x.id === ed.tool)!;
  return `${icon(tool.icon)}<span class="sr">${esc(t(toolLabel(tool.id)))}</span>`;
}

/** Every key of the tool in hand, and those for everything. */
/** What a finger does (the touch layout's help, in place of the keys'). */
export function gesturesHtml(t: T): string {
  const list = (["hold", "holdVertex", "two", "three", "hand", "second", "double", "more"] as const).map((g) => `<dt>${esc(t(`relief.gesture.${g}`))}</dt><dd>${esc(t(`relief.gesture.${g}Do`))}</dd>`).join("");
  // Its own ✕ (a finger has no Esc).
  return `<div class="re-pophead"><p class="ptitle">${esc(t("relief.gestures"))}</p><button type="button" class="ib sm" data-k="popClose" aria-label="${esc(t("relief.close"))}">${icon("close")}</button></div><dl>${list}</dl>`;
}

export function shortcutsHtml(ed: ReliefEditor, t: T): string {
  const tool = TOOL_LIST.find((x) => x.id === ed.tool)!;
  const list = (keys: [TranslationKey, TranslationKey][]) => keys.map(([k, v]) => `<dt>${esc(t(k))}</dt><dd>${esc(t(v))}</dd>`).join("");
  return `<p class="ptitle">${esc(t(toolLabel(tool.id)))} <span class="key">${tool.key.toUpperCase()}</span></p><dl>${list(tool.keys)}</dl>
    <p class="ptitle">${esc(t("relief.shortcutsAll"))}</p><dl>${list(GENERAL_KEYS)}</dl>`;
}

// ---------- What the keys do now (the chip over the map) ----------

/**
 * What's being done right now measured (a rectangle's size, how far what's dragged went, a side of an
 * outline being clicked), cells and the scene's measure (`unit`): empty when nothing is.
 */
function measureOf(ed: ReliefEditor, t: T, unit: (cells: number) => string): string {
  const length = (d: number) => `${fmt(d)} (${unit(d)})`;
  if (ed.shape?.origin && (ed.tool === "rect" || ed.tool === "ellipse")) {
    const [w, h] = [Math.abs(ed.shape.end.x - ed.shape.start.x), Math.abs(ed.shape.end.y - ed.shape.start.y)];
    return t("relief.measure.size", { w: fmt(w), h: fmt(h), uw: unit(w), uh: unit(h) });
  }
  if (ed.drawing?.length && ed.cursor) {
    const last = ed.data.verts[ed.drawing[ed.drawing.length - 1]];
    return last ? t("relief.measure.side", { d: length(Math.hypot(ed.cursor.x - last.x, ed.cursor.y - last.y)) }) : "";
  }
  if (ed.stroke) {
    return t("relief.measure.width", { d: length(ed.settings.shapeRadius * 2) });
  }
  // A door drawn, or one of its ends dragged: how wide it is.
  const door = ed.doorDraw ?? (ed.doorGrab?.moved && ed.doorGrab.end !== "body" ? ed.data.doors?.[ed.doorGrab.i] : null);
  if (door) {
    return t("relief.measure.width", { d: length(Math.hypot(door.b[0] - door.a[0], door.b[1] - door.a[1])) });
  }
  const m = ed.xf ? ed.xfMap : null;
  if (ed.xf && m) {
    if (ed.xf.kind === "move") {
      return t("relief.measure.moved", { d: length(Math.hypot(m[4], m[5])) });
    }
    if (ed.xf.kind === "rotate") {
      return t("relief.measure.turned", { a: String(Math.round((Math.atan2(m[1], m[0]) * 180) / Math.PI)) });
    }
    return t("relief.measure.scaled", { k: fmt(Math.round(Math.hypot(m[0], m[1]) * 100) / 100) });
  }
  const moved = ed.dragMoved();
  return moved !== null ? t("relief.measure.moved", { d: length(moved) }) : "";
}

/**
 * What the keys do in what's being done right now (a rectangle being drawn,
 * an outline being clicked, the brush painting...), with its measure first,
 * as a line: empty when nothing is.
 */
export function liveHint(ed: ReliefEditor, t: T, unit: (cells: number) => string = fmt, withKeys = true): string {
  const measure = measureOf(ed, t, unit);
  // A finger's: what to do, without the keys (Esc's the bar's ✕ then).
  if (!withKeys && (ed.skinPick !== null || ed.doorPick !== null)) {
    return measure || t("relief.shape.pickingTouch");
  }
  const keys = withKeys ? keysHint(ed, t) : "";
  return measure && keys ? `${measure}  ·  ${keys}` : measure || keys;
}

/** What the keys do in what's being done right now (see liveHint). */
function keysHint(ed: ReliefEditor, t: T): string {
  const pairs = (list: [TranslationKey, TranslationKey][]) => list.map(([k, v]) => `${t(k)}: ${t(v)}`).join(" · ");
  if (ed.skinPick !== null || ed.doorPick !== null) {
    return `${t("relief.shape.picking")} · ${t("relief.key.escape")}: ${t("relief.key.cancelDo")}`;
  }
  if (ed.shape) {
    if (ed.tool === "rect") {
      return pairs([["relief.key.shiftDrag", "relief.key.square"], ["relief.key.altDrag", "relief.key.altDragDo"]]);
    }
    if (ed.tool === "ellipse") {
      return pairs([["relief.key.shiftDrag", "relief.key.circle"], ["relief.key.altDrag", "relief.key.altDragDo"]]);
    }
    return "";
  }
  if (ed.drawing) {
    return pairs([
      ["relief.key.close", "relief.key.closeDo"],
      ["relief.key.backspace", "relief.key.backspaceDo"],
      ["relief.key.shift", "relief.key.freeDo"],
      ["relief.key.escape", "relief.key.cancelDo"],
    ]);
  }
  if (ed.stroke) {
    return ed.settings.rollerMode === "cut" ? "" : pairs([["relief.key.alt", "relief.key.altCutsDo"]]);
  }
  if (ed.knife || ed.doorDraw || (ed.doorGrab && ed.doorGrab.end !== "body")) {
    return pairs([["relief.key.shift", "relief.key.by15Do"]]);
  }
  if (ed.xf && ed.xf.kind !== "move") {
    return pairs([["relief.key.shift", ed.xf.kind === "rotate" ? "relief.key.by15Do" : "relief.key.proportionDo"]]);
  }
  if (ed.levelPick) {
    return t("relief.brush.levelPickHint");
  }
  if (ed.brushing) {
    return pairs(ed.settings.brushMode === "flatten" ? [["relief.key.altFlatten", "relief.key.altFlattenDo"]] : [["relief.key.ctrlPaint", "relief.key.ctrlPaintDo"]]);
  }
  // Picking vertices, the pointer still: what a click adds there (a vertex on a side, a height point inside an inclined shape).
  if (ed.tool === "edit" && ed.settings.pickMode !== "shapes" && !ed.drag && !ed.box) {
    if (ed.ghost) {
      return pairs([["relief.key.clickSide", "relief.key.clickSideDo"]]);
    }
    const s = ed.data.shapes[ed.hover];
    const focus = ed.focusShapes();
    if (s && (!focus || focus.has(ed.hover))) {
      return s.kind === "slope" ? pairs([["relief.key.dblInclined", "relief.key.dblInclinedDo"], ["relief.key.altClick", "relief.key.altClickDo"]]) : focus ? t("relief.key.pointsNeedInclined") : "";
    }
  }
  // A ramp picked alone: its arrow's ends can be dragged (with any tool).
  const one = ed.sel?.kind === "shape" && !ed.sel.more?.length ? ed.data.shapes[ed.sel.i] : null;
  if (one?.kind === "ramp" && one.ramp && !ed.drag && !ed.box) {
    return t("relief.key.rampArrow");
  }
  return "";
}

// ---------- The tool's options (the top bar's middle) ----------

/** A slider kept under the bar: its button in the bar shows its name and value, a click opens it. */
type Under = { html: string; get: () => number; set: (v: number) => void };

/** The slider open under the bar (its key), kept through the bar's redraws. */
let underOpen: string | null = null;

/** A slider's button in the bar: its icon, its name (dropped when the bar is narrow) and its value. */
const underButton = (key: string, ic: IconName, label: string, hint = "", keys = "") =>
  `<button type="button" class="field under" data-under="${key}" aria-expanded="false" ${tip(label, hint, keys)}>${icon(ic)}<span class="pl">${esc(label)}</span><span class="pv" data-v="${key}"></span>${icon("expand")}</button>`;

const rangeHtml = (key: string, label: string, min: number, max: number, step: number) =>
  `<span class="slider"><input type="range" min="${min}" max="${max}" step="${step}" data-k="${key}" aria-label="${esc(label)}" /><span class="sv" data-v="${key}"></span></span>`;

/** The box under the bar, made the first time. */
function underBox(ui: HTMLElement): HTMLElement {
  let box = ui.querySelector<HTMLElement>(":scope > .re-under");
  if (!box) {
    box = document.createElement("div");
    box.className = "re-under glass";
    box.hidden = true;
    ui.append(box);
    // A press anywhere else, or Esc, closes it. Its editor gone (another image's taken its place), let go.
    const outside = (event: PointerEvent) => {
      if (!ui.isConnected) {
        document.removeEventListener("pointerdown", outside, true);
        return;
      }
      const target = event.target as Element | null;
      if (!box!.hidden && !box!.contains(target) && !target?.closest?.("[data-under]")) {
        closeUnder(ui);
      }
    };
    document.addEventListener("pointerdown", outside, true);
    box.addEventListener("keydown", (event) => {
      if (event.key === "Escape" || event.key === "Enter") {
        event.stopPropagation();
        event.preventDefault();
        const key = underOpen;
        closeUnder(ui);
        ui.querySelector<HTMLElement>(`[data-under="${key}"]`)?.focus();
      }
    });
  }
  return box;
}

function closeUnder(ui: HTMLElement) {
  underOpen = null;
  const box = ui.querySelector<HTMLElement>(":scope > .re-under");
  if (box) {
    box.hidden = true;
    box.innerHTML = "";
  }
  for (const button of ui.querySelectorAll<HTMLElement>("[data-under]")) {
    button.classList.remove("on");
    button.setAttribute("aria-expanded", "false");
  }
}

/** The bar's slider buttons: their values, a click opening (or closing) each; the one open kept open. */
function bindUnders(el: HTMLElement, unders: Record<string, Under>, saved: () => void) {
  const ui = el.closest<HTMLElement>(".re-ui");
  for (const button of el.querySelectorAll<HTMLButtonElement>("[data-under]")) {
    const key = button.dataset.under!;
    const u = unders[key];
    const value = button.querySelector<HTMLElement>(".pv")!;
    const shown = sliderValueOf(u.html);
    value.style.minWidth = shown.width;
    value.textContent = shown.format(u.get());
    button.onclick = () => {
      if (!ui) {
        return;
      }
      if (underOpen === key) {
        closeUnder(ui);
      } else {
        openUnder(ui, button, key, u, saved);
      }
    };
  }
  if (!ui) {
    return;
  }
  const open = underOpen;
  const button = open ? el.querySelector<HTMLButtonElement>(`[data-under="${open}"]`) : null;
  if (!open || !button) {
    closeUnder(ui);
    return;
  }
  const box = underBox(ui);
  if (box.dataset.key === open && !box.hidden) {
    // Already open: only its value (the slider may be in hand).
    const input = box.querySelector<HTMLInputElement>("input")!;
    const u = unders[open];
    if (document.activeElement !== input) {
      input.value = toSlider(input, u.get());
      box.querySelector<HTMLElement>(".sv")!.textContent = sliderValueOf(u.html).format(u.get());
    }
    button.classList.add("on");
    button.setAttribute("aria-expanded", "true");
    place(ui, box, button);
  } else {
    openUnder(ui, button, open, unders[open], saved);
  }
}

function openUnder(ui: HTMLElement, button: HTMLElement, key: string, u: Under, saved: () => void) {
  closeUnder(ui);
  underOpen = key;
  const box = underBox(ui);
  box.dataset.key = key;
  box.innerHTML = u.html;
  box.hidden = false;
  button.classList.add("on");
  button.setAttribute("aria-expanded", "true");
  bindRange(box, key, u.get, u.set, () => {
    saved();
    const value = ui.querySelector<HTMLElement>(`[data-under="${key}"] .pv`);
    if (value) {
      value.textContent = sliderValueOf(u.html).format(u.get());
    }
  });
  place(ui, box, button);
  box.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true });
}

/** The slider open under the bar, put back under its button (the bar laid out again). */
export function placeUnder(ui: HTMLElement) {
  const box = ui.querySelector<HTMLElement>(":scope > .re-under");
  const button = underOpen ? ui.querySelector<HTMLElement>(`[data-under="${underOpen}"]`) : null;
  if (box && !box.hidden && button) {
    place(ui, box, button);
  }
}

/** Under the bar, centred on its button, inside the map. */
function place(ui: HTMLElement, box: HTMLElement, button: HTMLElement) {
  const area = ui.getBoundingClientRect();
  const b = button.getBoundingClientRect();
  const bar = button.closest(".re-top, .re-optbar")?.getBoundingClientRect() ?? b;
  const left = b.left + b.width / 2 - box.offsetWidth / 2 - area.left;
  box.style.left = `${Math.max(8, Math.min(area.width - box.offsetWidth - 8, left))}px`;
  // The options' bar at the bottom (touch layout): over it.
  const over = !!ui.closest(".re-touch") && !!button.closest(".re-optbar");
  box.style.top = over ? `${bar.top - area.top - box.offsetHeight - 6}px` : `${bar.bottom - area.top + 6}px`;
}

export function renderOptions(el: HTMLElement, ed: ReliefEditor, t: T) {
  const s = ed.settings;
  const saved = () => ed.host.saveSettings();
  const unders: Record<string, Under> = {};
  // Taking a shape's texture from the map: that, whatever the tool, till it's done or let go.
  if (ed.skinPick !== null || ed.doorPick !== null) {
    const s = ed.skinPick !== null ? ed.data.shapes[ed.skinPick] : undefined;
    const door = ed.doorPick !== null ? ed.data.doors?.[ed.doorPick] : undefined;
    const name = s ? nameOf(t, s, ed.skinPick!) : door ? door.name || t("relief.door.name", { n: ed.doorPick! + 1 }) : "";
    // The touch layout's: its ✕ first (always in sight), the name shorter, cut if it doesn't fit (see the CSS).
    el.innerHTML = `<button type="button" class="ib sm re-touchonly" data-k="cancelSkin" aria-label="${esc(t("relief.cancel"))}">${icon("close")}</button>${icon("texture")}<span class="opt-label re-desktoponly">${esc(t("relief.taking", { name }))}</span><span class="opt-label re-touchonly re-cut">${esc(t("relief.takingShort", { name }))}</span><button type="button" class="field re-desktoponly" data-k="cancelSkin" ${tip(t("relief.key.cancelDo"), "", "Esc")}>${esc(t("relief.cancel"))}</button>`;
    for (const button of el.querySelectorAll<HTMLButtonElement>('[data-k="cancelSkin"]')) button.onclick = () => {
      ed.skinPick = null;
      ed.doorPick = null;
      ed.skinBox = null;
      ed.host.showProps();
      ed.host.redraw();
    };
    bindUnders(el, unders, saved);
    return;
  }
  if (ed.tool === "edit") {
    el.innerHTML = seg(
      "pick",
      [
        ["shapes", "pick-shapes", t("relief.pick.shapes"), t("relief.pick.shapesHint")],
        ["points", "pick-points", t("relief.pick.points"), t("relief.pick.pointsHint")],
      ],
      s.pickMode === "points" ? "points" : "shapes"
    );
    onSeg(el, "pick", (v) => {
      s.pickMode = v as PickMode;
      saved();
      ed.host.showProps();
      ed.host.redraw();
    });
    bindUnders(el, unders, saved);
    return;
  }
  if (ed.tool === "brush") {
    const modes = BRUSHES.map((b, i): [string, IconName, string, string] => [b, b as IconName, `${t(`relief.brush.${b}` as TranslationKey)} (${i + 1})`, t(`relief.brush.${b}Text` as TranslationKey)]);
    unders.radius = { html: rangeHtml("radius", t("relief.size"), 0.25, 6, 0.25), get: () => s.radius, set: (v) => (s.radius = v) };
    unders.strength = { html: rangeHtml("strength", t("relief.brush.strength"), 0.1, 2, 0.1), get: () => s.strength, set: (v) => (s.strength = v) };
    // In the touch layout, the five in one button (their names without the keys).
    const named = BRUSHES.map((b): [string, IconName, string] => [b, b as IconName, t(`relief.brush.${b}` as TranslationKey)]);
    el.innerHTML = `${seg("mode", modes, s.brushMode)}${segPick("mode", named, s.brushMode)}
      ${underButton("radius", "size", t("relief.size"), "", "[ ]")}
      ${
        s.brushMode === "flatten"
          ? // The level: −/+ round the number, the eyedropper inside its box (it takes the number from the map).
            `<span class="sl" ${tip(t("relief.height"), t("relief.brush.levelHint"))}>${esc(t("relief.height"))}</span>${stepper(heightField("level", t("relief.height")), "level", 0.5, t, `<button type="button" class="ib sm pick${ed.levelPick ? " on" : ""}" data-k="levelPick" aria-pressed="${ed.levelPick}" ${tip(t("relief.brush.levelPick"), t("relief.brush.levelPickHint"), "Alt+clic")}>${icon("eyedropper")}</button>`)}`
          : underButton("strength", "strength", t("relief.brush.strength"))
      }
      <button type="button" class="field toggle${s.groundOnly ? " on" : ""}" data-k="ground" aria-pressed="${s.groundOnly}" ${tip(t("relief.brush.ground"), t("relief.brush.paintsHint"))}>${icon("terrain")}<span class="ct">${esc(t("relief.brush.ground"))}</span></button>`;
    const setMode = (v: string) => {
      s.brushMode = v as BrushKind;
      saved();
      ed.host.showProps();
    };
    onSeg(el, "mode", setMode);
    onSegPick(el, "mode", named, s.brushMode, setMode);
    const level = el.querySelector<HTMLInputElement>('[data-k="level"]');
    if (level) {
      level.value = String(s.level);
      level.oninput = () => {
        const v = readNumber(level);
        if (v !== null) {
          s.level = v;
          saved();
        }
      };
      level.onchange = () => (level.value = String(s.level));
      for (const button of el.querySelectorAll<HTMLButtonElement>('[data-for="level"]')) {
        button.onclick = () => {
          s.level = within(level, quarter(s.level + Number(button.dataset.by)));
          level.value = String(s.level);
          saved();
        };
      }
    }
    const picker = el.querySelector<HTMLButtonElement>('[data-k="levelPick"]');
    if (picker) {
      picker.onclick = () => {
        ed.levelPick = !ed.levelPick;
        ed.host.showProps();
        ed.host.redraw();
      };
    }
    el.querySelector<HTMLButtonElement>('[data-k="ground"]')!.onclick = () => {
      s.groundOnly = !s.groundOnly;
      saved();
      ed.host.showProps();
    };
    bindUnders(el, unders, saved);
    return;
  }
  if (ed.tool === "cut" || ed.tool === "door") {
    el.innerHTML = "";
    bindUnders(el, unders, saved);
    return;
  }
  if (ed.tool === "stamp") {
    const prefabs = PREFABS.map(({ id, icon: ic, label, hint }): [string, IconName, string, string] => [id, ic, t(label), t(hint)]);
    el.innerHTML = seg("stamp", prefabs, s.stamp) + segPick("stamp", prefabs, s.stamp);
    const setStamp = (v: string) => {
      s.stamp = v as PrefabId;
      saved();
      ed.host.showProps();
      ed.host.redraw();
    };
    onSeg(el, "stamp", setStamp);
    onSegPick(el, "stamp", prefabs, s.stamp, setStamp);
    bindUnders(el, unders, saved);
    return;
  }
  // The shape tools: the edge new shapes get; the roller what it does and its width too.
  const edge = t("relief.shape.edge");
  unders.lastSoft = {
    html: `<span class="slider"><span class="end" ${tip(t("relief.edge.wall"), t("relief.edge.wallHint"))}>${icon("edge-wall")}</span><input type="range" min="0" max="${SOFT_STEPS.length - 1}" step="1" data-steps="${SOFT_STEPS}" data-k="lastSoft" aria-label="${esc(edge)}" /><span class="end" ${tip(t("relief.edge.soft"), t("relief.edge.softHint"))}>${icon("edge-soft")}</span><span class="sv" data-v="lastSoft"></span></span>`,
    get: () => s.lastSoft,
    set: (v) => (s.lastSoft = v),
  };
  unders.shapeRadius = { html: rangeHtml("shapeRadius", t("relief.size"), 0.25, 5, 0.25), get: () => s.shapeRadius, set: (v) => (s.shapeRadius = v) };
  unders.lassoSmooth = { html: rangeHtml("lassoSmooth", t("relief.lasso.smooth"), 0, 3, 1), get: () => s.lassoSmooth, set: (v) => (s.lassoSmooth = v) };
  const rollers: [string, IconName, string, string][] = [
    ["new", "roller", t("relief.roller.new"), t("relief.roller.newHint")],
    ["grow", "plus", t("relief.roller.grow"), t("relief.roller.growHint")],
    ["cut", "minus", t("relief.roller.cut"), t("relief.roller.cutHint")],
  ];
  // A finger's stand-ins for the keys (see the CSS: only in the touch layout): a pen's outline closed (Enter),
  // its last point taken back (Backspace), dropped (Esc). A rectangle square, an ellipse round (Shift's, kept:
  // on every layout, to be turned off where it was turned on).
  const drawing = ed.tool === "polygon" && ed.drawing
    ? `<button type="button" class="field re-touchonly" data-k="penFinish" ${(ed.drawing.length < 3 ? "disabled " : "") + tip(t("relief.pen.finish"), "", "Enter")}>${icon("done")}<span>${esc(t("relief.pen.finish"))}</span></button><button type="button" class="ib sm re-touchonly" data-k="penBack" aria-label="${esc(t("relief.pen.back"))}" ${tip(t("relief.pen.back"), "", "⌫")}>${icon("undo")}</button><button type="button" class="ib sm re-touchonly" data-k="penCancel" aria-label="${esc(t("relief.pen.cancel"))}" ${tip(t("relief.pen.cancel"), "", "Esc")}>${icon("close")}</button>`
    : "";
  const square = ed.tool === "rect" || ed.tool === "ellipse"
    ? `<button type="button" class="field toggle${s.square ? " on" : ""}" data-k="square" aria-pressed="${s.square}" ${tip(t(ed.tool === "rect" ? "relief.squareOn" : "relief.circleOn"), "", "Shift")}>${icon(ed.tool === "rect" ? "rect" : "ellipse")}<span class="ct">${esc(t(ed.tool === "rect" ? "relief.squareOn" : "relief.circleOn"))}</span></button>`
    : "";
  el.innerHTML =
    drawing +
    square +
    (ed.tool === "paintShape" ? seg("roller", rollers, s.rollerMode) + segPick("roller", rollers, s.rollerMode) + underButton("shapeRadius", "size", t("relief.size")) : "") +
    (ed.tool === "lasso" ? underButton("lassoSmooth", "smooth", t("relief.lasso.smooth"), t("relief.lasso.smoothHint")) : "") +
    underButton("lastSoft", "edge-soft", edge, t("relief.shape.edgeHint"));
  const setRoller = (v: string) => {
    s.rollerMode = v as RollerMode;
    saved();
    ed.host.showProps();
  };
  onSeg(el, "roller", setRoller);
  if (ed.tool === "paintShape") {
    onSegPick(el, "roller", rollers, s.rollerMode, setRoller);
  }
  for (const [k, key] of [["penFinish", "Enter"], ["penBack", "Backspace"], ["penCancel", "Escape"]] as const) {
    const button = el.querySelector<HTMLButtonElement>(`[data-k="${k}"]`);
    if (button) {
      button.onclick = () => {
        ed.key({ key });
        ed.host.showProps();
        ed.host.redraw();
      };
    }
  }
  const squareButton = el.querySelector<HTMLButtonElement>('[data-k="square"]');
  if (squareButton) {
    squareButton.onclick = () => {
      s.square = !s.square;
      saved();
      ed.host.showProps();
    };
  }
  bindUnders(el, unders, saved);
}

// ---------- What's picked (the panel at the right) ----------

/** What's picked: its properties. Hidden while nothing is. `unit`: a height in the scene's own measure. */
export function renderProps(el: HTMLElement, ed: ReliefEditor, t: T, unit: (h: number) => string, folded: { body: boolean; look: boolean }) {
  el.hidden = !ed.sel;
  if (!ed.sel) {
    el.innerHTML = "";
  } else if (ed.sel.kind === "door") {
    doorProps(el, ed, t, unit);
  } else if (ed.sel.kind === "shape") {
    if (ed.sel.more?.length) {
      comboProps(el, ed, t, unit);
    } else {
      shapeProps(el, ed, t, unit, folded);
    }
  } else {
    pointProps(el, ed, t, unit);
  }
  // Closed (the touch layout's: see the CSS): nothing picked, as Esc.
  const head = ed.sel ? el.querySelector<HTMLElement>(".head") : null;
  if (head) {
    head.insertAdjacentHTML("beforeend", `<button type="button" class="ib sm re-propsclose" data-k="deselect" aria-label="${esc(t("relief.deselect"))}" ${tip(t("relief.deselect"), "", "Esc")}>${icon("close")}</button>`);
    head.querySelector<HTMLButtonElement>('[data-k="deselect"]')!.onclick = () => {
      ed.sel = null;
      ed.host.showProps();
      ed.host.redraw();
    };
  }
}

/** The height row: −¼, the number (its measure under it), +¼. */
const heightRow = (t: T, value: string, measure: string) =>
  `<div class="height"><button type="button" class="ib sm" data-step="-0.25" ${tip(t("relief.down"), "", "X")}>${icon("minus")}</button><span class="num">${value}<span class="unit">${esc(measure)}</span></span><button type="button" class="ib sm" data-step="0.25" ${tip(t("relief.up"), "", "Z")}>${icon("plus")}</button></div>`;

function bindSteps(el: HTMLElement, ed: ReliefEditor) {
  for (const button of el.querySelectorAll<HTMLButtonElement>("[data-step]")) {
    button.onclick = () => ed.raise(Number(button.dataset.step));
  }
}

const deleteButton = (t: T) => `<button type="button" class="ib sm" data-k="del" ${tip(t("relief.delete"), "", "Supr")}>${icon("delete")}</button>`;

/** A vertex, some vertices, or a height point picked: their height. */
function pointProps(el: HTMLElement, ed: ReliefEditor, t: T, unit: (h: number) => string) {
  const sel = ed.sel!;
  const [nv, np] = sel.kind === "verts" ? [sel.list.length, sel.points?.length ?? 0] : [0, 0];
  const title =
    sel.kind !== "verts" ? t(sel.kind === "vertex" ? "relief.vertex" : "relief.point") : np === 0 ? t("relief.vertices", { n: nv }) : nv === 0 ? t("relief.points", { n: np }) : t("relief.pickedMany", { n: nv + np });
  const targets = ed.targets();
  const same = targets.every((x) => x.h === targets[0].h);
  el.innerHTML = `
    <div class="head"><span class="ptitle grow" ${tip(title, t(sel.kind === "point" ? "relief.pointText" : "relief.vertexText"))}>${esc(title)}</span>${deleteButton(t)}</div>
    <div class="rows"><span class="l">${esc(t("relief.height"))}</span>${heightRow(t, heightField("h", t("relief.height")), same ? unit(targets[0].h) : "")}</div>`;
  const input = el.querySelector<HTMLInputElement>('[data-k="h"]')!;
  input.value = same ? String(targets[0].h) : "";
  input.placeholder = same ? "" : t("relief.varied");
  const step = undoOnce(ed);
  input.onfocus = step.arm;
  input.oninput = () => {
    const v = readNumber(input);
    if (v !== null) {
      step.take();
      for (const target of targets) {
        target.h = v;
      }
      ed.changed();
    }
  };
  input.onchange = () => (input.value = same || targets.every((x) => x.h === targets[0].h) ? String(targets[0].h) : "");
  bindSteps(el, ed);
  el.querySelector<HTMLButtonElement>('[data-k="del"]')!.onclick = () => ed.remove();
}

const DOOR_LOOKS: DoorLook[] = ["wood", "stone", "rubble", "earth", "flat", "blend", "stretch", "picture", "metal", "bars", "glass"];
const DOOR_OPENS: DoorOpens[] = ["swing", "slide", "lift", "vanish"];

/** A door picked: its fog door, its look, how it opens, its sizes, and whether it's secret. */
function doorProps(el: HTMLElement, ed: ReliefEditor, t: T, unit: (h: number) => string) {
  const i = (ed.sel as { i: number }).i;
  const d = ed.data.doors?.[i];
  if (!d) {
    el.hidden = true;
    return;
  }
  const opens = d.opens ?? "swing";
  const h = d.h ?? DOOR_H;
  const select = (key: string, label: TranslationKey, hint: TranslationKey, values: string[], value: string, text: (v: string) => string) =>
    `<span class="l" ${tip(t(label), t(hint))}>${esc(t(label))}</span><select class="field" data-k="${key}" aria-label="${esc(t(label))}">${values.map((v) => `<option value="${v}" ${v === value ? "selected" : ""}>${esc(text(v))}</option>`).join("")}</select>`;
  const linked = d.link ? t(d.link.kind === "obr" ? "relief.door.linkedObr" : "relief.door.linkedSmoke") : t("relief.door.unlinked");
  const link = d.link
    ? `<span class="muted grow">${esc(linked)}</span><button type="button" class="ib sm" data-k="unlink" ${tip(t("relief.door.unlink"), t("relief.door.unlinkHint"))}>${icon("close")}</button>`
    : `<span class="muted grow">${esc(linked)}</span><button type="button" class="field" data-k="link" ${tip(t("relief.door.link"), t("relief.door.linkHint"))}>${esc(t("relief.door.link"))}</button>`;
  el.innerHTML = `
    <div class="head"><input class="name" data-k="name" maxlength="${NAME_MAX}" autocomplete="off" value="${esc(d.name ?? "")}" placeholder="${esc(t("relief.door.name", { n: i + 1 }))}" ${tip(t("relief.shape.nameHint"))} />${deleteButton(t)}</div>
    <div class="rows">
      <span class="l" ${tip(t("relief.door.fog"), t("relief.door.fogHint"))}>${esc(t("relief.door.fog"))}</span><span class="line">${link}</span>
      ${ed.notice === "noFogDoor" ? `<span class="l"></span><p class="warn" role="status">${esc(t("relief.door.noFogDoor"))}</p>` : ""}
      ${select("look", "relief.door.look", "relief.door.lookHint", DOOR_LOOKS, d.look ?? "wood", (v) => t(`relief.door.look.${v}` as TranslationKey))}
      ${(d.look ?? "wood") === "picture" ? `<span class="l" ${tip(t("relief.door.picture"), t("relief.door.pictureHint"))}>${esc(t("relief.door.picture"))}</span><span class="line">${ed.doorPick === i ? `<span class="warn">${esc(t("relief.shape.picking"))}</span>` : `<button type="button" class="field" data-k="takePicture">${esc(t(d.picture ? "relief.shape.retake" : "relief.shape.take"))}</button>`}</span>` : ""}
      ${select("opens", "relief.door.opens", "relief.door.opensHint", DOOR_OPENS, opens, (v) => t(`relief.door.opens.${v}` as TranslationKey))}
      ${opens === "swing" ? `<span class="l" ${tip(t("relief.door.swing"), t("relief.door.swingHint"))}>${esc(t("relief.door.swing"))}</span><span class="line">${stepper(numField("swing", t("relief.door.swing"), 5, 180, true), "swing", 15, t)}<button type="button" class="ib sm" data-k="side" ${tip(t("relief.door.side"), t("relief.door.sideHint"))}>${icon("convert")}</button><button type="button" class="ib sm" data-k="hinge" ${tip(t("relief.door.hinge"), t("relief.door.hingeHint"))}>${icon("mirror")}</button></span>` : ""}
      <span class="l" ${tip(t("relief.door.h"), t("relief.door.hHint"))}>${esc(t("relief.door.h"))}</span><span class="line">${stepper(numField("dh", t("relief.door.h"), 0.25, 20), "dh", 0.25, t)}<span class="muted">${esc(unit(h))}</span></span>
      <span class="l" ${tip(t("relief.door.thick"), t("relief.door.thickHint"))}>${esc(t("relief.door.thick"))}</span><span class="line">${stepper(numField("thick", t("relief.door.thick"), 0.02, 1), "thick", 0.05, t)}</span>
      <span class="l"></span><label class="check" ${tip(t("relief.door.secret"), t("relief.door.secretHint"))}><input type="checkbox" data-k="secret" ${d.secret ? "checked" : ""} /> ${esc(t("relief.door.secret"))}</label>
    </div>`;
  // Its leaf's look only: the terrain left as it is. Where it cuts through its wall (its doorway, secret): built again.
  const changed = () => ed.doorsChanged(false);
  const cuts = () => ed.doorsChanged(true);
  const redo = (terrain = false) => {
    ed.doorsChanged(terrain);
    ed.host.showProps();
  };
  const q = <E extends HTMLElement>(key: string) => el.querySelector<E>(`[data-k="${key}"]`);
  const name = q<HTMLInputElement>("name")!;
  const naming = undoOnce(ed);
  name.onfocus = naming.arm;
  name.oninput = () => {
    naming.take();
    d.name = name.value.trim() || undefined;
    changed();
  };
  name.onkeydown = (event) => {
    if (event.key === "Enter" || event.key === "Escape") {
      name.blur();
    }
  };
  const round = (v: number, by: number) => Math.round(v / by) * by;
  bindStepper(el, ed, "swing", () => d.swing, (v) => (d.swing = Math.max(5, Math.min(180, Math.round(v)))), changed);
  bindStepper(el, ed, "dh", () => d.h ?? DOOR_H, (v) => (d.h = v === DOOR_H ? undefined : round(v, 0.05)), cuts);
  bindStepper(el, ed, "thick", () => d.thick ?? 0.12, (v) => (d.thick = round(v, 0.01)), changed);
  for (const [key, set] of [
    ["look", (v: string) => {
      d.look = v === "wood" ? undefined : (v as DoorLook);
      // Its picture: taken now, if it has none yet.
      if (v === "picture" && !d.picture) {
        ed.doorPick = i;
      }
    }],
    ["opens", (v: string) => (d.opens = v === "swing" ? undefined : (v as DoorOpens))],
  ] as const) {
    const box = q<HTMLSelectElement>(key)!;
    box.onchange = () => {
      ed.pushUndo();
      set(box.value);
      redo();
    };
  }
  const takePicture = q<HTMLButtonElement>("takePicture");
  if (takePicture) {
    takePicture.onclick = () => {
      ed.doorPick = i;
      ed.host.showProps();
      ed.host.redraw();
    };
  }
  // The hinge at its other end: it still opens to the same side of the wall (its normal turns with it).
  const hinge = q<HTMLButtonElement>("hinge");
  if (hinge) {
    hinge.onclick = () => {
      ed.pushUndo();
      [d.a, d.b] = [d.b, d.a];
      d.side = d.side === 1 ? -1 : 1;
      redo();
    };
  }
  const side = q<HTMLButtonElement>("side");
  if (side) {
    side.onclick = () => {
      ed.pushUndo();
      d.side = d.side === 1 ? -1 : 1;
      redo();
    };
  }
  for (const [key, set] of [
    ["secret", (on: boolean) => (d.secret = on ? true : undefined)],
  ] as const) {
    const check = q<HTMLInputElement>(key)!;
    check.onchange = () => {
      ed.pushUndo();
      set(check.checked);
      redo(true);
    };
  }
  const linkButton = q<HTMLButtonElement>("link");
  if (linkButton) {
    linkButton.onclick = () => {
      // Tried on a copy: a step to undo only if it's linked.
      const copy = { ...d };
      if (linkDoor(ed, copy)) {
        ed.pushUndo();
        Object.assign(d, { a: copy.a, b: copy.b, link: copy.link });
        ed.notice = null;
        redo(true);
      } else {
        ed.notice = "noFogDoor";
        ed.host.showProps();
      }
    };
  }
  const unlink = q<HTMLButtonElement>("unlink");
  if (unlink) {
    unlink.onclick = () => {
      ed.pushUndo();
      delete d.link;
      redo(true);
    };
  }
  q<HTMLButtonElement>("del")!.onclick = () => ed.remove();
}

/** Several shapes picked: raised or lowered together (each its own way), what they have in common, and what they can make together. */
function comboProps(el: HTMLElement, ed: ReliefEditor, t: T, unit: (h: number) => string) {
  const { i, more } = ed.sel as { kind: "shape"; i: number; more: number[] };
  const ids = [i, ...more];
  const all = ids.map((si) => ed.data.shapes[si]);
  const first = nameOf(t, ed.data.shapes[i], i);
  // Their height, if they're all flat at one; a dash otherwise (each keeps its own, raised by as much).
  // All flat: one typed is all of theirs.
  const flat = all.every((x) => x.kind === "flat");
  const heights = new Set(all.map((x) => (x.kind === "flat" ? `${x.h}|${!!x.rel}` : "other")));
  const shared = heights.size === 1 && !heights.has("other") ? ed.data.shapes[i].h : null;
  // What they have in common (see commonRows): each shown only where it means something for every one of them.
  const common = commonRows(all, t);
  el.innerHTML = `
    <div class="head"><span class="ptitle grow" ${tip(t("relief.combo.title", { n: more.length + 1 }), t("relief.combo.result", { first }))}>${esc(t("relief.combo.title", { n: more.length + 1 }))}</span></div>
    <div class="rows"><span class="l" ${tip(t("relief.height"), t("relief.combo.heightHint"))}>${esc(t("relief.height"))}</span>${heightRow(t, flat ? heightField("hAll", t("relief.height")) : "—", shared === null ? "" : unit(shared))}${common.body}</div>
    ${common.look ? `<div class="section"><div class="shead static">${esc(t("relief.look"))}</div><div class="rows">${common.look}</div></div>` : ""}
    <div class="ops">${COMBINES.map(([id, label, hint]) => `<button type="button" class="opb" data-op="${id}" ${tip(t(label), t(hint, { first }))}>${OP_ICONS[id]}<span>${esc(t(label))}</span></button>`).join("")}</div>
    ${ed.notice ? `<p class="warn" role="status">${esc(t(ed.notice === "nothingShared" ? "relief.combo.nothingShared" : "relief.combo.nothingLeft"))}</p>` : ""}
    <button type="button" class="field wide" data-k="single" ${tip(t("relief.combo.single", { first }), t("relief.combo.ctrl"))}>${esc(t("relief.combo.single", { first }))}</button>`;
  bindSteps(el, ed);
  const redo = () => {
    ed.changed();
    ed.host.showProps();
  };
  /** Set on every one picked, a step to undo. */
  const each = (f: (x: Shape, si: number) => void) => {
    ed.pushUndo();
    ids.forEach((si, k) => f(all[k], si));
    redo();
  };
  // A height typed: every one of them at it (a dash: each its own).
  const hAll = el.querySelector<HTMLInputElement>('[data-k="hAll"]');
  if (hAll) {
    hAll.value = shared === null ? "" : String(shared);
    hAll.placeholder = shared === null ? "—" : "";
    const step = undoOnce(ed);
    hAll.onfocus = () => {
      step.arm();
      requestAnimationFrame(() => document.activeElement === hAll && hAll.select());
    };
    hAll.oninput = () => {
      const v = readNumber(hAll);
      if (v !== null) {
        step.take();
        all.forEach((x) => (x.h = v));
        ed.changed();
      }
    };
    hAll.onchange = () => ed.host.showProps();
  }
  onSeg(el, "relAll", (v) => each((_, si) => setRel(ed, si, v === "rel")));
  // Thickness: typed, every one at it; −/+, each from its own.
  const slab = el.querySelector<HTMLInputElement>('[data-k="slabAll"]');
  if (slab) {
    const thick = new Set(all.map((x) => x.slab ?? 0.5));
    slab.value = thick.size === 1 ? String([...thick][0]) : "";
    slab.placeholder = thick.size === 1 ? "" : "—";
    const step = undoOnce(ed);
    slab.onfocus = step.arm;
    slab.oninput = () => {
      const v = readNumber(slab);
      if (v !== null) {
        step.take();
        all.forEach((x) => (x.slab = Math.max(MIN_SLAB, Math.round(v * 100) / 100)));
        ed.changed();
      }
    };
    slab.onchange = () => ed.host.showProps();
    for (const button of el.querySelectorAll<HTMLButtonElement>('[data-for="slabAll"]')) {
      button.onclick = () => each((x) => (x.slab = Math.max(MIN_SLAB, Math.round(((x.slab ?? 0.5) + Number(button.dataset.by)) * 100) / 100)));
    }
  }
  /** A select of theirs: chosen, every one gets it (the dash, "they differ", isn't one to choose). */
  const onSelect = (key: string, f: (x: Shape, v: string) => void) => {
    const select = el.querySelector<HTMLSelectElement>(`[data-k="${key}"]`);
    if (select) {
      select.onchange = () => each((x) => f(x, select.value));
    }
  };
  onSelect("standAll", (x, v) => (x.stand = v as StandEdge));
  onSelect("wallAll", (x, v) => (x.wall = v === "blend" ? undefined : (v as WallLook)));
  onSelect("undersideAll", (x, v) => (x.underside = (v || undefined) as UndersideLook | undefined));
  onSelect("underAll", (x, v) => (x.under = (v || undefined) as UnderLook | undefined));
  onSelect("softOnAll", (x, v) => (x.softOn = (v || undefined) as Shape["softOn"]));
  /** A checkbox of theirs: half-checked while they differ; checked or not, every one so. */
  const onCheck = (key: string, get: (x: Shape) => boolean, set: (x: Shape, on: boolean) => void) => {
    const box = el.querySelector<HTMLInputElement>(`[data-k="${key}"]`);
    if (box) {
      const on = all.map(get);
      box.checked = on.every(Boolean);
      box.indeterminate = !box.checked && on.some(Boolean);
      box.onchange = () => each((x) => set(x, box.checked));
    }
  };
  onCheck("wrapAll", (x) => !!x.wrap, (x, on) => (x.wrap = on || undefined));
  onCheck("keepLookAll", (x) => !!x.keepLook, (x, on) => (x.keepLook = on || undefined));
  // The soft edge: the first one's shown (a slider has no dash), moved, every one at it.
  const soft = el.querySelector<HTMLInputElement>('[data-k="softAll"]');
  if (soft) {
    soft.value = toSlider(soft, all[0].soft ?? 0);
    const sliding = undoOnce(ed);
    soft.onpointerdown = sliding.arm;
    soft.onkeydown = sliding.arm;
    soft.oninput = () => {
      sliding.take();
      const v = fromSlider(soft);
      all.forEach((x) => (x.soft = v > 0 ? v : undefined));
      ed.settings.lastSoft = v;
      ed.host.saveSettings();
      ed.changed();
    };
    soft.onchange = () => ed.host.showProps();
  }
  for (const button of el.querySelectorAll<HTMLButtonElement>("[data-op]")) {
    button.onclick = () => runCombine(ed, button.dataset.op as Combine);
  }
  el.querySelector<HTMLButtonElement>('[data-k="single"]')!.onclick = () => {
    ed.sel = { kind: "shape", i };
    ed.host.showProps();
    ed.host.redraw();
  };
}

/** Where several shapes' values differ (see sharedBy). */
const MIXED = "\u0000mixed";
/** A value they all share, or MIXED where they differ. */
const sharedBy = (all: Shape[], get: (x: Shape) => string): string => {
  const values = new Set(all.map(get));
  return values.size === 1 ? [...values][0] : MIXED;
};

/** A select row for several shapes: a dash first while they differ (not to be chosen). */
const multiSelect = (key: string, label: string, hint: string, options: [string, string][], value: string) =>
  `<span class="l" ${tip(label, hint)}>${esc(label)}</span><select class="field" data-k="${key}" aria-label="${esc(label)}">${value === MIXED ? `<option value="" selected disabled>—</option>` : ""}${options
    .map(([v, text]) => `<option value="${v}" ${v === value ? "selected" : ""}>${esc(text)}</option>`)
    .join("")}</select>`;

/**
 * The rows for what several picked shapes have in common: each only where it means something for every one of
 * them (a slab's thickness, if they're all slabs...); not their type, surface (nor a ramp's), picture or water,
 * nor what's each one's own (a name, its corners' heights).
 */
function commonRows(all: Shape[], t: T): { body: string; look: string } {
  const slabs = all.every((x) => !!x.slab);
  const standing = all.every((x) => !!x.stand);
  const noneStanding = all.every((x) => !x.stand);
  const noneSlab = all.every((x) => !x.slab);
  let body = "";
  if (all.every((x) => x.kind !== "slope")) {
    const rel = sharedBy(all, (x) => (x.rel ? "rel" : "abs"));
    body += `<span class="l" ${tip(t("relief.shape.measured"), t("relief.shape.measuredHint"))}>${esc(t("relief.shape.measured"))}</span>${seg("relAll", [["rel", "relative", t("relief.shape.rel"), t("relief.shape.relHint")], ["abs", "fixed", t("relief.shape.abs"), t("relief.shape.absHint")]], rel)}`;
  }
  if (slabs) {
    body += `<span class="l">${esc(t("relief.shape.thickness"))}</span><span class="line">${stepper(numField("slabAll", t("relief.shape.thickness"), MIN_SLAB, 20), "slabAll", 0.25, t)}</span>`;
  }
  if (standing) {
    body += multiSelect("standAll", t("relief.shape.standsOn"), t("relief.shape.standsOnHint"), STAND_EDGES.map((v) => [v, t(`relief.stand.${v}` as TranslationKey)]), sharedBy(all, (x) => x.stand ?? ""));
    body += `<span class="l"></span><label class="check" ${tip(t("relief.shape.wrap"), t("relief.shape.wrapHint"))}><input type="checkbox" data-k="wrapAll" /> ${esc(t("relief.shape.wrap"))}</label>`;
  }
  let look = "";
  if (noneStanding) {
    look += multiSelect("wallAll", t("relief.shape.walls"), t("relief.shape.wallsHint"), WALL_LOOKS.map((v) => [v, t(`relief.wall.${v}` as TranslationKey)]), sharedBy(all, (x) => x.wall ?? "blend"));
  }
  if (slabs) {
    look += multiSelect("undersideAll", t("relief.shape.underside"), t("relief.shape.undersideHint"), UNDERSIDE_LOOKS.map((v) => [v, undersideLabel(t, v)]), sharedBy(all, (x) => x.underside ?? ""));
    look += multiSelect("underAll", t("relief.shape.under"), t("relief.shape.underHint"), UNDER_LOOKS.map((v) => [v, t(`relief.under.${v || "cover"}` as TranslationKey)]), sharedBy(all, (x) => x.under ?? ""));
  }
  look += `<span class="l"></span><label class="check" ${tip(t("relief.shape.keepLook"), t("relief.shape.keepLookHint"))}><input type="checkbox" data-k="keepLookAll" /> ${esc(t("relief.shape.keepLook"))}</label>`;
  if (noneSlab && noneStanding) {
    look += `<span class="l" ${tip(t("relief.shape.edge"), t("relief.shape.edgeHint"))}>${esc(t("relief.shape.edge"))}</span>${edgeSlider(t, "softAll")}`;
    if (all.every((x) => !!x.holes?.length)) {
      look += multiSelect("softOnAll", t("relief.shape.softOn"), t("relief.shape.softOnHint"), (["", "outline", "holes"] as const).map((v) => [v, t(`relief.softOn.${v || "all"}` as TranslationKey)]), sharedBy(all, (x) => x.softOn ?? ""));
    }
  }
  return { body, look };
}

export const COMBINES: [Combine, TranslationKey, TranslationKey][] = [
  ["union", "relief.combo.union", "relief.combo.unionHint"],
  ["difference", "relief.combo.difference", "relief.combo.differenceHint"],
  ["intersection", "relief.combo.intersection", "relief.combo.intersectionHint"],
  ["xor", "relief.combo.xor", "relief.combo.xorHint"],
];

/** The shapes picked combined as asked; if nothing would change, why. */
export function runCombine(ed: ReliefEditor, id: Combine) {
  if (combine(ed, id)) {
    ed.notice = null;
    ed.changed();
  } else {
    ed.notice = id === "intersection" ? "nothingShared" : "nothingLeft";
  }
  ed.host.showProps();
}

const STAND_EDGES: StandEdge[] = ["auto", "bottom", "top", "left", "right"];
const WALL_LOOKS: WallLook[] = ["blend", "flat", "stretch", "fold", "stone", "rubble", "earth", "wood"];
const UNDER_LOOKS: ("" | UnderLook)[] = ["", "mirror", "keep"];
/** A slab's Base (its underside: see UndersideLook): as its sides, or its own. */
const UNDERSIDE_LOOKS: ("" | UndersideLook)[] = ["", "blend", "top", "stone", "rubble", "earth", "wood"];
const undersideLabel = (t: T, v: "" | UndersideLook) => t(v === "" ? "relief.underside.sides" : v === "top" ? "relief.underside.top" : (`relief.wall.${v}` as TranslationKey));

/** A shape's type: terrain, slab or standing. */
export const typeOf = (s: Shape): ShapeType => (s.slab && s.slab > 0 ? "slab" : s.stand ? "stand" : "terrain");

/** A shape's top (grid units over the relief's 0), at a point well inside it; undefined if it's left nothing to stand on. */
function shapeTop(ed: ReliefEditor, si: number): number | undefined {
  const layer = ed.relief.layers.find((l) => l.si === si);
  if (!layer) {
    return undefined;
  }
  // From its box's middle outward: the first point inside it.
  const { x0, y0, x1, y1 } = layer.box;
  const n = 9;
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => Math.abs(a - (n - 1) / 2) - Math.abs(b - (n - 1) / 2));
  for (const i of order) {
    for (const j of order) {
      const x = x0 + ((x1 - x0) * (i + 0.5)) / n;
      const y = y0 + ((y1 - y0) * (j + 0.5)) / n;
      if (inShape(x, y, layer.ring, layer.holes)) {
        return Math.round(ed.relief.surface(layer, x, y) * 1e4) / 1e4;
      }
    }
  }
  return undefined;
}

/**
 * A flat terrain shape's row for the scene's fixed ground: whether it's the one (or none's set, a
 * reminder), and a button to make it so (see GlobalSettings.groundHeight).
 */
function groundRow(ed: ReliefEditor, s: Shape, si: number, t: T, unit: (h: number) => string): string {
  if (!ed.host.groundHeight || !ed.host.setGround || s.kind !== "flat" || s.slab || s.stand) {
    return "";
  }
  const top = shapeTop(ed, si);
  if (top === undefined) {
    return "";
  }
  const ground = ed.host.groundHeight();
  const label = `<span class="l" ${tip(t("relief.shape.ground"), t("relief.shape.groundHint"))}>${esc(t("relief.shape.ground"))}</span>`;
  if (ground !== null && Math.abs(ground - top) < 1e-3) {
    return `${label}<span class="line"><span class="muted">${icon("done")} ${esc(t("relief.shape.groundIs"))}</span></span>`;
  }
  const now = ground === null ? `<span class="warn">${esc(t("relief.shape.groundUnset"))}</span>` : `<span class="muted">${esc(unit(ground))}</span>`;
  return `${label}<span class="line">${now}<button type="button" class="field" data-k="asGround" data-top="${top}" ${tip(t("relief.shape.groundUse"), t("relief.shape.groundHint"))}>${esc(t("relief.shape.groundUse"))}</button></span>`;
}

function shapeProps(el: HTMLElement, ed: ReliefEditor, t: T, unit: (h: number) => string, folded: { body: boolean; look: boolean }) {
  const si = (ed.sel as { i: number }).i;
  const s = ed.data.shapes[si];
  const slope = s.kind === "slope";
  const type = typeOf(s);

  const quad = corners(ed.relief.coordsOf(s)[0]).length === 4;
  let height = "";
  if (s.kind === "flat") {
    height = `<span class="l">${esc(t("relief.height"))}</span>${heightRow(t, heightField("h", t("relief.height")), unit(s.h))}`;
  } else if (s.kind === "ramp" && s.ramp) {
    height =
      `<span class="l" ${tip(t("relief.height"), t("relief.shape.rampHint"))}>${esc(t("relief.height"))}</span>${heightRow(t, `${heightField("from", t("relief.height"))}<span class="muted">→</span>${heightField("to", t("relief.height"))}`, `${unit(s.ramp.from)} → ${unit(s.ramp.to)}`)}` +
      `<span class="l" ${tip(t("relief.shape.steps"), t("relief.shape.stepsHint"))}>${esc(t("relief.shape.steps"))}</span><span class="line">${stepper(numField("steps", t("relief.shape.steps"), 0, 50, true), "steps", 1, t)}</span>` +
      `<span class="l">${esc(t("relief.shape.arrow"))}</span><span class="line"><span class="seg" role="group" aria-label="${esc(t("relief.shape.arrow"))}">${RAMP_DIRS.map(([d, , turn, label]) => `<button type="button" class="ib sm" data-k="dir" data-d="${d}" aria-label="${esc(t(label))}" ${tip(t(label), t("relief.shape.dirHint"))}>${icon("arrow", turn)}</button>`).join("")}</span><button type="button" class="ib sm" data-k="flip" ${tip(t("relief.shape.flip"), t("relief.shape.flipHint"))}>${icon("convert")}</button><button type="button" class="field" data-k="rearrow" ${tip(t("relief.shape.rearrow"), t("relief.shape.rearrowHint"))}>${esc(t("relief.shape.rearrow"))}</button></span>`;
  } else if (s.kind === "ramp") {
    height = `<span class="l">${esc(t("relief.height"))}</span><span class="line"><span class="warn">${esc(t("relief.shape.noArrow"))}</span><button type="button" class="field" data-k="rearrow">${esc(t("relief.shape.addArrow"))}</button></span>`;
  } else {
    height =
      `<span class="l" ${tip(t("relief.height"), t("relief.shape.slopeText"))}>${esc(t("relief.height"))}</span>${heightRow(t, `<span class="muted">${esc(t("relief.label.inclined"))}</span>`, "")}` +
      `<span class="l"></span><button type="button" class="field" data-k="vertexHeights" ${tip(t("relief.shape.vertexHeights"), t("relief.shape.vertexHeightsHint"))}>${icon("pick-points")}<span>${esc(t("relief.shape.vertexHeights"))}</span></button>`;
  }
  const picture =
    ed.skinPick === si
      ? `<span class="warn">${esc(t("relief.shape.picking"))}</span>`
      : s.skin
        ? `<button type="button" class="field" data-k="skin">${esc(t("relief.shape.retake"))}</button><button type="button" class="ib sm" data-k="noskin" ${tip(t("relief.shape.removePicture"))}>${icon("close")}</button>`
        : `<button type="button" class="field" data-k="skin">${esc(t("relief.shape.take"))}</button>`;
  const look = [
    s.stand ? "" : `<span class="l" ${tip(t("relief.shape.walls"), t("relief.shape.wallsHint"))}>${esc(t("relief.shape.walls"))}</span><select class="field" data-k="wall" ${s.skin ? "disabled" : ""} aria-label="${esc(t("relief.shape.walls"))}">${WALL_LOOKS.map((v) => `<option value="${v}" ${(s.wall ?? "blend") === v ? "selected" : ""}>${esc(t(`relief.wall.${v}` as TranslationKey))}</option>`).join("")}</select>`,
    s.stand ? "" : `<span class="l" ${tip(t("relief.shape.picture"), t("relief.shape.pictureHint"))}>${esc(t("relief.shape.picture"))}</span><span class="line">${picture}</span>`,
    s.slab ? `<span class="l" ${tip(t("relief.shape.underside"), t("relief.shape.undersideHint"))}>${esc(t("relief.shape.underside"))}</span><select class="field" data-k="underside" aria-label="${esc(t("relief.shape.underside"))}">${UNDERSIDE_LOOKS.map((v) => `<option value="${v}" ${(s.underside ?? "") === v ? "selected" : ""}>${esc(undersideLabel(t, v))}</option>`).join("")}</select>` : "",
    s.slab ? `<span class="l" ${tip(t("relief.shape.under"), t("relief.shape.underHint"))}>${esc(t("relief.shape.under"))}</span><select class="field" data-k="under" aria-label="${esc(t("relief.shape.under"))}">${UNDER_LOOKS.map((v) => `<option value="${v}" ${(s.under ?? "") === v ? "selected" : ""}>${esc(t(`relief.under.${v || "cover"}` as TranslationKey))}</option>`).join("")}</select>` : "",
    `<span class="l"></span><label class="check" ${tip(t("relief.shape.keepLook"), t("relief.shape.keepLookHint"))}><input type="checkbox" data-k="keepLook" ${s.keepLook ? "checked" : ""} /> ${esc(t("relief.shape.keepLook"))}</label>`,
    s.slab || s.stand ? "" : `<span class="l" ${tip(t("relief.shape.water"), t("relief.shape.waterHint"))}>${esc(t("relief.shape.water"))}</span><span class="line">${stepper(numField("water", t("relief.shape.water"), 0, 20), "water", 0.25, t)}</span>`,
    s.slab || s.stand ? "" : `<span class="l" ${tip(t("relief.shape.edge"), t("relief.shape.edgeHint"))}>${esc(t("relief.shape.edge"))}</span>${edgeSlider(t, "soft")}`,
    // With holes: which of its outlines the soft edge is on (the others, a wall).
    s.slab || s.stand || !s.holes?.length ? "" : `<span class="l" ${tip(t("relief.shape.softOn"), t("relief.shape.softOnHint"))}>${esc(t("relief.shape.softOn"))}</span><select class="field" data-k="softOn" aria-label="${esc(t("relief.shape.softOn"))}">${(["", "outline", "holes"] as const).map((v) => `<option value="${v}" ${(s.softOn ?? "") === v ? "selected" : ""}>${esc(t(`relief.softOn.${v || "all"}` as TranslationKey))}</option>`).join("")}</select>`,
  ].join("");
  el.innerHTML = `
    <div class="head"><button type="button" class="chev${folded.body ? " closed" : ""}" data-fold="body" ${tip(t(folded.body ? "relief.unfold" : "relief.fold"))}>${icon("expand")}</button><input class="name" data-k="name" maxlength="${NAME_MAX}" autocomplete="off" value="${esc(s.name ?? "")}" placeholder="${esc(t("relief.shape.name", { n: si + 1 }))}" ${tip(t("relief.shape.nameHint"), "", "F2")} />${deleteButton(t)}</div>
    <div class="body" ${folded.body ? "hidden" : ""}>
      <div class="rows">
        ${height}
        <span class="l" ${tip(t("relief.shape.type"), t("relief.shape.typeHint"))}>${esc(t("relief.shape.type"))}</span>${seg("type", [["terrain", "terrain", t("relief.shape.terrain"), t("relief.shape.terrainHint")], ["slab", "slab", t("relief.shape.slab"), t("relief.shape.slabHint")], ["stand", "stand", t("relief.shape.stand"), t("relief.shape.standHint")]], type)}
        ${s.slab && s.slab > 0 ? `<span class="l">${esc(t("relief.shape.thickness"))}</span><span class="line">${stepper(numField("slab", t("relief.shape.thickness"), MIN_SLAB, 20), "slab", 0.25, t)}</span>` : ""}
        ${s.stand ? `<span class="l" ${tip(t("relief.shape.standsOn"), t("relief.shape.standsOnHint"))}>${esc(t("relief.shape.standsOn"))}</span><select class="field" data-k="stand" aria-label="${esc(t("relief.shape.standsOn"))}">${STAND_EDGES.map((v) => `<option value="${v}" ${s.stand === v ? "selected" : ""}>${esc(t(`relief.stand.${v}` as TranslationKey))}</option>`).join("")}</select>` : ""}
        ${s.stand ? `<span class="l"></span><label class="check" ${tip(t("relief.shape.wrap"), t(quad ? "relief.shape.wrapHint4" : "relief.shape.wrapHint"))}><input type="checkbox" data-k="wrap" ${s.wrap ? "checked" : ""} /> ${esc(t("relief.shape.wrap"))}</label>` : ""}
        ${s.stand ? "" : `<span class="l">${esc(t("relief.shape.surface"))}</span>${seg("kind", [["flat", "flat", t("relief.shape.flat")], ["ramp", "ramp", t("relief.shape.ramp"), t("relief.shape.rampKindHint")], ["slope", "inclined", t("relief.shape.slope"), t("relief.shape.slopeHint")]], s.kind)}`}
        ${slope ? "" : `<span class="l" ${tip(t("relief.shape.measured"), t("relief.shape.measuredHint"))}>${esc(t("relief.shape.measured"))}</span>${seg("rel", [["rel", "relative", t("relief.shape.rel"), t("relief.shape.relHint")], ["abs", "fixed", t("relief.shape.abs"), t("relief.shape.absHint")]], s.rel ? "rel" : "abs")}`}
        ${groundRow(ed, s, si, t, unit)}
      </div>
      ${look ? `<div class="section">
        <button type="button" class="shead" data-fold="look" aria-expanded="${!folded.look}"><span class="chev${folded.look ? " closed" : ""}">${icon("expand")}</span>${esc(t("relief.look"))}</button>
        <div class="rows" ${folded.look ? "hidden" : ""}>${look}</div>
      </div>` : ""}
    </div>`;
  const redo = () => {
    ed.changed();
    ed.host.showProps();
  };
  for (const button of el.querySelectorAll<HTMLButtonElement>("[data-fold]")) {
    button.onclick = () => {
      const which = button.dataset.fold as "body" | "look";
      folded[which] = !folded[which];
      ed.host.showProps();
    };
  }
  const asGround = el.querySelector<HTMLButtonElement>('[data-k="asGround"]');
  if (asGround) {
    asGround.onclick = () => {
      asGround.disabled = true;
      ed.host.setGround!(Number(asGround.dataset.top)).catch((error) => {
        console.error("Rising Ranges: couldn't set the ground's height", error);
        asGround.disabled = false;
      });
    };
  }
  const name = el.querySelector<HTMLInputElement>('[data-k="name"]')!;
  const naming = undoOnce(ed);
  name.onfocus = naming.arm;
  name.oninput = () => {
    naming.take();
    s.name = name.value.trim() || undefined;
    ed.changed();
  };
  name.onkeydown = (event) => {
    if (event.key === "Enter" || event.key === "Escape") {
      name.blur();
    }
  };
  onSeg(el, "kind", (v) => {
    ed.pushUndo();
    setKind(ed, si, v as Shape["kind"]);
    redo();
  });
  onSeg(el, "rel", (v) => {
    ed.pushUndo();
    setRel(ed, si, v === "rel");
    redo();
  });
  onSeg(el, "type", (v) => {
    ed.pushUndo();
    setType(ed, si, v as ShapeType);
    redo();
  });
  bindSteps(el, ed);
  bindNumber(el, ed, "h", () => s.h, (v) => (s.h = v));
  // Typed, any thickness from MIN_SLAB (a sword's blade); −/+ by a quarter.
  bindStepper(el, ed, "slab", () => s.slab ?? 0.5, (v) => (s.slab = Math.max(MIN_SLAB, Math.round(v * 100) / 100)));
  bindStepper(el, ed, "water", () => s.water ?? 0, (v) => (s.water = v > 0 ? v : undefined));
  if (s.ramp) {
    const ramp = s.ramp;
    bindNumber(el, ed, "from", () => ramp.from, (v) => (ramp.from = v));
    bindNumber(el, ed, "to", () => ramp.to, (v) => (ramp.to = v));
    // How many treads: whole ones; one alone is none (a smooth ramp), so 0 and 2 are next to each other.
    const treads = (v: number) => {
      const n = Math.max(0, Math.round(v));
      ramp.steps = n === 1 ? (ramp.steps >= 2 ? 0 : 2) : n;
    };
    bindStepper(el, ed, "steps", () => ramp.steps, treads);
  }
  const soft = el.querySelector<HTMLInputElement>('[data-k="soft"]');
  if (soft) {
    soft.value = toSlider(soft, s.soft ?? 0);
    const sliding = undoOnce(ed);
    soft.onpointerdown = sliding.arm;
    soft.onkeydown = sliding.arm;
    soft.oninput = () => {
      sliding.take();
      const before = s.soft ?? 0;
      const v = fromSlider(soft);
      s.soft = v > 0 ? v : undefined;
      ed.settings.lastSoft = s.soft ?? 0;
      ed.host.saveSettings();
      ed.softened(si, Math.max(before, v));
    };
    soft.onchange = () => ed.changed();
  }
  const softOn = el.querySelector<HTMLSelectElement>('[data-k="softOn"]');
  if (softOn) {
    softOn.onchange = () => {
      ed.pushUndo();
      s.softOn = (softOn.value || undefined) as Shape["softOn"];
      ed.changed();
    };
  }
  const wallLook = el.querySelector<HTMLSelectElement>('[data-k="wall"]');
  if (wallLook) {
    wallLook.onchange = () => {
      ed.pushUndo();
      // Blend: none of its own (the walls' look by default).
      s.wall = wallLook.value === "blend" ? undefined : (wallLook.value as WallLook);
      redo();
    };
  }
  const underside = el.querySelector<HTMLSelectElement>('[data-k="underside"]');
  if (underside) {
    underside.onchange = () => {
      ed.pushUndo();
      s.underside = (underside.value || undefined) as UndersideLook | undefined;
      redo();
    };
  }
  const under = el.querySelector<HTMLSelectElement>('[data-k="under"]');
  if (under) {
    under.onchange = () => {
      ed.pushUndo();
      s.under = (under.value || undefined) as UnderLook | undefined;
      redo();
    };
  }
  const skin = el.querySelector<HTMLButtonElement>('[data-k="skin"]');
  if (skin) {
    skin.onclick = () => {
      ed.skinPick = si;
      ed.host.showProps();
    };
  }
  const noskin = el.querySelector<HTMLButtonElement>('[data-k="noskin"]');
  if (noskin) {
    noskin.onclick = () => {
      ed.pushUndo();
      s.skin = undefined;
      redo();
    };
  }
  const keepLook = el.querySelector<HTMLInputElement>('[data-k="keepLook"]');
  if (keepLook) {
    keepLook.onchange = () => {
      ed.pushUndo();
      s.keepLook = keepLook.checked || undefined;
      redo();
    };
  }
  const wrap = el.querySelector<HTMLInputElement>('[data-k="wrap"]');
  if (wrap) {
    wrap.onchange = () => {
      ed.pushUndo();
      s.wrap = wrap.checked || undefined;
      redo();
    };
  }
  const stand = el.querySelector<HTMLSelectElement>('[data-k="stand"]');
  if (stand) {
    stand.onchange = () => {
      ed.pushUndo();
      s.stand = stand.value as StandEdge;
      redo();
    };
  }
  // The arrow pointed one way, across the whole shape; its heights stay.
  for (const button of el.querySelectorAll<HTMLButtonElement>('[data-k="dir"]')) {
    const dir = RAMP_DIRS.find(([d]) => d === button.dataset.d);
    if (!dir || !s.ramp) {
      continue;
    }
    const ramp = s.ramp;
    button.onclick = () => {
      ed.pushUndo();
      [ramp.a, ramp.b] = rampToward(ed, s, dir[1]);
      redo();
    };
  }
  // Flipped: what's high where it was low, and the other way (the arrow stays).
  const flip = el.querySelector<HTMLButtonElement>('[data-k="flip"]');
  if (flip && s.ramp) {
    const ramp = s.ramp;
    flip.onclick = () => {
      ed.pushUndo();
      [ramp.from, ramp.to] = [ramp.to, ramp.from];
      redo();
    };
  }
  const rearrow = el.querySelector<HTMLButtonElement>('[data-k="rearrow"]');
  if (rearrow) {
    rearrow.onclick = () => {
      ed.pushUndo();
      const fresh = defaultRamp(ed, s);
      s.ramp = s.ramp ? { ...s.ramp, a: fresh.a, b: fresh.b } : fresh;
      redo();
    };
  }
  const vertexHeights = el.querySelector<HTMLButtonElement>('[data-k="vertexHeights"]');
  if (vertexHeights) {
    // Its corners' heights: Elegir on vertices, the shape still picked (its vertices shown).
    vertexHeights.onclick = () => {
      ed.setTool("edit");
      ed.settings.pickMode = "points";
      ed.sel = { kind: "shape", i: si };
      ed.host.saveSettings();
      ed.host.showProps();
      ed.host.redraw();
    };
  }
  el.querySelector<HTMLButtonElement>('[data-k="del"]')!.onclick = () => ed.remove();
}

// ---------- The shapes (the list at the bottom left) ----------

const TYPE_ICONS: Record<ShapeType, IconName> = { terrain: "terrain", slab: "slab", stand: "stand" };

/** A shape's height, as the list has it. */
const describe = (t: T, s: Shape) =>
  s.kind === "flat" ? (s.rel ? signed(s.h) : fmt(s.h)) : s.kind === "ramp" && s.ramp ? `${fmt(s.ramp.from)}→${fmt(s.ramp.to)}` : s.kind === "ramp" ? t("relief.label.rampNoArrow") : t("relief.label.inclined");

/** What the shapes' list needs from its page: its own folding, its groups' (ids opened: folded unless opened), and the menus. */
export type ShapesList = {
  folded: { value: boolean };
  groupsOpen: Set<string>;
  onMenu: (i: number, x: number, y: number) => void;
  onGroupMenu: (id: string, x: number, y: number) => void;
  focusName: () => void;
};

/** A row of the list: a shape, or a group (its shapes and groups in rows under it, unless folded); how deep it is. */
type Row = { shape: number; depth: number } | { group: Group; depth: number };

/** The list's rows, the top first: each group where its shapes are (they're together: see tidyGroups). */
function rowsOf(data: ReliefData, open: Set<string>): Row[] {
  const groups = groupsOf(data);
  const top = new Map<string, number>();
  data.shapes.forEach((s, i) => {
    for (const id of ancestors(data, s.group)) {
      top.set(id, Math.max(top.get(id) ?? -1, i));
    }
  });
  const rows: Row[] = [];
  const spell = (container: string | undefined, depth: number) => {
    const items = [
      ...data.shapes.flatMap((s, i) => ((s.group ?? undefined) === container ? [{ at: i, shape: i }] : [])),
      ...groups.filter((g) => g.parent === container && top.has(g.id)).map((g) => ({ at: top.get(g.id)!, group: g })),
    ].sort((a, b) => b.at - a.at);
    for (const item of items) {
      if ("shape" in item) {
        rows.push({ shape: item.shape, depth });
      } else {
        rows.push({ group: item.group, depth });
        if (open.has(item.group.id)) {
          spell(item.group.id, depth + 1);
        }
      }
    }
  };
  spell(undefined, 0);
  return rows;
}

/**
 * Every shape, the top one first, in its groups (folders that fold), the
 * ground under them; its title under the list (it opens upwards). A click
 * picks a shape (Ctrl+click: one more), or a group's shapes; a double click
 * names it; a right click its menu; dragging moves it up or down, into a
 * group or out of one. A group's eye and lock: all its shapes'.
 */
/** What the shapes' list was last drawn with (see renderShapes): its markup and relief. */
const listDrawn = new WeakMap<HTMLElement, { html: string; data: ReliefData; touch: boolean }>();

export function renderShapes(el: HTMLElement, ed: ReliefEditor, t: T, ui: ShapesList) {
  const data = ed.data;
  const shapes = data.shapes;
  const picked = ed.sel?.kind === "shape" ? ed.sel.i : -1;
  const more = ed.sel?.kind === "shape" ? (ed.sel.more ?? []) : [];
  const chosen = new Set(picked >= 0 ? [picked, ...more] : []);
  const toggles = (key: string, value: string, hidden: boolean, locked: boolean) =>
    `<button type="button" class="tg${hidden ? " set" : ""}" data-${key}hide="${value}" aria-pressed="${hidden}" ${tip(t(hidden ? "relief.row.show" : "relief.row.hide"), t("relief.row.editorOnly"))}>${icon(hidden ? "hidden" : "visible")}</button>` +
    `<button type="button" class="tg${locked ? " set" : ""}" data-${key}lock="${value}" aria-pressed="${locked}" ${tip(t(locked ? "relief.row.unlock" : "relief.row.lock"), t("relief.row.editorOnly"))}>${icon(locked ? "locked" : "unlocked")}</button>`;
  const rows = rowsOf(data, ui.groupsOpen)
    .map((row) => {
      const depth = `style="--depth: ${row.depth}"`;
      if ("group" in row) {
        const g = row.group;
        const members = membersOf(data, g.id).map((i) => shapes[i]);
        const free = membersOf(data, g.id).filter((i) => !shapes[i].hidden && !shapes[i].locked);
        const on = free.length > 0 && free.every((i) => chosen.has(i));
        const hidden = members.every((s) => s.hidden);
        const locked = members.every((s) => s.locked);
        const open = ui.groupsOpen.has(g.id);
        return `<div class="item grp${on ? " on" : ""}${hidden ? " off" : ""}" draggable="true" data-g="${esc(g.id)}" ${depth} tabindex="0" role="button" aria-expanded="${open}" aria-pressed="${on}" aria-label="${esc(g.name)}">
          <span class="gchev${open ? "" : " closed"}" data-fold="${esc(g.id)}" ${tip(t(open ? "relief.fold" : "relief.unfold"))}>${icon("expand")}</span>${icon("folder")}<span class="n">${esc(g.name)}</span><span class="h">${members.length}</span>${toggles("g", esc(g.id), hidden, locked)}</div>`;
      }
      const i = row.shape;
      const s = shapes[i];
      const state = i === picked ? "on" : more.includes(i) ? "more" : "";
      return `<div class="item ${state}${s.hidden ? " off" : ""}" draggable="true" data-i="${i}" ${depth} tabindex="0" role="button" aria-pressed="${chosen.has(i)}" aria-label="${esc(nameOf(t, s, i))}">
        ${icon(TYPE_ICONS[typeOf(s)])}<span class="n">${esc(nameOf(t, s, i))}</span><span class="h">${esc(describe(t, s))}</span>${toggles("", String(i), !!s.hidden, !!s.locked)}</div>`;
    })
    .join("");
  // The same as drawn last (a brush's dab: it changes nothing here), of the same relief: left as it is, not
  // drawn again (its 50-odd rows were rebuilt on every dab, most of what painting cost the page).
  const html = `<div class="lheadrow"><button type="button" class="lhead" aria-expanded="${!ui.folded.value}"><span class="chev">${icon("expand")}</span><span class="lt">${esc(t("relief.shapes"))}</span><span class="count">${shapes.length}</span></button><span class="lhelp" tabindex="0" role="note" ${tip(t("relief.shapes"), `${t("relief.layerRow")} — ${t("relief.groupRowShort")}`)}>${icon("info")}</span></div>
    <div class="lrows" ${ui.folded.value ? "hidden" : ""}>${rows}<div class="item ground" data-ground tabindex="0" role="button" ${tip(t("relief.ground"), t("relief.groundHint"))}>${icon("terrain")}<span class="n">${esc(t("relief.ground"))}</span><span class="h">${esc(t("relief.groundBrush"))}</span></div></div>`;
  // (The touch layout too: its rows aren't draggable, see below.)
  const touch = !!el.closest(".re-touch");
  const drawn = listDrawn.get(el);
  if (drawn?.html === html && drawn.data === data && drawn.touch === touch && el.classList.contains("closed") === ui.folded.value) {
    return;
  }
  listDrawn.set(el, { html, data, touch });
  el.classList.toggle("closed", ui.folded.value);
  // Drawn again, it stays scrolled where it was; a shape newly picked (on the map) brought into sight.
  const scrolled = el.querySelector(".lrows")?.scrollTop ?? 0;
  const newlyPicked = String(picked) !== el.dataset.picked;
  el.dataset.picked = String(picked);
  // What its rows do: told once, by a "?" beside its title (not on every row, in the way of picking them).
  el.innerHTML = html;
  const scroller = el.querySelector<HTMLElement>(".lrows")!;
  scroller.scrollTop = scrolled;
  const pickedRow = newlyPicked && picked >= 0 ? scroller.querySelector<HTMLElement>(`.item[data-i="${picked}"]`) : null;
  if (pickedRow) {
    const [row, box] = [pickedRow.getBoundingClientRect(), scroller.getBoundingClientRect()];
    scroller.scrollTop += row.top < box.top ? row.top - box.top : row.bottom > box.bottom ? row.bottom - box.bottom : 0;
  }
  const again = () => renderShapes(el, ed, t, ui);
  el.querySelector<HTMLButtonElement>(".lhead")!.onclick = () => {
    ui.folded.value = !ui.folded.value;
    again();
  };
  const pick = (i: number, add: boolean) => {
    if (add) {
      togglePick(ed, i);
      ed.notice = null;
    } else {
      ed.sel = { kind: "shape", i };
      if (ed.isBrush() || ed.tool === "cut") {
        ed.setTool("edit");
      }
    }
    ed.host.showProps();
    ed.host.redraw();
  };
  /**
   * Shift+click: every shape from the one picked first (the anchor, kept: another Shift+click measures from
   * it again) to this row, in the list's order; a group's row between, all its shapes (folded too). Hidden or
   * locked ones left out, as a group's pick leaves them. No anchor (nothing picked, or it's not in sight): a
   * plain pick.
   */
  const pickRange = (to: HTMLElement): boolean => {
    const anchor = ed.sel?.kind === "shape" ? ed.sel.i : -1;
    const rows = [...el.querySelectorAll<HTMLElement>(".item[data-i], .item[data-g]")];
    const from = rows.findIndex((r) => r.dataset.i !== undefined && Number(r.dataset.i) === anchor);
    const end = rows.indexOf(to);
    if (from < 0 || end < 0) {
      return false;
    }
    const between = rows.slice(Math.min(from, end), Math.max(from, end) + 1);
    const all = between.flatMap((r) => (r.dataset.g ? membersOf(data, r.dataset.g) : [Number(r.dataset.i)]));
    const more = [...new Set(all)].filter((i) => i !== anchor && shapes[i] && !shapes[i].hidden && !shapes[i].locked);
    ed.sel = { kind: "shape", i: anchor, ...(more.length ? { more } : {}) };
    ed.notice = null;
    if (ed.isBrush() || ed.tool === "cut") {
      ed.setTool("edit");
    }
    ed.host.showProps();
    ed.host.redraw();
    return true;
  };
  const pickAll = (id: string, add: boolean) => {
    pickGroup(ed, id, add);
    ed.notice = null;
    if (ed.isBrush() || ed.tool === "cut") {
      ed.setTool("edit");
    }
    ed.host.showProps();
    ed.host.redraw();
  };
  // Hidden, locked: the editor's own, a step to undo.
  const toggle = (i: number, what: "hidden" | "locked") => {
    const s = shapes[i];
    ed.pushUndo();
    s[what] = s[what] ? undefined : true;
    if (s[what] && chosen.has(i)) {
      ed.sel = null;
    }
    ed.changed();
    ed.host.showProps();
  };
  const bind = (attr: string, f: (value: string) => void) => {
    for (const button of el.querySelectorAll<HTMLElement>(`[data-${attr}]`)) {
      button.onclick = (event) => {
        event.stopPropagation();
        f(button.getAttribute(`data-${attr}`)!);
      };
    }
  };
  bind("hide", (v) => toggle(Number(v), "hidden"));
  bind("lock", (v) => toggle(Number(v), "locked"));
  const groupToggle = (id: string, what: "hidden" | "locked") => {
    toggleGroup(ed, id, what);
    ed.changed();
    ed.host.showProps();
  };
  bind("ghide", (id) => groupToggle(id, "hidden"));
  bind("glock", (id) => groupToggle(id, "locked"));
  bind("fold", (id) => {
    if (!ui.groupsOpen.delete(id)) {
      ui.groupsOpen.add(id);
    }
    again();
  });
  // Dragging: a shape or a group; let go over a row's upper half, above it; its lower half, below it
  // (an open group's: into it, at its top).
  let dragged: ListItem | null = null;
  const above = (row: HTMLElement, event: DragEvent) => {
    const r = row.getBoundingClientRect();
    return event.clientY < r.top + r.height / 2;
  };
  const unmark = (row: HTMLElement) => row.classList.remove("drop-above", "drop-below");
  const dropOn = (row: HTMLElement, event: DragEvent): ListDrop => {
    const up = above(row, event);
    if (row.dataset.g) {
      return { side: up ? "above" : !ui.groupsOpen.has(row.dataset.g) ? "below" : "into", group: row.dataset.g };
    }
    return { side: up ? "above" : "below", shape: Number(row.dataset.i) };
  };
  for (const row of el.querySelectorAll<HTMLElement>(".item[data-i], .item[data-g]")) {
    const item: ListItem = row.dataset.g ? { group: row.dataset.g } : { shape: Number(row.dataset.i) };
    const same = (other: ListItem | null) => !!other && ("group" in item ? "group" in other && other.group === item.group : "shape" in other && other.shape === item.shape);
    if ("group" in item) {
      const id = item.group;
      row.onclick = (event) => (event.shiftKey && pickRange(row)) || pickAll(id, event.ctrlKey || event.metaKey || ed.multi);
      row.onkeydown = (event) => {
        if ((event.key === "Enter" || event.key === " ") && event.target === row) {
          event.preventDefault();
          pickAll(id, event.ctrlKey || event.metaKey);
        }
      };
      row.ondblclick = (event) => {
        event.stopPropagation();
        renameGroup(row, ed, id);
      };
      row.oncontextmenu = (event) => {
        event.preventDefault();
        pickAll(id, false);
        ui.onGroupMenu(id, event.clientX, event.clientY);
      };
    } else {
      const i = item.shape;
      row.onclick = (event) => (event.shiftKey && pickRange(row)) || pick(i, event.ctrlKey || event.metaKey || ed.multi);
      row.onkeydown = (event) => {
        if ((event.key === "Enter" || event.key === " ") && event.target === row) {
          event.preventDefault();
          pick(i, event.ctrlKey || event.metaKey);
        }
      };
      row.ondblclick = () => {
        ed.sel = { kind: "shape", i };
        ed.host.showProps();
        ui.focusName();
      };
      row.oncontextmenu = (event) => {
        event.preventDefault();
        if (!chosen.has(i)) {
          pick(i, false);
        }
        ui.onMenu(i, event.clientX, event.clientY);
      };
      row.onmouseenter = () => {
        ed.hover = i;
        ed.host.redraw();
      };
      row.onmouseleave = () => {
        ed.hover = -1;
        ed.host.redraw();
      };
    }
    holdRow(row, () => {
      // As its right click: a group's menu; a shape, picking several (the touch layout: see session's onMenu).
      const r = row.getBoundingClientRect();
      if ("group" in item) {
        pickAll(item.group, false);
        ui.onGroupMenu(item.group, r.left + 24, r.top);
      } else {
        if (!ed.multi && !chosen.has(item.shape)) {
          pick(item.shape, false);
        }
        ui.onMenu(item.shape, r.left + 24, r.top);
      }
    });
    // A finger's long press starts a drag on a draggable row (some phones): none in the touch layout.
    if (el.closest(".re-touch")) {
      row.draggable = false;
    }
    row.ondragstart = (event) => {
      dragged = item;
      event.dataTransfer!.effectAllowed = "move";
      row.classList.add("dragging");
    };
    row.ondragend = () => row.classList.remove("dragging");
    row.ondragover = (event) => {
      if (dragged && !same(dragged)) {
        event.preventDefault();
        const up = above(row, event);
        row.classList.toggle("drop-above", up);
        row.classList.toggle("drop-below", !up);
      }
    };
    row.ondragleave = () => unmark(row);
    row.ondrop = (event) => {
      event.preventDefault();
      unmark(row);
      if (dragged && moveItem(ed, dragged, dropOn(row, event))) {
        ed.changed();
        ed.host.showProps();
      }
      dragged = null;
    };
  }
  const ground = el.querySelector<HTMLElement>("[data-ground]");
  if (ground) {
    ground.onclick = () => ed.setTool("brush");
    ground.onkeydown = (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        ed.setTool("brush");
      }
    };
  }
}

/** A group's name edited in its row: Enter (or leaving it) keeps it, Esc doesn't; empty, it's named again. */
export function renameGroup(row: HTMLElement, ed: ReliefEditor, id: string) {
  const g = groupsOf(ed.data).find((x) => x.id === id);
  const label = row.querySelector<HTMLElement>(".n");
  if (!g || !label) {
    return;
  }
  const input = document.createElement("input");
  input.className = "n rename";
  input.maxLength = NAME_MAX;
  input.value = g.name;
  input.setAttribute("aria-label", g.name);
  label.replaceWith(input);
  row.draggable = false;
  let done = false;
  const finish = (keep: boolean) => {
    if (done) {
      return;
    }
    done = true;
    const name = input.value.trim();
    if (keep && name !== g.name) {
      ed.pushUndo();
      g.name = name;
      ed.changed();
    }
    // Its row drawn again, the field gone, whatever the name (unchanged, the list would be left as it is: see renderShapes).
    const list = row.closest<HTMLElement>(".re-shapes");
    if (list) {
      listDrawn.delete(list);
    }
    ed.host.showProps();
  };
  input.onkeydown = (event) => {
    event.stopPropagation();
    if (event.key === "Enter" || event.key === "Escape") {
      event.preventDefault();
      finish(event.key === "Enter");
    }
  };
  input.onclick = (event) => event.stopPropagation();
  input.onblur = () => finish(true);
  input.focus();
  input.select();
}

// ---------- Combining's own icons ----------

const svg = (body: string) =>
  `<svg class="ri" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

/** Two circles, and what each operation keeps of them (filled). */
const op = (kept: string) => svg(`<defs><clipPath id="reOpA"><circle cx="9" cy="12" r="6"/></clipPath></defs>${kept}<circle cx="9" cy="12" r="6"/><circle cx="15" cy="12" r="6"/>`);
const fill = (cx: number, extra = "") => `<circle cx="${cx}" cy="12" r="6" fill="currentColor" opacity=".45" stroke="none"${extra}/>`;
export const OP_ICONS: Record<Combine, string> = {
  union: op(fill(9) + fill(15)),
  difference: op(fill(9) + '<circle cx="15" cy="12" r="6" fill="var(--re-panel)" stroke="none" clip-path="url(#reOpA)"/>'),
  intersection: op(fill(15, ' clip-path="url(#reOpA)"')),
  xor: op(fill(9) + fill(15) + '<circle cx="15" cy="12" r="6" fill="var(--re-panel)" stroke="none" clip-path="url(#reOpA)"/>'),
};
