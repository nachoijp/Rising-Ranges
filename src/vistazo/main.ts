import OBR, { type GridType, type Image, type InteractionManager, type Item, type Permission, type Theme, type Vector2 } from "@owlbear-rodeo/sdk";
import { sceneDoors } from "./doors";
import { doorOpening } from "../relief/doorCut";
import { languageFromMetadata, type Language } from "../i18n/language";
import { translate, type TranslationKey } from "../i18n/translate";
import { formatDistance, formatHeight } from "../util/flattenGridScale";
import { gridLookOf, readGridLook } from "./gridLook";
import { getGridType } from "../util/gridAxonometry";
import { axonometryOf } from "../engine/axonometry";
import { bandSetFromMetadata } from "../bandSets/bandSets";
import { measuredBands } from "../engine/bands";
import { onGrid } from "../engine/hex";
import { computeDistanceRows } from "../distances/rows";
import { getStoredTheme } from "../theme/themes";
import { getColorString } from "../util/color";
import { bridgeTop, buildScene, inShape, propOf, type Piece, type Reliefs, type Token, type VistazoScene } from "./scene";
import { landedOwn, TOLD_LANDING_CHANNEL, type Floors, type ToldLandingMessage } from "../terrain/landing";
import type { Region } from "./view/walls";
import { settles } from "./settle";
import { anchorOf, cellToScene, sceneToCell, type Anchor } from "../relief/anchor";
import { reliefTerrain } from "../relief/vistazo";
import clip from "../terrain/clip";
import type { Moving } from "../relief/editor/session";
import { compose, inverse } from "../relief/relief";
import type { Affine } from "../relief/types";
import { Relief } from "../relief/relief";
import { watchReliefs } from "../relief/store";
import type { EditSession } from "../relief/editor/session";
import { icon, type IconName } from "../relief/editor/icons";
import { IN_TAB } from "../obr";
import { openVistazoTab, showTabLink } from "./tab";
import vistazoLogo from "../assets/vistazo.svg?raw";
import { FREE_POINT, TEMPLATE_HANDLE, VistazoView, type Camera, type DistanceLine, type Options } from "./render";
import { templateReaches, type Template, type TemplateLook, type TemplateShape } from "./templates";
import { isTemplateItem, setTemplateItem, templateItem, templateOf } from "./templateItems";
import { LIVE_DRAG_CHANNEL, type LiveDrag } from "./live";
import { SYNC_CHANNEL, SYNC_HEARTBEAT_MS, SYNC_INTERVAL_MS, SYNC_TIMEOUT_MS, type SyncMessage } from "./sync";
import { heightStepOf, stepHeight } from "../engine/heights";
import { globalSettingsFromMetadata, groundHotkey, letterToCode, setGlobalSettings } from "../settings/globalSettings";
import { setTokenHeightMarker } from "../tokenHeight/markers";
import { bodyCenterHeight, DEFAULT_TOLERANCE, excessRadius } from "../engine/distance";
import { isHexShape, originCellsAt, snapToOrigin } from "../engine/hex";
import { getTokenRadius } from "../render/iconAnchor";
import { getPluginId } from "../util/getPluginId";
import { globalSettingsFromMetadata as settingsOf, vistazoAccess } from "../settings/globalSettings";
import {
  BAR_HEIGHT,
  MIN_HEIGHT,
  MIN_WIDTH,
  VISTAZO_POPOVER_ID,
  DEFAULT_POSITION,
  closeVistazoPanel,
  moveVistazoPanel,
  onRestoreRequested,
  openVistazoPanel,
  reportPanelMinimized,
  readPanelPosition,
  savePanelPosition,
  type PanelPosition,
  readPanelSize as readSize,
  savePanelSize as saveSize,
} from "./panel";
import { fogOver, slideAtWalls, stopAtWalls, wallReach } from "./fog";
import * as itemActions from "./itemMenu";
import { mayDo } from "../background/permission";
import { lockedNow, visibleNow } from "../util/attachments";
import { MIRROR_CHANNEL, OWN_CHANNEL, REMOTE_DRAG_CHANNEL, RemoteWatch, type Fixed, type Measured, type OwnMessage, type RemoteDrag } from "./remote";
import { dragSender, othersWatching } from "./remoteObr";
import { MirrorOut, type Measure } from "./mirrorOut";
import { heightLabelText } from "../render/computeLectura";
import { resolveDisplay, showsDistance } from "../settings/display";
import { liftsTokens, shownBase, terrainOn } from "../settings/globalSettings";
import { elevationPage, footprintPage } from "../background/createTokenHeightMenu";
import { DragPath } from "../util/dragPath";
import { saveDraggedToken } from "../util/saveDrag";
import "./vistazo.css";
import { record, since, stamp, time } from "../timing";
import { enhanceSelects } from "./dropdown";
import { fillSliders } from "./slider";
// Roboto, as the extension's other pages (PluginThemeProvider): not every computer has it.
import "@fontsource/roboto/400.css";
import "@fontsource/roboto/500.css";
import "@fontsource/roboto/600.css";
import "@fontsource/roboto/700.css";
import { isMapImage } from "../relief/measure";
import { mayOpen, setFogDoor } from "./doorControl";
import { ROOM_KEY, differences, hidesRoom, isFactory, ownAfter, ownFactory, ownMatters, ownReset, ownTakeRoom, readOwn, readSeen, resolve, roomOf, roomText, saveOwn, saveSeen } from "./roomOptions";

// Before any other key listener: an open dropdown's keys are its own (see dropdown.ts).
enhanceSelects();
fillSliders();
// The page's icons from the icon files (a placeholder each, see vistazo.html); the logo from the toolbar's.
for (const el of document.querySelectorAll<HTMLElement>("[data-icon]")) {
  el.outerHTML = icon(el.dataset.icon as IconName);
}
document.getElementById("barIcon")!.innerHTML = vistazoLogo.replace(/stroke="#[0-9a-fA-F]+"/, 'stroke="currentColor"');

/** In a tab of its own (see src/obr.ts): laid out as full screen, without what's Owlbear's (its panel, its modal). */
const TAB = IN_TAB;
/**
 * The same page opened full screen (an Owlbear modal, `?full`): the
 * action's own popover can't grow past what Owlbear leaves it under its top
 * bar. Going there and back keeps the camera (CAMERA_KEY, read once).
 */
const FULL = new URLSearchParams(location.search).has("full") || TAB;

/** The controls' help, one line each (the ? at the stage's corner). */
/** A second finger this soon (ms) after the first one's brush stroke began: the stroke taken back, a pinch instead (as the 2D map's). */
const SECOND_FINGER_MS = 200;
/** The Elevation window's width (px), about Owlbear's menus' (its page fills it). */
const ELEVATION_WIDTH = 300;
/** A mouse resting this long (ms) on a menu entry with a submenu opens it. */
const SUBMENU_HOVER_MS = 200;
/** A finger held this long (ms) on a token, within HOLD_SLOP px: its menu (as a right click). As the relief editor's hold. */
const HOLD_MS = 550;
const HOLD_SLOP = 8;
const HELP_KEYS = ["vistazo.help1", "vistazo.help2", "vistazo.help3", "vistazo.help4", "vistazo.help5", "vistazo.help6", "vistazo.help7", "vistazo.help8"] as const;
const FULL_MODAL_ID = getPluginId("vistazo/full");
const CAMERA_KEY = "rising-ranges/vistazo-camera";

// The Vistazo 3D: the action's own popover, opened from its icon at the
// top, sized to most of the window. A quick look at where everything is in
// 3D — the map raised by its terrain, the tokens at their heights — that
// changes nothing in the scene. GM only for now.

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const POSE = { tilt: 55, yaw: -25 };

/**
 * What's under shapes being dragged, where they were (their outlines taken
 * back by the drag's map): the relief there without them, as pieces.
 */
function underShapes(relief: Relief, anchor: Anchor, dpi: number, moving: Moving): Piece[] {
  const back = inverse(moving.map);
  const at = ([x, y]: [number, number]): [number, number] => [back[0] * x + back[2] * y + back[4], back[1] * x + back[3] * y + back[5]];
  const closedRing = (ring: [number, number][]) => [...ring.map(at), at(ring[0])];
  const where = relief.layers.filter((layer) => moving.shapes.includes(layer.si)).map((layer) => [closedRing(layer.ring), ...layer.holes.map(closedRing)]);
  if (where.length === 0) {
    return [];
  }
  try {
    const within = (where.length === 1 ? where : clip.union(where[0], ...where.slice(1))) as [number, number][][][];
    return reliefTerrain(relief, anchor, dpi, true, new Set(moving.shapes), within).pieces;
  } catch (error) {
    console.error("Rising Ranges: 3D Glance couldn't work out what's under the shapes dragged", error);
    return [];
  }
}

/**
 * A map of a relief's cells (see ReliefEditor.xfMap) as one of the scene's px:
 * through the image the relief follows (cells to the scene, the map, and back).
 */
function sceneMap(anchor: Anchor, dpi: number, map: Affine): Affine {
  const o = cellToScene(anchor, dpi, 0, 0);
  const ex = cellToScene(anchor, dpi, 1, 0);
  const ey = cellToScene(anchor, dpi, 0, 1);
  const toScene: Affine = [ex.x - o.x, ex.y - o.y, ey.x - o.x, ey.y - o.y, o.x, o.y];
  return compose(toScene, compose(map, inverse(toScene)));
}

function applyTheme(theme: Theme) {
  const root = document.documentElement.style;
  root.setProperty("--bg", theme.background.default);
  root.setProperty("--panel", theme.background.paper);
  root.setProperty("--fg", theme.text.primary);
  root.setProperty("--muted", theme.text.secondary);
  root.setProperty("--accent", theme.primary.main);
  root.setProperty("--accent-fg", theme.primary.contrastText);
  // On the body (see vistazo.css): on the root it would make the browser paint the page opaque.
  document.body.style.colorScheme = theme.mode === "DARK" ? "dark" : "light";
  // The extension's glass panel (see GlassFrame): measured in the dark theme; the light one keeps the theme's paper.
  const dark = theme.mode === "DARK";
  root.setProperty("--glass-outer", dark ? "rgba(48, 52, 63, 0.62)" : withAlpha(theme.background.paper, 0.62));
  // Its colour without the see-through (what's drawn to look like a hole in it: the relief editor's icons).
  root.setProperty("--glass-solid", dark ? "rgb(48, 52, 63)" : theme.background.paper);
  // Icons' grey in the light theme: Owlbear's (MUI's action.active), lighter than the text's.
  if (dark) {
    root.removeProperty("--icon");
  } else {
    root.setProperty("--icon", "rgba(0, 0, 0, 0.54)");
  }
  root.setProperty("--glass-inner", withAlpha(theme.background.default, 0.2));
  root.setProperty("--divider", dark ? "rgba(255,255,255,.09)" : "rgba(20,18,30,.10)");
}

/** A CSS colour (#rgb, #rrggbb or rgb()) at an opacity. */
function withAlpha(color: string, alpha: number): string {
  const hex = color.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].replace(/./g, (c) => c + c) : hex[1];
    return `rgba(${parseInt(h.slice(0, 2), 16)}, ${parseInt(h.slice(2, 4), 16)}, ${parseInt(h.slice(4, 6), 16)}, ${alpha})`;
  }
  const rgb = color.match(/^rgba?\(([^)]+)\)$/i);
  if (rgb) {
    const [r, g, b] = rgb[1].split(",").map((v) => v.trim());
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return color;
}

// "-2": the sections as they are since they were regrouped, each folded at first.
const SECTIONS_KEY = "rising-ranges/vistazo-sections-2";

/**
 * Each section of the controls folds away by its title, remembered per
 * browser: all folded at first but Settings (what's used every day).
 */
function setUpSections() {
  const sections = [...document.querySelectorAll<HTMLFieldSetElement>("fieldset[data-section]")];
  let folded: string[] = sections.map((section) => section.dataset.section!).filter((id) => id !== "settings");
  try {
    const stored = localStorage.getItem(SECTIONS_KEY);
    if (stored) {
      folded = JSON.parse(stored);
    }
  } catch {
    // All folded, then.
  }
  for (const section of sections) {
    const legend = section.querySelector("legend")!;
    const title = legend.querySelector<HTMLElement>("[data-t]") ?? legend;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "section-toggle";
    button.innerHTML = icon("expand");
    const label = document.createElement("span");
    label.dataset.t = title.dataset.t ?? "";
    button.append(label);
    // Its text is the button's now: left on the legend, filling the texts in would write over the button.
    delete legend.dataset.t;
    legend.replaceChildren(button);
    const id = section.dataset.section!;
    const fold = (on: boolean) => {
      section.classList.toggle("collapsed", on);
      button.setAttribute("aria-expanded", String(!on));
    };
    fold(folded.includes(id));
    button.onclick = () => {
      const on = !section.classList.contains("collapsed");
      fold(on);
      folded = on ? [...new Set([...folded, id])] : folded.filter((f) => f !== id);
      try {
        localStorage.setItem(SECTIONS_KEY, JSON.stringify(folded));
      } catch {
        // Only a convenience.
      }
    };
  }
}

/** The panel's size, set from its page (Owlbear lets a page resize its popover). */
function resizePanel(width: number, height: number) {
  void OBR.popover.setWidth(VISTAZO_POPOVER_ID, width);
  void OBR.popover.setHeight(VISTAZO_POPOVER_ID, height);
}

/**
 * The corner handle resizes the panel, the panel button hides the controls
 * (small, with only the view, it's a minimap that keeps up with the scene),
 * and the minimize button shrinks it to a bar, out of the way, still open.
 */
type PanelDrag = {
  x: number;
  y: number;
  from: PanelPosition;
  to: PanelPosition;
  screen: { width: number; height: number } | null;
  busy: boolean;
  moved: boolean;
};

/**
 * A handle that drags the panel around the screen, like the Distancias
 * panel's: the page keeps the pointer while it's held (pointer capture),
 * each move reopens the panel further along (one at a time), in screen
 * coordinates so the panel moving underneath doesn't throw them off. A
 * double click sends it back to its corner.
 */
function setUpDrag(handle: HTMLElement) {
  let drag: PanelDrag | null = null;
  const size = () => ({ width: window.innerWidth, height: window.innerHeight });
  const target = (event: PointerEvent, d: PanelDrag): PanelPosition => {
    const to = { left: d.from.left + event.screenX - d.x, top: d.from.top + event.screenY - d.y };
    if (!d.screen) {
      return to;
    }
    const { width, height } = size();
    return {
      left: Math.round(Math.max(0, Math.min(to.left, d.screen.width - width))),
      top: Math.round(Math.max(0, Math.min(to.top, d.screen.height - height))),
    };
  };
  handle.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    event.stopPropagation();
    handle.setPointerCapture(event.pointerId);
    const position = readPanelPosition();
    const d: PanelDrag = { x: event.screenX, y: event.screenY, from: position, to: position, screen: null, busy: false, moved: false };
    drag = d;
    Promise.all([OBR.viewport.getWidth(), OBR.viewport.getHeight()])
      .then(([width, height]) => {
        d.screen = { width, height };
      })
      .catch(() => {});
  });
  handle.addEventListener("pointermove", (event) => {
    const d = drag;
    if (!d || d.busy) {
      return;
    }
    const to = target(event, d);
    if (to.left === d.to.left && to.top === d.to.top) {
      return;
    }
    d.to = to;
    d.moved = true;
    d.busy = true;
    const { width, height } = size();
    moveVistazoPanel(to, width, height).finally(() => {
      d.busy = false;
    });
  });
  const end = (event: PointerEvent) => {
    const d = drag;
    drag = null;
    if (!d?.moved) {
      return;
    }
    const to = target(event, d);
    const { width, height } = size();
    void moveVistazoPanel(to, width, height);
    savePanelPosition(to);
  };
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);
  handle.addEventListener("dblclick", () => {
    const { width, height } = size();
    void moveVistazoPanel(DEFAULT_POSITION, width, height);
    savePanelPosition(null);
  });
}

/** Told when the panel's minimized or brought back (the view pauses its videos meanwhile; see start). */
let onMinimized: (minimized: boolean) => void = () => {};

/**
 * The bar as wide as what's in it, its name whole and nothing left over (the name changes with the
 * language): what's laid out, less the name as it shows, plus the name as long as it is.
 */
function barWidth(): number {
  const bar = $("bar");
  const title = bar.querySelector<HTMLElement>(".bar-title")!;
  const style = getComputedStyle(bar);
  const end = bar.lastElementChild!.getBoundingClientRect().right + parseFloat(style.paddingRight) + parseFloat(style.borderRightWidth);
  return Math.ceil(end - bar.getBoundingClientRect().left - title.clientWidth + title.scrollWidth);
}

/** The bar fitted to its name again (after a change of language), if that's what shows. */
function fitBar() {
  if (document.documentElement.classList.contains("minimized")) {
    resizePanel(barWidth(), BAR_HEIGHT);
  }
}

function setUpResizing() {
  setUpDrag($("grip"));
  setUpDrag($("barGrip"));
  const isMinimized = () => document.documentElement.classList.contains("minimized");
  /** Out of the bar; `resize`: back to its size too (not when something else already made it big). */
  const unminimize = (resize: boolean) => {
    document.documentElement.classList.remove("minimized");
    onMinimized(false);
    void reportPanelMinimized(false);
    if (resize) {
      const saved = readSize();
      resizePanel(saved.width ?? 900, saved.height ?? 600);
    }
  };
  // Whether the bar's height has landed since minimizing (its width and height are set one after
  // the other: a resize meanwhile, still full height, isn't "made big again").
  let barLanded = false;
  $("minimize").onclick = () => {
    barLanded = false;
    document.documentElement.classList.add("minimized");
    onMinimized(true);
    void reportPanelMinimized(true);
    fitBar();
  };
  $("restore").onclick = () => unminimize(true);
  // The toolbar button, while it's a bar: back as its own button does.
  onRestoreRequested(() => {
    if (isMinimized()) {
      unminimize(true);
    }
  });
  // Made big while a bar (the button reopening it when the background lost count): no bar left
  // alone in a big panel, it comes back at that size.
  window.addEventListener("resize", () => {
    if (!isMinimized()) {
      return;
    }
    if (window.innerHeight <= BAR_HEIGHT * 2) {
      barLanded = true;
    } else if (barLanded) {
      unminimize(false);
    }
  });
  const app = $("app");
  const compact = (on: boolean) => {
    app.classList.toggle("compact", on);
    $("panelToggle").setAttribute("aria-pressed", String(!on));
    // Its buttons beside the title while the settings show, over the 3D view otherwise.
    (on ? $("stage") : $("asideHead")).appendChild($("tools"));
  };
  compact(readSize().compact ?? false);
  $("panelToggle").onclick = () => {
    const on = !app.classList.contains("compact");
    compact(on);
    saveSize({ compact: on });
  };
  const handle = $("resize");
  let start: { x: number; y: number; width: number; height: number } | null = null;
  let frame = 0;
  handle.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    event.stopPropagation();
    handle.setPointerCapture(event.pointerId);
    start = { x: event.screenX, y: event.screenY, width: window.innerWidth, height: window.innerHeight };
  });
  handle.addEventListener("pointermove", (event) => {
    if (!start) {
      return;
    }
    const width = Math.max(MIN_WIDTH, Math.round(start.width + event.screenX - start.x));
    const height = Math.max(MIN_HEIGHT, Math.round(start.height + event.screenY - start.y));
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      resizePanel(width, height);
      saveSize({ width, height });
    });
  });
  const end = () => {
    start = null;
  };
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);
}

function message(text: string) {
  $("app").hidden = true;
  const note = $("message");
  note.textContent = text;
  note.hidden = false;
}

/** How far the 3D view zooms out and in (times the whole map in view). */
const MIN_ZOOM = 0.35;
const MAX_ZOOM = 24;

/**
 * Small helpers of the page (nothing of start's own): a turn's angle back within ±180°, the camera's
 * tilt kept to its range, eases for the camera's moves, a pointer's modifier keys, a message to the players.
 */
const wrapYaw = (y: number) => ((((y + 180) % 360) + 360) % 360) - 180;
const broadcast = (message: SyncMessage) => OBR.broadcast.sendMessage(SYNC_CHANNEL, message, { destination: "REMOTE" }).catch(() => {});
const clampTilt = (v: number) => Math.max(0, Math.min(150, v));
const ease = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
const turn = (p: number) => Math.sin(2 * Math.PI * p);
const swell = (p: number) => (1 - Math.cos(2 * Math.PI * p)) / 2;
const modsOf = (event: PointerEvent) => ({ shift: event.shiftKey, alt: event.altKey, ctrl: event.ctrlKey || event.metaKey, clicks: 1 });

/** What's under a scene point as the Vistazo has it: the terrain, and the bridges over it (see landing.ts). */
const floorsAt = (scene: VistazoScene, at: Vector2): Floors => ({
  ground: scene.measuredAt(at.x, at.y),
  slabs: scene.bridges
    .filter((bridge) => inShape(at.x, at.y, bridge.shape))
    .map((bridge) => {
      const top = bridgeTop(bridge, at.x, at.y);
      return { top, bottom: top - (bridge.top - bridge.bottom) };
    }),
});

/**
 * The page: everything the Vistazo does, in one function (its parts share the page's state, so they're
 * kept together, in sections marked "// ---------- … ----------"), in this order:
 *
 * - Templates; Esc; who may open it; the window (size, full screen, its own tab, closing).
 * - Texts; the view (`view`, its `camera`); syncing the view to the players; camera moves.
 * - Pointer state (`mode`, `moving`, `pointers`…); the relief editor's brush; permissions (`may`);
 *   the item menu; the stage's pointer, wheel and keys.
 * - The panel's options (`options`).
 * - The scene: its items and grid (`items`, `scene`, `dpi`); what's measured; tokens dragged live;
 *   others' Mediciones and drags; the player view's fog and doors.
 * - Drawing it again (`refresh`, `later`); editing the relief (`session`); Owlbear's changes listened to.
 *
 * Most parts read `scene` (the scene as drawn, see scene.ts), `view` (the 3D view, see render.ts),
 * `items` (Owlbear's, as last heard) and `options`; a change to them goes through `refresh()`.
 */
async function start() {
  const [role, metadata, theme] = await Promise.all([OBR.player.getRole(), OBR.scene.getMetadata().catch(() => null), OBR.theme.getTheme()]);
  applyTheme(theme);
  OBR.theme.onChange(applyTheme);
  if (FULL) {
    document.documentElement.classList.add("full");
  }
  let language: Language = languageFromMetadata(metadata ?? {});
  const t = (key: TranslationKey, vars?: Record<string, string | number>) => translate(language, key, vars);
  /** Set while a token is being moved here: Esc cancels that instead of closing. */
  let cancelMove: (() => void) | null = null;
  // ---------- Volume templates (the scene's items, shared: see templateItems.ts) ----------
  /** As the scene's items have them (see syncTemplates), but those changed here and not yet saved (drafts). */
  let templates: Template[] = [];
  /**
   * Templates changed here (a handle dragged, a height key, one just put down): shown so, not as the
   * scene had them a moment before, till the scene has them so too (its change may come after the save's
   * done), or a while after it's saved (`settled`: when; 0 while it's being saved or dragged).
   */
  const drafts = new Map<string, { template: Template; settled: number }>();
  /** Templates taken away here: left out till the scene has let them go too (or a while: not let go, back). */
  const removing = new Map<string, number>();
  /** Templates still being put on the scene; and those taken away meanwhile (taken away once they're on). */
  const adding = new Set<string>();
  const removeOnceAdded = new Set<string>();
  /** How long a draft or a removal waits at most for the scene to show it (ms). */
  const SETTLE_MS = 2000;
  /** What a template is, as the scene would have it back (where, which way, how big and high: not its height there, worked out). */
  const templateKey = (template: Template) =>
    JSON.stringify([template.shape, template.look, template.size, template.lift, template.rise, Math.round(template.x * 100), Math.round(template.y * 100), Math.round(template.dir.x * 1e4), Math.round(template.dir.y * 1e4)]);
  /** Their key the last time they were shown (the list's not made again for nothing). */
  let templatesShown = "";
  /** What the room lets players do to drawings (the templates are): kept as it changes. */
  let drawingRights: Record<"CREATE" | "UPDATE" | "DELETE", boolean> = { CREATE: true, UPDATE: true, DELETE: true };
  const readDrawingRights = (permissions: Permission[]) => {
    drawingRights = { CREATE: permissions.includes("DRAWING_CREATE"), UPDATE: permissions.includes("DRAWING_UPDATE"), DELETE: permissions.includes("DRAWING_DELETE") };
  };
  OBR.room.getPermissions().then(readDrawingRights, () => {});
  OBR.room.onPermissionsChange(readDrawingRights);
  /** Whether this player may do that to templates (the GM, anything); if not, told why (and how the GM lets them). */
  const mayTemplate = (action: "CREATE" | "UPDATE" | "DELETE") => {
    if (isGM || drawingRights[action]) {
      return true;
    }
    const key = action === "CREATE" ? "vistazo.templateNoCreate" : action === "UPDATE" ? "vistazo.templateNoUpdate" : "vistazo.templateNoDelete";
    void OBR.notification.show(t(key), "WARNING");
    return false;
  };
  /** Waiting for a click to put the next one down; and a cone or a line being pointed. */
  let placing = false;
  let aiming: Template | null = null;
  /** An item waiting for a click on the one it's to be attached to (see the item menu). */
  let attaching: string | null = null;
  const setAttaching = (id: string | null) => {
    attaching = id;
    document.documentElement.classList.toggle("placing", id !== null || placing);
    document.querySelector(".pick-hint")?.remove();
    if (id) {
      const hint = document.createElement("div");
      hint.className = "pick-hint";
      hint.setAttribute("role", "status");
      // A finger's: no Esc to tell of; a ✕ instead (any pointer's, beside the text).
      const touch = matchMedia("(pointer: coarse)").matches;
      const text = document.createElement("span");
      text.textContent = t(touch ? "vistazo.attachPickTouch" : "vistazo.attachPick");
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "ib";
      cancel.innerHTML = icon("close");
      cancel.setAttribute("aria-label", t("relief.cancel"));
      cancel.title = t("relief.cancel");
      cancel.onclick = () => setAttaching(null);
      for (const type of ["pointerdown", "pointerup"]) {
        cancel.addEventListener(type, (event) => event.stopPropagation());
      }
      hint.append(text, cancel);
      $("stage").append(hint);
    }
  };
  const setPlacing = (on: boolean) => {
    placing = on;
    document.documentElement.classList.toggle("placing", on);
    $("templatePlace").setAttribute("aria-pressed", String(on));
  };
  /** The one the controls ask for, at a point of the ground. */
  const newTemplate = (ground: { x: number; y: number; z: number }): Template => {
    const units = Number(($("templateSize") as HTMLInputElement).value) || 20;
    const perCell = scale.parsed.multiplier || 1;
    return {
      id: crypto.randomUUID(),
      shape: ($("templateShape") as HTMLSelectElement).value as TemplateShape,
      look: ($("templateLook") as HTMLSelectElement).value as TemplateLook,
      x: ground.x,
      y: ground.y,
      z: ground.z,
      lift: 0,
      dir: { x: 1, y: 0 },
      rise: 0,
      size: Math.max(0.2, units / perCell),
    };
  };
  /** The template the scene's keys raise and lower: the last one put down or grabbed; and which of its points. */
  let activeTemplate: string | null = null;
  let activePart: "origin" | "tip" = "origin";
  function addTemplate(template: Template) {
    activeTemplate = template.id;
    activePart = "origin";
    setPlacing(false);
    drafts.set(template.id, { template, settled: 0 });
    adding.add(template.id);
    syncTemplates();
    // Its moving look on the map is each client's own (see background/templateLooks.ts).
    OBR.scene.items
      .addItems([templateItem(template, dpi, templateName(template))])
      .then(
        () => {
          adding.delete(template.id);
          // Taken away while it was being put on: taken away now that it's there.
          if (removeOnceAdded.delete(template.id)) {
            OBR.scene.items.deleteItems([template.id]).catch((error) => console.error("Rising Ranges: 3D Glance couldn't remove the template", error));
          }
          settleDraft(template, true);
        },
        (error) => {
          adding.delete(template.id);
          removeOnceAdded.delete(template.id);
          console.error("Rising Ranges: 3D Glance couldn't put the template on the scene", error);
          settleDraft(template, false);
        }
      );
  }
  /** A template changed here: shown so now, and saved to its item. */
  function saveTemplate(template: Template) {
    drafts.set(template.id, { template, settled: 0 });
    syncTemplates();
    OBR.scene.items
      .updateItems([template.id], ([item]) => {
        if (item) {
          setTemplateItem(item, template, dpi);
        }
      })
      .then(
        () => settleDraft(template, true),
        (error) => {
          console.error("Rising Ranges: 3D Glance couldn't save the template", error);
          settleDraft(template, false);
        }
      );
  }
  /**
   * A draft saved: kept till the scene shows it (see syncTemplates); not saved: the scene's own shown
   * again. Unless it's been changed again meanwhile.
   */
  function settleDraft(template: Template, saved: boolean) {
    const draft = drafts.get(template.id);
    if (draft?.template === template) {
      if (saved) {
        draft.settled = performance.now();
        window.setTimeout(syncTemplates, SETTLE_MS + 50);
      } else {
        drafts.delete(template.id);
      }
    }
    syncTemplates();
  }
  /** Takes templates off the scene (and out of here at once). */
  function removeTemplates(ids: string[]) {
    if (ids.length === 0) {
      return;
    }
    const now = performance.now();
    for (const id of ids) {
      drafts.delete(id);
      removing.set(id, now);
    }
    window.setTimeout(syncTemplates, SETTLE_MS + 50);
    if (activeTemplate && ids.includes(activeTemplate)) {
      activeTemplate = null;
    }
    const gone = new Set(ids);
    templates = templates.filter((template) => !gone.has(template.id));
    showTemplates();
    // Those still being put on: taken away once they're there (see addTemplate).
    const there = ids.filter((id) => !adding.has(id));
    ids.filter((id) => adding.has(id)).forEach((id) => removeOnceAdded.add(id));
    if (there.length > 0) {
      OBR.scene.items.deleteItems(there).catch((error) => console.error("Rising Ranges: 3D Glance couldn't remove the templates", error));
    }
  }
  /**
   * The templates as the scene's items have them (a player's view: not those the GM hides), at the
   * height of the ground under them; those changed here as they are here.
   */
  function syncTemplates() {
    const groundAt = scene ? scene.measuredAt : () => 0;
    const now = performance.now();
    const all = items.filter((item) => isTemplateItem(item) && ((isGM && !options.playerView) || item.visible)).map((item) => templateOf(item, groundAt)!);
    const ids = new Set(all.map((template) => template.id));
    // Taken away: left out till the scene's let them go too, or a while (not let go: back).
    for (const [id, since] of removing) {
      if (!ids.has(id) || now - since > SETTLE_MS) {
        removing.delete(id);
      }
    }
    const fromScene = all.filter((template) => !removing.has(template.id));
    // Saved here: the draft let go once the scene has it so (or a while after it was saved).
    const byId = new Map(fromScene.map((template) => [template.id, template]));
    for (const [id, draft] of drafts) {
      const there = byId.get(id);
      if (draft.settled && ((there && templateKey(there) === templateKey(draft.template)) || now - draft.settled > SETTLE_MS)) {
        drafts.delete(id);
      }
    }
    templates = [
      ...fromScene.map((template) => drafts.get(template.id)?.template ?? template),
      ...[...drafts.values()].map((draft) => draft.template).filter((draft) => !ids.has(draft.id)),
    ];
    if (activeTemplate && !templates.some((template) => template.id === activeTemplate)) {
      activeTemplate = null;
    }
    const key = JSON.stringify(templates);
    if (key !== templatesShown) {
      showTemplates();
    }
  }
  const templateName = (template: Template) => {
    const shapeKey = `vistazo.shape${template.shape[0].toUpperCase()}${template.shape.slice(1)}` as TranslationKey;
    const lookKey = `vistazo.look${template.look[0].toUpperCase()}${template.look.slice(1)}` as TranslationKey;
    return `${t(shapeKey)} · ${t(lookKey)}`;
  };
  /**
   * The tokens a template reaches: their body (round, as tall as wide)
   * within it, with the Lecturas' tolerance; all in cells (grid units up).
   */
  function updateAffected() {
    if (!scene || templates.length === 0) {
      view.setAffected(new Set());
      return;
    }
    // Never in the way of what calls it (the lines, the rings, the list): a failure is only logged.
    try {
      reachTokens(scene);
    } catch (error) {
      console.error("Rising Ranges: 3D Glance couldn't tell which tokens the templates reach", error);
    }
  }
  function reachTokens(scene: VistazoScene) {
    const bandSet = onGrid(bandSetFromMetadata(sceneMetadata), gridType);
    const tolerance = (bandSet.tolerance ?? DEFAULT_TOLERANCE) / 100;
    const reached = new Set<string>();
    for (const token of scene.tokens) {
      const radius = getTokenRadius(token.item, dpi, 0);
      const reach = radius + tolerance;
      const c = { x: token.x / dpi, y: token.y / dpi, z: bodyCenterHeight(token.terrain + token.own, radius) };
      if (templates.some((template) => templateReaches(template, c, reach, dpi))) {
        reached.add(token.id);
      }
    }
    view.setAffected(reached);
  }
  /** Drawn, and listed with a button to take each away. */
  function showTemplates() {
    templatesShown = JSON.stringify(templates);
    view.setTemplates(templates);
    updateAffected();
    const list = $("templateList");
    list.replaceChildren(
      ...templates.map((template) => {
        const item = document.createElement("li");
        const name = document.createElement("span");
        name.textContent = `${templateName(template)} · ${formatDistance(scale, template.size)}`;
        const remove = document.createElement("button");
        remove.type = "button";
        // As the Vistazo's other ways to close or take away: its icon, named.
        remove.innerHTML = icon("close");
        // Its name in the language shown, now and when it changes (see fill).
        remove.dataset.title = "vistazo.templateRemove";
        remove.title = t("vistazo.templateRemove");
        remove.setAttribute("aria-label", remove.title);
        remove.onclick = () => mayTemplate("DELETE") && removeTemplates([template.id]);
        item.append(name, remove);
        return item;
      })
    );
    $("templateClear").hidden = templates.length === 0;
  }
  $("templatePlace").onclick = () => setPlacing(placing ? false : mayTemplate("CREATE"));
  // Everyone's (they're the scene's); the GM's hidden ones too, if it's the GM (a player doesn't know they're there).
  $("templateClear").onclick = () =>
    mayTemplate("DELETE") &&
    removeTemplates([...new Set([...items.filter((item) => isTemplateItem(item) && (isGM || item.visible)).map((item) => item.id), ...templates.map((template) => template.id)])]);
  $("templateClear").hidden = true;

  // ---------- Esc: what it stops first ----------
  /** Takes the free point away, if there's one (then Esc does only that); see placePoint. */
  let clearPoint: () => boolean = () => false;
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      if (cancelMove) {
        cancelMove();
      } else if (attaching) {
        setAttaching(null);
      } else if (placing || aiming) {
        // Placing a template: Esc stops that.
        aiming = null;
        setPlacing(false);
        showTemplates();
      } else if (clearPoint()) {
        // The point gone, the panel stays.
      } else if (TAB) {
        // A tab of its own: Esc closes nothing (the X does).
      } else if (FULL) {
        leaveFull();
      } else {
        void closeVistazoPanel();
      }
    }
  });

  // ---------- Who may open it, and on what scene ----------
  // Who may open it (Settings → General): the GM always (hidden, "off", only takes its button away:
  // the relief is still edited here, from the map's menu), and the players too with "everyone".
  const isGM = role === "GM";
  const access = vistazoAccess(settingsOf(metadata ?? {}));
  if (access !== "everyone" && !isGM) {
    message(t("vistazo.gmOnly"));
    return;
  }
  // The scene may still be loading when the popover opens: say so, and start over once it's there.
  if (!metadata || !(await OBR.scene.isReady())) {
    message(t("vistazo.noScene"));
    const unsubscribe = OBR.scene.onReadyChange((ready) => {
      if (ready) {
        unsubscribe();
        window.location.reload();
      }
    });
    return;
  }
  let gridType: GridType = await getGridType();
  if (axonometryOf(gridType) > 0) {
    message(t("vistazo.axonometric"));
    // Back to a grid seen from above: it starts over.
    OBR.scene.grid.onChange((grid) => {
      if (axonometryOf(grid.type) === 0) {
        window.location.reload();
      }
    });
    return;
  }

  // ---------- The window: its size, full screen, its own tab, closing ----------
  setUpResizing();

  /** The camera handed over to the other view, for a few seconds. */
  function handCamera() {
    try {
      localStorage.setItem(CAMERA_KEY, JSON.stringify({ at: Date.now(), camera, syncing }));
    } catch {
      // It just opens as usual.
    }
  }
  function takeCamera(): { camera: Partial<Camera>; syncing?: boolean } | null {
    try {
      const stored = JSON.parse(localStorage.getItem(CAMERA_KEY) ?? "null");
      localStorage.removeItem(CAMERA_KEY);
      return stored && Date.now() - stored.at < 5000 ? stored : null;
    } catch {
      return null;
    }
  }
  /** To full screen: this panel closes, the modal opens with its camera. */
  function enterFull() {
    handCamera();
    void OBR.modal.open({ id: FULL_MODAL_ID, url: "/vistazo.html?full", fullScreen: true });
    void closeVistazoPanel(true);
  }
  /** Back from full screen: the panel opens again with its camera, and the modal closes. */
  function leaveFull() {
    handCamera();
    void openVistazoPanel();
    void OBR.modal.close(FULL_MODAL_ID);
  }
  $("fullToggle").onclick = () => (FULL ? leaveFull() : enterFull());
  /** The X: closed for good, from the panel or full screen (not back to the panel); a tab of its own, closed. */
  const closeAll = () => {
    if (TAB) {
      // A frame in the tab's page: that's what closes (opened by script, it may).
      window.parent.close();
      return;
    }
    void closeVistazoPanel();
    if (FULL) {
      void OBR.modal.close(FULL_MODAL_ID);
    }
  };
  // To a tab of its own (another screen, Owlbear left in view): this one closes.
  const tabButton = document.createElement("button");
  tabButton.className = "panel-toggle";
  tabButton.type = "button";
  tabButton.dataset.title = "vistazo.newTab";
  tabButton.innerHTML = icon("new-tab");
  tabButton.onclick = () => {
    void openVistazoTab().then((how) => {
      if (how === "ok") {
        closeAll();
      } else {
        void OBR.notification.show(t(how === "blocked" ? "vistazo.tabBlocked" : "vistazo.tabUnheard"), "WARNING");
      }
    });
  };
  $("fullToggle").before(tabButton);
  if (TAB) {
    // What's Owlbear's (its panel, its modal, the editor in it) isn't here.
    for (const el of [tabButton, $("fullToggle"), $("minimize")]) {
      el.hidden = true;
    }
    showTabLink((state) => t(state === "searching" ? "vistazo.tabSearching" : state === "lost" ? "vistazo.tabLost" : state === "taken" ? "vistazo.tabTaken" : "vistazo.tabClosed"));
  }
  $("close").onclick = closeAll;
  $("barClose").onclick = closeAll;
  $("fullToggle").dataset.title = FULL ? "vistazo.exitFull" : "vistazo.full";
  $("fullToggle").innerHTML = icon(FULL ? "fullscreen-exit" : "fullscreen");

  setUpSections();

  // ---------- Texts ----------
  const fill = () => {
    // The page's name in its language too (a browser tab's, a screen reader's).
    document.title = `Rising Ranges — ${t("vistazo.title")}`;
    for (const el of document.querySelectorAll<HTMLElement>("[data-t]")) {
      el.textContent = t(el.dataset.t as TranslationKey);
    }
    for (const el of document.querySelectorAll<HTMLElement>("[data-title]")) {
      el.title = t(el.dataset.title as TranslationKey);
      // An icon's (or the "?"'s) name; one with words of its own keeps them as its name, the hint
      // (its title) its description, as the settings' buttons have it.
      if ((el.textContent ?? "").trim().length > 1) {
        el.removeAttribute("aria-label");
      } else {
        el.setAttribute("aria-label", el.title);
      }
    }
    // The controls' help, a list (the ? at the stage's corner); its own tooltip, not the browser's.
    $("help").removeAttribute("title");
    // The "i"s: their own tooltip (on keyboard focus too, see .info), not the browser's.
    for (const el of document.querySelectorAll<HTMLElement>(".info")) {
      el.removeAttribute("title");
    }
    $("helpList").replaceChildren(
      ...HELP_KEYS.map((key) => {
        const item = document.createElement("li");
        item.textContent = t(key);
        return item;
      })
    );
  };
  fill();
  // The "?" and the "i"s by a tap too (a finger has no hover, nor the keyboard's focus): open till
  // another tap, on it or anywhere else.
  const tapOpen = (el: HTMLElement) => {
    el.addEventListener("click", (event) => {
      event.stopPropagation();
      const open = !el.classList.contains("open");
      for (const other of document.querySelectorAll(".help.open, .info.open")) {
        other.classList.remove("open");
      }
      el.classList.toggle("open", open);
    });
  };
  tapOpen($("help").parentElement!);
  for (const el of document.querySelectorAll<HTMLElement>(".info")) {
    tapOpen(el);
  }
  document.addEventListener("pointerdown", (event) => {
    for (const el of document.querySelectorAll(".help.open, .info.open")) {
      if (!el.contains(event.target as Node)) {
        el.classList.remove("open");
      }
    }
  }, true);
  // Put together (its look, icons and texts): shown in place of the spinner (see vistazo.html).
  requestAnimationFrame(() => document.documentElement.classList.add("ready"));

  let scene: VistazoScene | null = null;
  const reliefs: Reliefs = { byImage: new Map(), key: "" };
  const distance = (units: number) => (scene ? formatHeight(scene.scale, units) : String(units));
  const tokenText = (token: Token) => {
    // From the map's ground (Options → Terrain → Ground height), as the 2D marker and the Medición show it.
    const settings = globalSettingsFromMetadata(sceneMetadata);
    const terrain = shownBase(settings, token.terrain, terrainOn(settings, gridType));
    const total = terrain + token.own;
    const detail = token.bridge !== undefined
      ? t("vistazo.onBridge")
      : token.own > 0
        ? t("vistazo.flying", { terrain: distance(terrain), own: distance(token.own) })
        : token.own < 0
          ? t(Math.abs(terrain) < 1e-6 ? "vistazo.buriedGround" : "vistazo.buriedTerrain", { depth: distance(-token.own) })
          : terrain > 1e-6
            ? t("vistazo.onTerrain")
            : terrain < -1e-6
              ? t("vistazo.inPit")
              : t("vistazo.onGround");
    return { name: token.name, height: distance(total), detail: token.hidden ? `${detail} · ${t("vistazo.hidden")}` : detail };
  };

  // ---------- View ----------
  const stage = $("stage");
  // The options in layers (see roomOptions.ts): the factory's, the room's (a GM's), this browser's own.
  let roomStored = String(((await OBR.room.getMetadata().catch(() => ({}))) as Record<string, unknown>)[ROOM_KEY] ?? "");
  let roomOptions = roomOf({ [ROOM_KEY]: roomStored });
  let ownOptions = readOwn();
  // A player sees the scene as a player, always (the option is the GM's preview of it).
  const optionsShown = (): Options => (isGM ? resolve(roomOptions, ownOptions) : { ...resolve(roomOptions, ownOptions), playerView: true });
  let options = optionsShown();
  if (!isGM) {
    $("playerView").closest("label")!.hidden = true;
  }
  const view = new VistazoView(stage, tokenText, options);
  // Minimized, nothing of it shows: its videos (webm tokens and props) stop until it's back.
  onMinimized = (minimized) => view.setPaused(minimized);
  if (!view.ready) {
    message(t("vistazo.noWebgl"));
    return;
  }
  view.setOptions(options);
  const camera = view.camera;

  const tilt = $<HTMLInputElement>("tilt");
  const yaw = $<HTMLInputElement>("yaw");
  view.onCamera = () => {
    if (syncing) {
      sendCamera();
    }
    showCameraTexts();
    // (Each frame drawn: a token picked up, the free point put down, a template grabbed all draw one.)
    syncPad();
  };
  /** The touch layout's height buttons brought up to date (see syncHeightPad: set once all it reads is there). */
  let syncPad = () => {};
  /** The camera's readings and the view's button, in the language now (also after a change of it). */
  /** What showCameraTexts last wrote, each (each write, even of the same, has the page lay itself out again: every frame of an orbit). */
  const cameraTexts = new Map<string, string>();
  const writeOnce = (key: string, value: string, write: (value: string) => void) => {
    if (cameraTexts.get(key) !== value) {
      cameraTexts.set(key, value);
      write(value);
    }
  };
  const showCameraTexts = () => {
    const [turn, lean] = [Math.round(camera.yaw), Math.round(camera.tilt)];
    writeOnce("tilt", String(camera.tilt), (v) => (tilt.value = v));
    writeOnce("yaw", String(camera.yaw), (v) => (yaw.value = v));
    writeOnce("tiltOut", `${lean}°`, (v) => ($("tiltOut").textContent = v));
    writeOnce("yawOut", `${turn}°`, (v) => ($("yawOut").textContent = v));
    writeOnce("status", t("vistazo.status", { turn, tilt: lean }), (v) => ($("status").textContent = v));
    writeOnce("needle", `rotate(${camera.yaw})`, (v) => $("needle").setAttribute("transform", v));
    writeOnce("toggle", t(camera.tilt < 1 ? "vistazo.to3d" : "vistazo.toTop"), (v) => ($("toggle").textContent = v));
  };


  // ---------- Sync my view (see sync.ts) ----------
  let syncing = false;
  let lastSent = 0;
  let sendTimer: ReturnType<typeof setTimeout> | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  /** The GM's camera out, at most every SYNC_INTERVAL_MS (the last position always goes). */
  function sendCamera() {
    if (sendTimer) {
      return;
    }
    const wait = Math.max(0, SYNC_INTERVAL_MS - (performance.now() - lastSent));
    sendTimer = setTimeout(() => {
      sendTimer = null;
      lastSent = performance.now();
      void broadcast({ type: "camera", camera: { ...camera }, since: syncSince });
    }, wait);
  }
  /** When this GM began syncing (see SyncMessage). */
  let syncSince = 0;
  /** `quiet`: stopped because another GM began syncing since: the players aren't told to stop (they follow that one). */
  function setSyncing(on: boolean, quiet = false) {
    syncing = on;
    if (on) {
      syncSince = Date.now();
    }
    $("sync").setAttribute("aria-pressed", String(on));
    $("sync").classList.toggle("on", on);
    // Its text by key, so a change of language (which fills the texts in again) keeps it.
    $("sync").dataset.t = on ? "vistazo.syncStop" : "vistazo.sync";
    $("sync").textContent = t(on ? "vistazo.syncStop" : "vistazo.sync");
    if (heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
    if (on) {
      sendCamera();
      heartbeat = setInterval(() => void broadcast({ type: "camera", camera: { ...camera }, since: syncSince }), SYNC_HEARTBEAT_MS);
    } else if (!quiet) {
      void broadcast({ type: "stop" });
    }
  }

  // A player: guided while the GM's camera keeps coming, eased toward it each frame.
  let guided = false;
  let guide: Camera | null = null;
  let guideAt = 0;
  let guideFrame = 0;
  function setGuided(on: boolean) {
    guided = on;
    document.documentElement.classList.toggle("guided", on);
    for (const id of ["tilt", "yaw", "toggle", "reset"]) {
      ($(id) as HTMLInputElement | HTMLButtonElement).disabled = on;
    }
    if (!on) {
      guide = null;
      cancelAnimationFrame(guideFrame);
      guideFrame = 0;
    }
  }
  function followGuide() {
    guideFrame = 0;
    if (!guided || !guide) {
      return;
    }
    if (performance.now() - guideAt > SYNC_TIMEOUT_MS) {
      setGuided(false);
      return;
    }
    const ease = 0.25;
    const turn = wrapYaw(guide.yaw - camera.yaw);
    camera.tilt += (guide.tilt - camera.tilt) * ease;
    camera.yaw = wrapYaw(camera.yaw + turn * ease);
    camera.zoom += (guide.zoom - camera.zoom) * ease;
    camera.panX += (guide.panX - camera.panX) * ease;
    camera.panY += (guide.panY - camera.panY) * ease;
    const from = view.focusPoint();
    const to = guide.focus ?? view.middle();
    camera.focus = { x: from.x + (to.x - from.x) * ease, y: from.y + (to.y - from.y) * ease, z: from.z + (to.z - from.z) * ease };
    view.apply();
    guideFrame = requestAnimationFrame(followGuide);
  }
  if (isGM) {
    $("sync").onclick = () => setSyncing(!syncing);
    // Another GM began syncing after this one: theirs is followed, this one stops.
    OBR.broadcast.onMessage(SYNC_CHANNEL, (event) => {
      const message = event.data as SyncMessage;
      if (syncing && message.type === "camera" && message.since > syncSince) {
        setSyncing(false, true);
      }
    });
  } else {
    $("sync").hidden = true;
    OBR.broadcast.onMessage(SYNC_CHANNEL, (event) => {
      const message = event.data as SyncMessage;
      if (message.type === "stop") {
        setGuided(false);
        return;
      }
      cancelAnimationFrame(frame);
      guide = message.camera;
      guideAt = performance.now();
      if (!guided) {
        setGuided(true);
      }
      if (!guideFrame) {
        guideFrame = requestAnimationFrame(followGuide);
      }
    });
  }

  // ---------- Camera moves: animations, cinematic shots, the reset and the compass ----------
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let frame = 0;
  type Numbers = "tilt" | "yaw" | "zoom" | "panX" | "panY";
  function animateTo(target: Partial<Camera>, ms = 800) {
    cancelAnimationFrame(frame);
    const from = { ...camera };
    const turn = wrapYaw((target.yaw ?? from.yaw) - from.yaw);
    // The point it turns around glides too: from where it is to the new one (null: the map's middle).
    const focusFrom = view.focusPoint();
    const focusTo = "focus" in target ? (target.focus ?? view.middle()) : null;
    if (reduce) {
      Object.assign(camera, target);
      view.apply();
      return;
    }
    const t0 = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / ms);
      const e = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
      for (const key of Object.keys(target) as (keyof Camera)[]) {
        if (key === "focus") {
          continue;
        }
        const k = key as Numbers;
        camera[k] = k === "yaw" ? wrapYaw(from.yaw + turn * e) : from[k] + (target[k]! - from[k]) * e;
      }
      if (focusTo) {
        camera.focus =
          p < 1 || target.focus
            ? { x: focusFrom.x + (focusTo.x - focusFrom.x) * e, y: focusFrom.y + (focusTo.y - focusFrom.y) * e, z: focusFrom.z + (focusTo.z - focusFrom.z) * e }
            : null;
      }
      view.apply();
      if (p < 1) {
        frame = requestAnimationFrame(step);
      }
    };
    frame = requestAnimationFrame(step);
  }

  /**
   * The camera button: a camera move picked from a list (SHOTS), the panel and buttons out of sight (to
   * show the terrain; with Sync view on, the players see it too). After a moment it runs once, from the
   * camera as it is (the orbit: round the whole terrain), then all comes back. Those that end where they
   * began loop seamlessly when recorded. Esc or a click on the scene stops it there.
   */
  type Pose = { tilt: number; yaw: number; zoom: number };
  const SHOTS: { id: TranslationKey; ms: number; loop: boolean; at: (p: number, from: Pose) => Pose }[] = [
    { id: "vistazo.shotOrbit", ms: 20000, loop: true, at: (p, from) => ({ tilt: 55, yaw: from.yaw + 360 * p, zoom: 1 }) },
    { id: "vistazo.shotSweep", ms: 7000, loop: false, at: (p, from) => ({ tilt: 68 - 20 * ease(p), yaw: from.yaw - 35 + 70 * ease(p), zoom: from.zoom * (0.92 + 0.2 * ease(p)) }) },
    { id: "vistazo.shotPush", ms: 10000, loop: true, at: (p, from) => ({ tilt: from.tilt + 6 * swell(p), yaw: from.yaw + 12 * turn(p), zoom: from.zoom * (1 + 0.9 * swell(p)) }) },
    { id: "vistazo.shotCrane", ms: 8000, loop: false, at: (p, from) => ({ tilt: 2 + 58 * ease(p), yaw: from.yaw - 40 + 40 * ease(p), zoom: 0.85 + 0.55 * ease(p) }) },
    { id: "vistazo.shotPendulum", ms: 12000, loop: true, at: (p, from) => ({ tilt: from.tilt + 6 * turn(2 * p), yaw: from.yaw + 35 * turn(p), zoom: from.zoom }) },
  ];
  let shotFrame = 0;
  let shotEnd: ReturnType<typeof setTimeout> | undefined;
  let shooting = false;
  /** The panel was open when the move began: it's folded away meanwhile (as its own button does), then back. */
  let unfold = false;
  const sweeping = () => shooting;
  function stopSweep() {
    shooting = false;
    cancelAnimationFrame(shotFrame);
    clearTimeout(shotEnd);
    document.documentElement.classList.remove("cinematic");
    if (unfold) {
      unfold = false;
      $("app").classList.remove("compact");
    }
  }
  const pose = (p: Pose) => {
    camera.tilt = clampTilt(p.tilt);
    camera.yaw = wrapYaw(p.yaw);
    camera.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, p.zoom));
    view.apply();
  };
  function cinematic(shot: (typeof SHOTS)[number]) {
    stopSweep();
    cancelAnimationFrame(frame);
    const from: Pose = { tilt: camera.tilt, yaw: camera.yaw, zoom: camera.zoom };
    // The orbit goes round the whole terrain: from its middle.
    if (shot.id === "vistazo.shotOrbit") {
      Object.assign(camera, { panX: 0, panY: 0, focus: null });
    }
    shooting = true;
    document.documentElement.classList.add("cinematic");
    // (Only the layout: its buttons stay where they are, out of sight meanwhile.)
    unfold = !$("app").classList.contains("compact");
    if (unfold) {
      $("app").classList.add("compact");
    }
    pose(shot.at(0, from));
    const t0 = performance.now() + 800;
    const step = (now: number) => {
      if (!shooting) {
        return;
      }
      const p = Math.max(0, (now - t0) / shot.ms);
      pose(shot.at(Math.min(1, p), from));
      if (p < 1) {
        shotFrame = requestAnimationFrame(step);
      } else {
        shotEnd = setTimeout(stopSweep, 800);
      }
    };
    shotFrame = requestAnimationFrame(step);
  }
  // The list under the button.
  let shotMenu: HTMLElement | null = null;
  const closeShots = () => {
    shotMenu?.remove();
    shotMenu = null;
    $("cinematic").setAttribute("aria-expanded", "false");
  };
  $("cinematic").setAttribute("aria-haspopup", "menu");
  $("cinematic").onclick = (event) => {
    event.stopPropagation();
    if (shotMenu) {
      closeShots();
      return;
    }
    const menu = document.createElement("div");
    menu.className = "dd-menu";
    menu.setAttribute("role", "menu");
    for (const shot of SHOTS) {
      const item = document.createElement("div");
      item.className = "dd-item";
      item.setAttribute("role", "menuitem");
      item.tabIndex = -1;
      item.textContent = t(shot.id) + (shot.loop ? "  \u21bb" : "");
      if (shot.loop) {
        item.title = t("vistazo.shotLoops");
      }
      // The one under the pointer is the one in focus: one highlight, the mouse's or the keys'.
      item.onpointerenter = () => item.focus({ preventScroll: true });
      item.onclick = () => {
        closeShots();
        cinematic(shot);
      };
      item.onkeydown = (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          item.click();
        }
      };
      menu.append(item);
    }
    document.body.append(menu);
    const r = $("cinematic").getBoundingClientRect();
    menu.style.top = `${r.bottom + 6}px`;
    menu.style.left = `${Math.max(6, Math.min(window.innerWidth - menu.offsetWidth - 6, r.right - menu.offsetWidth))}px`;
    shotMenu = menu;
    $("cinematic").setAttribute("aria-expanded", "true");
    (menu.firstElementChild as HTMLElement | null)?.focus();
  };
  document.addEventListener("pointerdown", (event) => shotMenu && !shotMenu.contains(event.target as Node) && !$("cinematic").contains(event.target as Node) && closeShots(), true);
  $("stage").addEventListener("pointerdown", () => sweeping() && stopSweep(), true);
  // Esc stops it (first, wherever the focus is: not closing the window, nor anything else).
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape" && (sweeping() || shotMenu)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        closeShots();
        stopSweep();
      }
    },
    true
  );

  let lastPose = { ...POSE };
  $("toggle").onclick = () => {
    if (camera.tilt < 1) {
      animateTo(lastPose);
    } else {
      lastPose = { tilt: camera.tilt, yaw: camera.yaw };
      animateTo({ tilt: 0, yaw: 0 });
    }
  };
  $("reset").onclick = () => animateTo({ ...POSE, zoom: 1, panX: 0, panY: 0, focus: null });
  // The compass resets the view too.
  const resetView = () => {
    if (!guided) {
      animateTo({ ...POSE, zoom: 1, panX: 0, panY: 0, focus: null });
    }
  };
  $("compass").addEventListener("click", resetView);
  $("compass").addEventListener("pointerdown", (event) => event.stopPropagation());
  $("compass").addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      resetView();
    }
  });

  // ---------- What a press on the stage is doing (shared by the pointer handlers below) ----------
  // Pointer: drag orbits; the wheel held down (or Shift) pans, as in Owlbear; two fingers zoom and pan.
  const pointers = new Map<number, [number, number]>();
  let mode: "orbit" | "pan" | "pinch" | "turn" | "token" | "point" | "handle" | null = null;
  /** Three fingers (or more) turn the camera, by where their middle goes (a phone's brush paints with one, zooms with two). */
  let turnAt: [number, number] | null = null;
  const middleOf = (): [number, number] => {
    const all = [...pointers.values()];
    return [all.reduce((a, p) => a + p[0], 0) / all.length, all.reduce((a, p) => a + p[1], 0) / all.length];
  };
  /** Two fingers down: a pinch from where they are now. */
  const pinchNow = () => {
    const [a, b] = [...pointers.values()];
    pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), zoom: camera.zoom, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
    mode = "pinch";
  };
  /** A template's handle being dragged: which template, and which handle. */
  let handleDrag: { id: string; part: "origin" | "tip" } | null = null;
  /** The free point being dragged: the level it moves over (grid units) and where it was grabbed from. */
  let pointDrag: { level: number; grab: { x: number; y: number } } | null = null;
  let last: [number, number] | null = null;
  let pinch: { d: number; zoom: number; mid: [number, number] } | null = null;
  /** Panning moves the point the camera turns around (not the picture), so it always turns around the screen's middle. */
  const panBy = (dx: number, dy: number) => {
    const from = view.focusPoint();
    const by = view.screenDelta(dx, dy);
    camera.focus = { x: from.x - by.x, y: from.y - by.y, z: from.z };
  };
  // A click on a token (no drag) selects it in Owlbear; a second one soon after turns the camera around it.
  // A double click on the terrain turns it around that point.
  let press: { token: string | null; x: number; y: number } | null = null;
  /**
   * A token (or prop) being moved here (the GM's left drag on it): it follows the
   * terrain under the cursor, snapped to the grid, through Owlbear's own
   * drag (others see it move, its marker rides along); Z/X (the scene's
   * keys) change its own height meanwhile. Written on release; Esc undoes it.
   */
  let moving: {
    id: string;
    item: Image;
    /** The level it's dragged over (grid units up: its height when grabbed). */
    level: number;
    /** From the point under the cursor (on that level) to the token's position, scene px. */
    grab: Vector2;
    own: number;
    startOwn: number;
    /** Its height was stepped in this drag: then it isn't landed where it's dragged (see landing.ts). */
    heightSet: boolean;
    started: boolean;
    interaction: Promise<InteractionManager<Image>> | null;
    /** Where it's shown (and measured from): on the grid, as Owlbear's own drag shows it. */
    position: Vector2;
    /** Where the cursor has taken it, off the grid (stopped and slid at the walls): what it's snapped from. */
    free: Vector2;
    /**
     * The last snap asked of Owlbear, and the last one shown: one coming back older than that is dropped
     * (not every one but the last: asked at each move, they'd all be, while the pointer keeps going).
     * Infinity once it's let go. Null shown: none yet (the first shows, even where it was).
     */
    snapAsk: number;
    snapShown: number | null;
    path: DragPath;
    /**
     * How near the fog's walls its middle may come (see wallReach: its light's source radius, and a hair
     * more, so Owlbear doesn't put it back); null if they don't stop it (no light, hidden). And the local
     * items it's asked of (lights and walls of this client's own: read when it's grabbed).
     */
    reach: number | null;
    local: Item[];
  } | null = null;
  /** Kept further from a wall than Owlbear asks (see wallReach): where it's put back is a few px further. */
  const WALL_MARGIN = 0.02;
  /**
   * Where the stage is on the page, read again on any event but a move (a move reads it as the last
   * did: read after a frame's writes, it'd have the page lay itself out again first, each move of a drag:
   * the distance lines', see VistazoView.drawLines), or when the stage's size changed.
   */
  let stageRect: DOMRect | null = null;
  new ResizeObserver(() => (stageRect = null)).observe(stage);
  const stagePoint = (event: { clientX: number; clientY: number; type?: string }) => {
    if (!stageRect || event.type !== "pointermove") {
      stageRect = stage.getBoundingClientRect();
    }
    return { x: event.clientX - stageRect.left, y: event.clientY - stageRect.top };
  };
  /**
   * Tokens let go, shown where they landed (see live) till the scene has them there: the token's saved
   * along the way it went, a step at a time (so the fog's walls don't stop it), and those steps come
   * back later than they're written, some after the last. By token: where it landed, and the wait's end.
   */
  const landing = new Map<string, { at: Vector2 | null; until: number }>();
  /**
   * How long (ms) a landing is waited for at most once it's saved (a save that never shows, or one
   * Owlbear put elsewhere: a wall in the way), then the scene's place.
   */
  const LANDING_MS = 1000;
  /** The tokens whose landing the scene now shows (or waited for long enough): following the scene again. */
  const landed = () => {
    let any = false;
    for (const [id, wait] of landing) {
      const item = items.find((i) => i.id === id);
      const there = !!wait.at && !!item && Math.hypot(item.position.x - wait.at.x, item.position.y - wait.at.y) < 0.5;
      if (there || performance.now() > wait.until) {
        landing.delete(id);
        dropLive(id);
        any = true;
      }
    }
    if (any) {
      showDistances();
      // Now the relief can follow the fog (see refresh).
      later();
    }
  };
  /**
   * The drag over: shown where it was let go till `saved` (the place it's saved at, null: back where it
   * started) is what the scene has (see landing); then the scene's own place, the rings following it.
   */
  const endMove = (saved: Promise<Vector2 | null | void> = Promise.resolve(null)) => {
    const dragged = !!moving?.started;
    moving = null;
    cancelMove = null;
    // Its Medición off the maps (a press that never became a drag had none there).
    if (dragged) {
      mirrorMeasure();
    }
    if (draggingId) {
      const id = draggingId;
      draggingId = null;
      void saved
        .catch(() => null)
        .then((at) => {
          landing.set(id, { at: at ?? null, until: performance.now() + LANDING_MS });
          landed();
          setTimeout(landed, LANDING_MS + 50);
        });
    }
  };
  let lastClick = { token: "", at: 0, x: 0, y: 0 };

  // ---------- The relief editor's terrain brush, on the 3D terrain ----------
  // With it in hand, the left button paints where the pointer is on the terrain (as on the 2D map, its
  // keys too); the right one still turns the camera, the middle one moves it.
  /** The pointer painting (pressed on the terrain), if one is. */
  let brushPointer: number | null = null;
  /** The edited map's cell under the pointer on the terrain (null: none, or no brush in hand). */
  const brushCell = (event: PointerEvent) => {
    const map = session && items.find((item): item is Image => item.id === session!.imageId && item.type === "IMAGE");
    if (!session?.brush.active() || !map || !scene) {
      return null;
    }
    const at = stagePoint(event);
    const ground = view.pickTerrain(at.x, at.y);
    if (!ground) {
      return null;
    }
    const [x, y] = sceneToCell(anchorOf(map), dpi, ground.x, ground.y);
    return { x, y, anchor: anchorOf(map) };
  };
  /** The brush's ring round a cell, on the terrain (or none). */
  const showBrush = (cell: { x: number; y: number; anchor: Anchor } | null) => {
    if (!cell || !session) {
      view.setBrushRing(null);
      stage.classList.remove("re-brushing");
      return;
    }
    const r = session.brush.radius();
    const ring = Array.from({ length: 48 }, (_, i) => cellToScene(cell.anchor, dpi, cell.x + r * Math.cos((i / 48) * Math.PI * 2), cell.y + r * Math.sin((i / 48) * Math.PI * 2)));
    view.setBrushRing(ring);
    stage.classList.add("re-brushing");
  };
  /**
   * A finger's brush (a phone's): the fingers down on the stage, when the stroke began; and a pinch taken
   * over by the camera, till every finger's lifted (no painting meanwhile). As the 2D map's: a second finger
   * soon after the first takes its stroke back and zooms and pans instead; a later one's ignored.
   */
  const brushTouches = new Map<number, [number, number]>();
  let brushPressedAt = 0;
  let brushPinching = false;
  /** The camera given the fingers down (the event of the last one goes on to its handler). */
  const pinchFrom = (except: number) => {
    brushPinching = true;
    showBrush(null);
    for (const [id, at] of brushTouches) {
      if (id !== except && !pointers.has(id)) {
        pointers.set(id, at);
        stage.setPointerCapture(id);
      }
    }
  };
  const fingerUp = (event: PointerEvent) => {
    brushTouches.delete(event.pointerId);
    if (brushTouches.size === 0) {
      brushPinching = false;
    }
  };
  stage.addEventListener("pointerup", fingerUp);
  stage.addEventListener("pointercancel", fingerUp);
  stage.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || !session?.brush.active() || (event.target as Element).closest("button")) {
      return;
    }
    if (event.pointerType === "touch") {
      brushTouches.set(event.pointerId, [event.clientX, event.clientY]);
      // Pinching already: the camera's (this finger too).
      if (brushPinching) {
        return;
      }
      if (brushTouches.size > 1) {
        if (brushPointer === null || performance.now() - brushPressedAt < SECOND_FINGER_MS) {
          // The first one's stroke (if it began one) taken back; both fingers the camera's.
          if (brushPointer !== null) {
            brushPointer = null;
            session.brush.cancel();
          }
          pinchFrom(event.pointerId);
          return;
        }
        // Later: the stroke goes on, this finger nothing.
        event.stopImmediatePropagation();
        event.preventDefault();
        return;
      }
      brushPressedAt = performance.now();
    }
    // Caught here, before the camera's own (see below).
    event.stopImmediatePropagation();
    event.preventDefault();
    stage.focus({ preventScroll: true });
    const cell = brushCell(event);
    if (cell) {
      brushPointer = event.pointerId;
      stage.setPointerCapture(event.pointerId);
      session.brush.down(cell, modsOf(event));
    }
    showBrush(cell);
  });
  stage.addEventListener("pointermove", (event) => {
    if (brushTouches.has(event.pointerId)) {
      brushTouches.set(event.pointerId, [event.clientX, event.clientY]);
    }
    if (!session?.brush.active() || brushPinching) {
      if (stage.classList.contains("re-brushing")) {
        showBrush(null);
      }
      return;
    }
    const held = brushPointer === event.pointerId;
    // Turning or moving the camera (another button held): only the ring.
    if (!held && pointers.size > 0) {
      showBrush(null);
      return;
    }
    const cell = brushCell(event);
    if (cell) {
      session.brush.move(cell, modsOf(event), held);
    } else if (!held) {
      session.brush.leave();
    }
    showBrush(cell);
  });
  const brushUp = (event: PointerEvent) => {
    if (brushPointer !== event.pointerId) {
      return;
    }
    event.stopImmediatePropagation();
    brushPointer = null;
    session?.brush.up();
  };
  stage.addEventListener("pointerup", brushUp);
  stage.addEventListener("pointercancel", brushUp);
  stage.addEventListener("pointerleave", () => {
    if (brushPointer === null && session) {
      session.brush.leave();
      showBrush(null);
    }
  });

  stage.addEventListener("contextmenu", (event) => event.preventDefault());
  // Nor the browser's menu on the panel (it's an app, not a page); but in a text field (copy, paste).
  document.addEventListener("contextmenu", (event) => {
    const target = event.target as HTMLElement | null;
    if (!target?.closest("input, textarea, [contenteditable]")) {
      event.preventDefault();
    }
  });

  // ---------- What this player may do to items (the room's permissions) ----------
  // Who may do what to an item, as on the map (see background/permission.ts' canUpdateItem): the GM
  // anything; a player what the room's permissions let them, for its layer (characters only their own,
  // with "owner only" on).
  let roomPermissions: Permission[] = await OBR.room.getPermissions().catch(() => []);
  /** The doors shown again (who may open them follows the permissions): set once they can be (see showDoors). */
  let doorsAgain: (() => void) | null = null;
  OBR.room.onPermissionsChange((next) => {
    roomPermissions = next;
    doorsAgain?.();
  });
  const may = (item: Item, action: "CREATE" | "UPDATE" | "DELETE") => isGM || mayDo(item, action, (p) => roomPermissions.includes(p), OBR.player.id);
  const canMove = (item: Item) => may(item, "UPDATE");
  /** The scene's items by id, for what an attachment takes from its parents (see util/attachments.ts). */
  let byIdOf: { items: typeof items; byId: Map<string, Item> } | null = null;
  const itemsById = () => {
    // Worked out once for each list of the scene's items (a drag asks every move).
    if (byIdOf?.items !== items) {
      byIdOf = { items, byId: new Map(items.map((item) => [item.id, item])) };
    }
    return byIdOf.byId;
  };
  // ---------- The item menu: a right click on a token or a prop, as Owlbear's own (what each may: see may) ----------
  let itemMenu: HTMLElement | null = null;
  const closeItemMenu = () => {
    itemMenu?.remove();
    itemMenu = null;
    // Its submenu with it (see openElevation).
    closeElevation();
  };
  /**
   * A token's Elevation entry from the 2D map's menu (its height, footprint and base), its very page in a
   * window of Owlbear's beside the click: it works on what's picked, so the token's picked first.
   */
  const ELEVATION_POPOVER_ID = getPluginId("popover/vistazoElevation");
  let elevationOpen = false;
  const openElevation = async (id: string, from: HTMLElement, altitude: boolean) => {
    const settings = globalSettingsFromMetadata(sceneMetadata);
    const tall = liftsTokens(settings, gridType) && (settings.isoSunkHead ?? true);
    // The base too: whoever's here can open the Vistazo. In the extension's glass (see tokenHeight.css).
    const page = altitude ? elevationPage(heightStepOf(bandSetFromMetadata(sceneMetadata)), tall, true) : footprintPage(tall, true);
    elevationFor = id;
    await OBR.player.select([id]);
    // As a submenu: beside its entry (its right edge, or its menu's left one if there's no room), its top
    // the entry's; on Owlbear's page, the panel's corner and where it is in it (full screen: the window's).
    const corner = FULL ? { left: 0, top: 0 } : readPanelPosition();
    const r = from.getBoundingClientRect();
    const box = from.closest(".dd-menu")?.getBoundingClientRect() ?? r;
    const [width, height] = await Promise.all([OBR.viewport.getWidth(), OBR.viewport.getHeight()]).catch(() => [window.innerWidth, window.innerHeight]);
    let left = corner.left + box.right + 2;
    if (left + ELEVATION_WIDTH > width - 4) {
      left = corner.left + box.left - ELEVATION_WIDTH - 2;
    }
    const top = Math.max(4, Math.min(height - page.height - 4, corner.top + r.top - 6));
    from.classList.add("open");
    elevationOpen = true;
    await OBR.popover.open({
      id: ELEVATION_POPOVER_ID,
      url: `${page.url}&glass`,
      width: ELEVATION_WIDTH,
      height: page.height,
      anchorReference: "POSITION",
      anchorPosition: { left: Math.round(Math.max(4, left)), top: Math.round(top) },
      anchorOrigin: { horizontal: "LEFT", vertical: "TOP" },
      transformOrigin: { horizontal: "LEFT", vertical: "TOP" },
      hidePaper: true,
      // No layer of Owlbear's over the screen to close it (a right click there got the browser's menu,
      // and a press on the Vistazo never reached it): closed by the Vistazo, or the selection changing.
      disableClickAway: true,
    });
  };
  /** The token whose Elevation is open: picked something else (or nothing, on the map), it's closed. */
  let elevationFor: string | null = null;
  OBR.player.onChange((player) => {
    const picked = player.selection ?? [];
    if (elevationOpen && elevationFor && !(picked.length === 1 && picked[0] === elevationFor)) {
      closeItemMenu();
    }
  });
  /** Closed with its menu, by a press back in the Vistazo (Owlbear's click away doesn't see one in here), or Esc. */
  const closeElevation = () => {
    document.querySelector(".dd-sub.open")?.classList.remove("open");
    elevationFor = null;
    if (elevationOpen) {
      elevationOpen = false;
      void OBR.popover.close(ELEVATION_POPOVER_ID).catch(() => {});
    }
  };
  // (Not a press on its own entry: that leaves it open.)
  document.addEventListener("pointerdown", (event) => !(event.target as Element | null)?.closest?.(".dd-sub.open") && closeElevation(), true);
  document.addEventListener("keydown", (event) => event.key === "Escape" && closeElevation(), true);
  const openItemMenu = (id: string, x: number, y: number) => {
    closeItemMenu();
    const item = (scene?.tokens.find((tk) => tk.id === id) ?? scene?.props.find((p) => p.id === id))?.item;
    if (!item) {
      return;
    }
    const menu = document.createElement("div");
    menu.className = "dd-menu";
    menu.setAttribute("role", "menu");
    /** An entry; `sub`: it opens a submenu beside it (the menu stays), run with its own element. */
    const entry = (key: TranslationKey, run: (el: HTMLElement) => Promise<unknown> | void, danger = false, sub = false) => {
      const el = document.createElement("div");
      el.className = (danger ? "dd-item danger" : "dd-item") + (sub ? " dd-sub" : "");
      el.setAttribute("role", "menuitem");
      el.tabIndex = -1;
      el.textContent = t(key);
      if (sub) {
        el.setAttribute("aria-haspopup", "true");
        el.insertAdjacentHTML("beforeend", `<span class="dd-chev" aria-hidden="true">${icon("expand", 270)}</span>`);
      }
      const go = () => void Promise.resolve(run(el)).catch((error) => console.error("Rising Ranges: 3D Glance couldn't change the item", error));
      // A mouse resting on a submenu's entry opens it, as Owlbear's menus do; on another, it's closed.
      let rest = 0;
      el.onpointerenter = (event) => {
        el.focus({ preventScroll: true });
        if (event.pointerType !== "mouse") {
          return;
        }
        if (!sub) {
          closeElevation();
        } else if (!el.classList.contains("open")) {
          rest = window.setTimeout(go, SUBMENU_HOVER_MS);
        }
      };
      el.onpointerleave = () => clearTimeout(rest);
      el.onclick = () => {
        clearTimeout(rest);
        if (!sub) {
          closeItemMenu();
        } else if (el.classList.contains("open")) {
          // Open already (the mouse rested on it): left so.
          return;
        }
        go();
      };
      el.onkeydown = (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          el.click();
        } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          const all = [...menu.querySelectorAll<HTMLElement>(".dd-item")];
          all[(all.indexOf(el) + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length].focus();
        }
      };
      menu.append(el);
    };
    // Each as the room's permissions let this player (see may).
    if (may(item, "UPDATE")) {
      entry("vistazo.attach", () => setAttaching(id));
      if (item.attachedTo) {
        entry("vistazo.detach", () => itemActions.attach(id, null));
      }
      // Locked (or hidden) by what it's attached to: nothing to change here (it'd change nothing seen).
      if (item.locked || !lockedNow(itemsById(), item)) {
        entry(item.locked ? "vistazo.unlock" : "vistazo.lock", () => itemActions.setLocked(id, !item.locked));
      }
    }
    // Only the GM's, whatever the permissions (as Owlbear's Hide/Show).
    if (isGM && (!item.visible || visibleNow(itemsById(), item))) {
      entry(item.visible ? "vistazo.hide" : "vistazo.show", () => itemActions.setVisible(id, !item.visible));
    }
    if (may(item, "CREATE")) {
      // A cell aside, as a token's next spot.
      entry("vistazo.duplicate", async () => {
        const copy = await itemActions.duplicate(id, { x: dpi, y: 0 });
        if (copy) {
          await OBR.player.select([copy]);
        }
      });
    }
    // Before Borrar: the token's Elevation (or Footprint) entry, the 2D menu's own page (not in a tab of its own: its
    // window would open in Owlbear's, not here).
    if (may(item, "UPDATE") && !TAB) {
      const settings = globalSettingsFromMetadata(sceneMetadata);
      const altitude = (settings.enableAltitude ?? true) && !!settings.showAltitudeMenu;
      entry(altitude ? "toolbar.altura" : "footprint.label", (el) => openElevation(id, el, altitude), false, true);
    }
    if (may(item, "DELETE")) {
      entry("vistazo.delete", () => itemActions.remove(id), true);
    }
    if (!menu.firstElementChild) {
      return;
    }
    document.body.append(menu);
    menu.style.left = `${Math.max(6, Math.min(window.innerWidth - menu.offsetWidth - 6, x))}px`;
    menu.style.top = `${Math.max(6, Math.min(window.innerHeight - menu.offsetHeight - 6, y))}px`;
    itemMenu = menu;
    (menu.firstElementChild as HTMLElement | null)?.focus();
  };
  document.addEventListener("pointerdown", (event) => itemMenu && !itemMenu.contains(event.target as Node) && closeItemMenu(), true);
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape" && itemMenu) {
        event.preventDefault();
        event.stopImmediatePropagation();
        closeItemMenu();
      }
    },
    true
  );

  // ---------- The stage's pointer, wheel and keys: orbit, pan, zoom, dragging tokens and templates, the free point ----------
  /** A right press on an item: its menu, if let go there (a right drag turns the camera instead). */
  let rightPress: { token: string; x: number; y: number } | null = null;
  /**
   * A finger held still on a token or a prop (a phone has no right button): its menu, as a right click
   * opens it. Where it went down, till it moves or lifts (see HOLD_MS).
   */
  let hold: { timer: number; x: number; y: number } | null = null;
  const dropHold = () => {
    if (hold) {
      clearTimeout(hold.timer);
      hold = null;
    }
  };
  stage.addEventListener("mousedown", (event) => {
    if (event.button === 1) {
      event.preventDefault();
    }
  });
  stage.addEventListener("auxclick", (event) => event.preventDefault());
  stage.addEventListener("pointerdown", (event) => {
    // The stage's own buttons (the panel toggle) keep their clicks.
    if ((event.target as Element).closest("button")) {
      return;
    }
    // Attaching an item: this press picks what to (anything else: not attached).
    if (attaching && event.button === 0) {
      event.preventDefault();
      const child = attaching;
      setAttaching(null);
      const at = stagePoint(event);
      const parent = view.tokenAt(event.target) ?? view.propAt(at.x, at.y);
      if (parent && parent !== child && scene && [...scene.tokens, ...scene.props].some((p) => p.id === parent)) {
        void itemActions
          .canAttach(child, parent)
          .then(async (ok) => {
            if (ok) {
              await itemActions.attach(child, parent);
            } else {
              await OBR.notification.show(t("vistazo.attachLoop"), "WARNING");
            }
          })
          .catch((error) => console.error("Rising Ranges: 3D Glance couldn't attach the item", error));
      }
      return;
    }
    // Placing a template: this press puts it down (a cone or a line: from here, pointed by the drag).
    if (placing && event.button === 0 && scene) {
      event.preventDefault();
      const at = stagePoint(event);
      const ground = view.pickTerrain(at.x, at.y);
      if (ground) {
        const template = newTemplate(ground);
        if (template.shape === "cone" || template.shape === "line") {
          aiming = template;
          stage.setPointerCapture(event.pointerId);
          view.setTemplates([...templates, template]);
        } else {
          addTemplate(template);
        }
      }
      return;
    }
    // Guided by the GM's camera: it isn't this player's to move.
    if (guided) {
      return;
    }
    event.preventDefault();
    stage.focus({ preventScroll: true });
    cancelAnimationFrame(frame);
    const point = stagePoint(event);
    press = pointers.size === 0 && event.button === 0 ? { token: view.tokenAt(event.target) ?? view.propAt(point.x, point.y), x: event.clientX, y: event.clientY } : null;
    const right = pointers.size === 0 && event.button === 2 ? (view.tokenAt(event.target) ?? view.propAt(point.x, point.y)) : null;
    rightPress = right && scene && [...scene.tokens, ...scene.props].some((p) => p.id === right) ? { token: right, x: event.clientX, y: event.clientY } : null;
    // A left press on an unlocked token or prop, without Shift: ready to move it (from the first few px of drag).
    const pressed = press?.token && !event.shiftKey ? (scene?.tokens.find((t) => t.id === press!.token) ?? scene?.props.find((p) => p.id === press!.token)) : undefined;
    if (pressed && !lockedNow(itemsById(), pressed.item) && canMove(pressed.item)) {
      const at = stagePoint(event);
      // Dragged over a level at its height when grabbed (see pickPlane), not over whatever's under the cursor.
      const level = pressed.terrain + pressed.own;
      const ground = view.pickPlane(at.x, at.y, level) ?? view.pickTerrain(at.x, at.y);
      if (ground) {
        moving = {
          id: pressed.id,
          item: pressed.item,
          level,
          grab: { x: pressed.item.position.x - ground.x, y: pressed.item.position.y - ground.y },
          own: pressed.own,
          startOwn: pressed.own,
          heightSet: false,
          started: false,
          interaction: null,
          position: pressed.item.position,
          free: pressed.item.position,
          snapAsk: 0,
          snapShown: null,
          path: new DragPath(pressed.item.position),
          reach: null,
          local: localItems,
        };
        // The walls stop it as Owlbear's would (see wallReach); this client's own lights and walls read
        // now (only the player view keeps them), the scene's as they are.
        const grabbed = moving;
        const reachOf = (local: Item[]) => {
          const reach = wallReach(grabbed.item, items, local);
          grabbed.local = local;
          grabbed.reach = reach === null ? null : reach + dpi * WALL_MARGIN;
        };
        reachOf(localItems);
        void OBR.scene.local.getItems().then(reachOf, () => {});
      }
    }
    // A press on a template's handle: ready to move it (its origin) or turn it (its tip).
    handleDrag = null;
    if (press?.token?.startsWith(TEMPLATE_HANDLE)) {
      const [id, part] = press.token.slice(TEMPLATE_HANDLE.length).split(":");
      const template = templates.find((t) => t.id === id);
      if (template && mayTemplate("UPDATE")) {
        handleDrag = { id, part: part === "tip" ? "tip" : "origin" };
        activeTemplate = id;
        activePart = handleDrag.part;
      }
    }
    // A press on the free point's marker: ready to drag it (anyone can: it's only this view's).
    pointDrag = null;
    if (press?.token === FREE_POINT && freePoint && scene) {
      const at = stagePoint(event);
      const level = scene.measuredAt(freePoint.x, freePoint.y) + freePoint.own;
      const ground = view.pickPlane(at.x, at.y, level);
      if (ground) {
        pointDrag = { level, grab: { x: freePoint.x - ground.x, y: freePoint.y - ground.y } };
      }
    }
    stage.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, [event.clientX, event.clientY]);
    stage.classList.add("dragging");
    if (pointers.size >= 3) {
      mode = "turn";
      turnAt = middleOf();
    } else if (pointers.size === 2) {
      pinchNow();
    } else {
      mode = moving ? "token" : handleDrag ? "handle" : pointDrag ? "point" : event.button === 1 || event.shiftKey ? "pan" : "orbit";
      last = [event.clientX, event.clientY];
    }
    dropHold();
    const held = press?.token;
    if (event.pointerType === "touch" && pointers.size === 1 && held && scene && [...scene.tokens, ...scene.props].some((p) => p.id === held)) {
      const [x, y] = [event.clientX, event.clientY];
      hold = {
        x,
        y,
        timer: window.setTimeout(() => {
          hold = null;
          if (moving?.started || pointers.size !== 1) {
            return;
          }
          // Not moved, nor turned round it, nor picked: only its menu.
          if (moving) {
            endMove();
          }
          mode = null;
          last = null;
          press = null;
          openItemMenu(held, x, y);
        }, HOLD_MS),
      };
    }
  });
  stage.addEventListener("pointermove", (event) => {
    if (!pointers.has(event.pointerId)) {
      return;
    }
    if (hold && Math.hypot(event.clientX - hold.x, event.clientY - hold.y) > HOLD_SLOP) {
      dropHold();
    }
    pointers.set(event.pointerId, [event.clientX, event.clientY]);
    if (mode === "turn" && turnAt && pointers.size >= 3) {
      const now = middleOf();
      camera.yaw = wrapYaw(camera.yaw - (now[0] - turnAt[0]) * 0.3);
      camera.tilt = clampTilt(camera.tilt - (now[1] - turnAt[1]) * 0.25);
      turnAt = now;
    } else if (mode === "pinch" && pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      camera.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, (pinch.zoom * Math.hypot(a[0] - b[0], a[1] - b[1])) / pinch.d));
      const mid: [number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      panBy(mid[0] - pinch.mid[0], mid[1] - pinch.mid[1]);
      pinch.mid = mid;
    } else if (last) {
      const dx = event.clientX - last[0];
      const dy = event.clientY - last[1];
      last = [event.clientX, event.clientY];
      // A template's handle dragged: its origin moves it (over the ground), its tip turns it.
      if (mode === "handle" && handleDrag && scene) {
        const drag = handleDrag;
        const template = templates.find((t) => t.id === drag.id);
        const at = stagePoint(event);
        const ground = template && (view.pickPlane(at.x, at.y, template.z) ?? view.pickTerrain(at.x, at.y));
        if (template && ground) {
          let next: Template = template;
          if (drag.part === "origin") {
            // Keeping its height over the ground.
            next = { ...template, x: ground.x, y: ground.y, z: scene.measuredAt(ground.x, ground.y) + template.lift };
          } else {
            const [dx, dy] = [ground.x - template.x, ground.y - template.y];
            const length = Math.hypot(dx, dy);
            if (length > dpi * 0.1) {
              next = { ...template, dir: { x: dx / length, y: dy / length } };
            }
          }
          // Shown as it goes; saved when it's let go (see up).
          drafts.set(next.id, { template: next, settled: 0 });
          templates = templates.map((t) => (t.id === next.id ? next : t));
          view.setTemplates(templates);
          updateAffected();
        }
        return;
      }
      // The free point dragged: over a level at its height, its rings and lines following it.
      if (mode === "point" && pointDrag && freePoint) {
        const at = stagePoint(event);
        const ground = view.pickPlane(at.x, at.y, pointDrag.level);
        if (ground) {
          placePoint({ x: ground.x + pointDrag.grab.x, y: ground.y + pointDrag.grab.y, own: freePoint.own });
        }
        return;
      }
      if (mode === "token" && moving) {
        const move = moving;
        if (!move.started && press && Math.hypot(event.clientX - press.x, event.clientY - press.y) < 5) {
          return;
        }
        if (!move.started) {
          move.started = true;
          move.interaction = OBR.interaction.startItemInteraction(move.item);
          cancelMove = () => {
            void move.interaction?.then(([, stop]) => stop());
            endMove();
            mode = null;
            dropLive(move.id);
            dragSender().end(move.id, null);
            refresh();
          };
        }
        const at = stagePoint(event);
        const ground = view.pickPlane(at.x, at.y, move.level);
        if (ground) {
          // Its way follows the cursor, unsnapped: Owlbear stops a drag at the walls of the dynamic
          // fog (its own, or Smoke & Spectre's), and a jump from cell to cell across a corner would
          // cut through one. Stopped at those walls here too, as Owlbear's map does (else it'd go
          // through, its light showing what's beyond, and go back once dropped).
          const wanted = { x: ground.x + move.grab.x, y: ground.y + move.grab.y };
          const free = move.reach !== null ? slideAtWalls(move.free, wanted, items, move.local, move.reach) : wanted;
          move.free = free;
          move.path.add(free, dpi * 0.1);
          // Shown on the grid, cell to cell, as Owlbear's own drag (where it's snapped to as it's let go:
          // see finishMove); where a wall's between, where it is. Till Owlbear tells, where it was shown.
          const ask = ++move.snapAsk;
          void OBR.scene.grid.snapPosition(free).then(
            (near) => {
              if (moving !== move || move.snapAsk === Infinity || (move.snapShown !== null && ask <= move.snapShown)) {
                return;
              }
              const first = move.snapShown === null;
              move.snapShown = ask;
              const reached = move.reach !== null ? stopAtWalls(free, near, items, move.local, move.reach) : near;
              const position = Math.hypot(reached.x - near.x, reached.y - near.y) < 0.5 ? near : free;
              if (!first && position.x === move.position.x && position.y === move.position.y) {
                return;
              }
              move.position = position;
              // As high as it lands there: onto a bridge, off one (see landing.ts), as the 2D map lands it.
              if (!move.heightSet && scene && (globalSettingsFromMetadata(sceneMetadata).enableAltitude ?? true)) {
                move.own = landedOwn(move.startOwn, floorsAt(scene, move.item.position), floorsAt(scene, position));
              }
              void move.interaction?.then(([update]) => {
                if (moving === move) {
                  update((token) => {
                    token.position = position;
                  });
                }
              });
              showTokenAt(move.id, position, move.own);
              // To the others' Vistazos too, unless it's hidden; and on the maps, its Medición.
              dragSender().move(move.id, position, visibleNow(itemsById(), move.item));
              mirrorMeasure();
            },
            () => {}
          );
        }
        return;
      }
      if (mode === "pan") {
        panBy(dx, dy);
      } else {
        camera.yaw = wrapYaw(camera.yaw - dx * 0.3);
        camera.tilt = clampTilt(camera.tilt - dy * 0.25);
      }
    }
    view.apply();
  });
  const up = (event: PointerEvent) => {
    dropHold();
    const move = moving;
    if (move && (move.started || move.own !== move.startOwn) && event.type === "pointerup") {
      press = null;
      endMove(finishMove(move));
    } else if (move) {
      // Cancelled (or never really moved): Owlbear's drag, if it began, ends where it started.
      if (move.started) {
        void move.interaction?.then(([, stop]) => stop());
        dropLive(move.id);
        dragSender().end(move.id, null);
        refresh();
      }
      endMove();
    }
    pointDrag = null;
    if (handleDrag) {
      const dragged = drafts.get(handleDrag.id)?.template;
      handleDrag = null;
      // Saved where it was let go; a failure there mustn't keep the pointer held (the drag would go on).
      try {
        if (dragged) {
          saveTemplate(dragged);
        } else {
          showTemplates();
        }
      } catch (error) {
        console.error("Rising Ranges: 3D Glance couldn't redraw the templates", error);
      }
    }
    if (rightPress && event.type === "pointerup" && event.button === 2 && Math.hypot(event.clientX - rightPress.x, event.clientY - rightPress.y) < 5) {
      openItemMenu(rightPress.token, event.clientX, event.clientY);
    }
    rightPress = null;
    // A click on the free point's marker or a template's handle: nothing (no token, no ground).
    if (press?.token === FREE_POINT || press?.token?.startsWith(TEMPLATE_HANDLE)) {
      press = null;
    }
    if (press && event.type === "pointerup" && Math.hypot(event.clientX - press.x, event.clientY - press.y) < 5) {
      const id = press.token ?? "";
      const now = performance.now();
      const again = lastClick.token === id && now - lastClick.at < 400 && Math.hypot(event.clientX - lastClick.x, event.clientY - lastClick.y) < 10;
      if (again) {
        const rect = stage.getBoundingClientRect();
        const focus = id ? view.tokenFocus(id) : view.pickTerrain(event.clientX - rect.left, event.clientY - rect.top);
        if (focus) {
          animateTo({ focus, panX: 0, panY: 0, zoom: id ? Math.max(camera.zoom, 2.5) : camera.zoom });
        }
        lastClick = { token: "", at: 0, x: 0, y: 0 };
      } else {
        if (id) {
          void OBR.player.select([id]);
        } else {
          // On empty ground: the free point there, measured from instead of a token.
          const rect = stage.getBoundingClientRect();
          const ground = view.pickTerrain(event.clientX - rect.left, event.clientY - rect.top);
          if (ground) {
            placePoint({ x: ground.x, y: ground.y, own: 0 });
          }
        }
        lastClick = { token: id, at: now, x: event.clientX, y: event.clientY };
      }
    }
    press = null;
    pointers.delete(event.pointerId);
    if (pointers.size === 0) {
      mode = null;
      last = null;
      stage.classList.remove("dragging");
    } else if (pointers.size === 1) {
      mode = "orbit";
      last = [...pointers.values()][0];
    } else if (pointers.size === 2) {
      // From three to two: zooming again, from where the two are.
      pinchNow();
    } else {
      turnAt = middleOf();
    }
  };
  stage.addEventListener("pointerup", up);
  // A cone or a line being pointed: toward the ground under the cursor; let go, it's placed.
  stage.addEventListener("pointermove", (event) => {
    if (!aiming) {
      return;
    }
    const at = stagePoint(event);
    const ground = view.pickPlane(at.x, at.y, aiming.z) ?? view.pickTerrain(at.x, at.y);
    if (ground) {
      const [dx, dy] = [ground.x - aiming.x, ground.y - aiming.y];
      const length = Math.hypot(dx, dy);
      if (length > dpi * 0.1) {
        aiming = { ...aiming, dir: { x: dx / length, y: dy / length } };
        view.setTemplates([...templates, aiming]);
      }
    }
  });
  stage.addEventListener("pointerup", () => {
    if (aiming) {
      const template = aiming;
      aiming = null;
      addTemplate(template);
    }
  });
  stage.addEventListener("pointercancel", up);
  stage.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      if (guided) {
        return;
      }
      cancelAnimationFrame(frame);
      camera.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, camera.zoom * Math.exp(-event.deltaY * 0.0015)));
      view.apply();
    },
    { passive: false }
  );
  // ---------- Heights: the scene's raise/lower/ground keys, and the touch layout's buttons ----------
  /** A height a step up (1), down (-1), or back to the ground (0), as the scene's keys step it. */
  const stepped = (value: number, dir: 1 | -1 | 0) => {
    const bandSet = onGrid(bandSetFromMetadata(sceneMetadata), gridType);
    return dir === 0 ? 0 : stepHeight(value, dir, bandSet);
  };
  /** The template last put down or grabbed (no token moving), a step: its tip, if that's what was grabbed. Whether it moved. */
  const nudgeTemplate = (dir: 1 | -1 | 0): boolean => {
    const active = activeTemplate && !moving ? templates.find((t) => t.id === activeTemplate) : undefined;
    if (!active || !scene) {
      return false;
    }
    // Its tip (a cone's or a line's, if that's what was grabbed): its own height over the origin.
    const tip = activePart === "tip" && (active.shape === "cone" || active.shape === "line");
    const before = tip ? active.rise : active.lift;
    const value = stepped(before, dir);
    if (value === before || !mayTemplate("UPDATE")) {
      return value !== before;
    }
    const next = tip ? { ...active, rise: Math.max(-active.size, Math.min(active.size, value)) } : { ...active, lift: value, z: scene.measuredAt(active.x, active.y) + value };
    saveTemplate(next);
    return true;
  };
  /** The free point (no token moving), a step. Whether it moved. */
  const nudgePoint = (dir: 1 | -1 | 0): boolean => {
    if (moving || !freePoint) {
      return false;
    }
    const before = freePoint.own;
    freePoint.own = stepped(before, dir);
    if (freePoint.own === before) {
      return false;
    }
    placePoint(freePoint);
    return true;
  };
  /** The token being moved, a step of its own height (as in the Medición). Whether it moved. */
  const nudgeToken = (dir: 1 | -1 | 0): boolean => {
    if (!moving || !(globalSettingsFromMetadata(sceneMetadata).enableAltitude ?? true)) {
      return false;
    }
    const before = moving.own;
    moving.own = stepped(before, dir);
    if (moving.own === before) {
      return false;
    }
    moving.heightSet = true;
    showTokenAt(moving.id, moving.position, moving.own);
    mirrorMeasure();
    return true;
  };
  // A phone's (no keys): two floating, over the left of the stage, while there's something to raise:
  // the buttons (up, back to the ground, down), and under them the height it's at, named as the Medición names it.
  const coarse = matchMedia("(pointer: coarse)");
  const heightPad = document.createElement("div");
  heightPad.className = "hpad";
  heightPad.setAttribute("role", "group");
  const heightValue = document.createElement("output");
  heightValue.className = "hval";
  heightValue.setAttribute("aria-live", "polite");
  // One over the other, the buttons first.
  const heightBox = document.createElement("div");
  heightBox.className = "hbox";
  heightBox.hidden = true;
  // The free point's, under them: taken away (a phone has no Esc).
  const heightClose = document.createElement("button");
  heightClose.type = "button";
  heightClose.className = "hclose";
  heightClose.onclick = () => {
    clearPoint();
    syncPad();
  };
  heightBox.append(heightPad, heightValue, heightClose);
  const padButtons: [1 | -1 | 0, string, TranslationKey][] = [
    [1, icon("arrow"), "settings.global.hotkeyRaise"],
    [0, icon("to-ground"), "settings.global.hotkeyGround"],
    [-1, icon("arrow", 180), "settings.global.hotkeyLower"],
  ];
  for (const [dir, svg, key] of padButtons) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ib";
    button.dataset.label = key;
    button.innerHTML = svg;
    button.onclick = () => nudgeHeight(dir);
    heightPad.append(button);
  }
  // Their own: not the stage's (a second finger there would pinch, and let go of the token held).
  for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel", "wheel", "contextmenu"]) {
    heightBox.addEventListener(type, (event) => event.stopPropagation());
  }
  stage.append(heightBox);
  /** What showed last (written again only when it changed), and what it was worked out from. */
  let padShown = "";
  let padFrom: { key: string; scene: unknown; metadata: unknown } = { key: "", scene: null, metadata: null };
  /** The touch layout's height buttons shown (or not), and the height of what they'd move. */
  function syncHeightPad() {
    let text: string | null = null;
    let point = false;
    // Every frame drawn: nothing worked out (the scene's settings read) while there's nothing to raise.
    const something = coarse.matches && scene && ((activeTemplate && !moving) || freePoint || moving);
    if (!something && padShown === "") {
      return;
    }
    // Nor while what it's worked out from is as it was (an orbit with the free point down).
    const active = activeTemplate && !moving ? templates.find((t) => t.id === activeTemplate) : undefined;
    const key = JSON.stringify([
      coarse.matches,
      language,
      active && [active.id, active.lift, active.rise, active.x, active.y, activePart],
      freePoint && [freePoint.x, freePoint.y, freePoint.own],
      moving && [moving.own, moving.position.x, moving.position.y],
    ]);
    if (key === padFrom.key && scene === padFrom.scene && sceneMetadata === padFrom.metadata) {
      return;
    }
    padFrom = { key, scene, metadata: sceneMetadata };
    if (something && scene) {
      const settings = globalSettingsFromMetadata(sceneMetadata);
      const bandSet = onGrid(bandSetFromMetadata(sceneMetadata), gridType);
      // As the Medición: above the map's ground (see GlobalSettings.groundHeight).
      const named = (at: { x: number; y: number }, own: number) =>
        heightLabelText(own + shownBase(settings, scene!.measuredAt(at.x, at.y), terrainOn(settings, gridType)), bandSet, scene!.scale, language);
      const active = activeTemplate && !moving ? templates.find((t) => t.id === activeTemplate) : undefined;
      if (active) {
        const tip = activePart === "tip" && (active.shape === "cone" || active.shape === "line");
        text = heightLabelText(tip ? active.rise : active.lift, bandSet, scene.scale, language);
      } else if (!moving && freePoint) {
        text = named(freePoint, freePoint.own);
        point = true;
      } else if (moving && (settings.enableAltitude ?? true)) {
        text = named(moving.position, moving.own);
      }
    }
    const shown = text === null ? "" : `${language}|${text}|${point}`;
    if (shown === padShown) {
      return;
    }
    padShown = shown;
    heightBox.hidden = text === null;
    heightValue.textContent = text ?? "";
    heightClose.hidden = !point;
    heightClose.innerHTML = icon("close");
    heightClose.setAttribute("aria-label", t("vistazo.removePoint"));
    heightClose.title = t("vistazo.removePoint");
    heightPad.setAttribute("aria-label", t("relief.height"));
    for (const button of heightPad.querySelectorAll<HTMLButtonElement>("button")) {
      button.setAttribute("aria-label", t(button.dataset.label as TranslationKey));
    }
  }
  coarse.addEventListener("change", () => syncPad());
  /** What a step moves, the first there is: the template, the free point, the token being moved. */
  const nudgeHeight = (dir: 1 | -1 | 0): boolean => {
    const moved = nudgeTemplate(dir) || nudgePoint(dir) || nudgeToken(dir);
    syncPad();
    return moved;
  };
  stage.addEventListener("keydown", (event) => {
    const settings = globalSettingsFromMetadata(sceneMetadata);
    const dir = event.code === letterToCode(settings.hotkeyRaise) ? 1 : event.code === letterToCode(settings.hotkeyLower) ? -1 : event.code === letterToCode(groundHotkey(settings)) ? 0 : null;
    if (dir !== null && !event.repeat && nudgeHeight(dir)) {
      event.preventDefault();
      return;
    }
    const keys: Record<string, () => void> = {
      ArrowLeft: () => (camera.yaw = wrapYaw(camera.yaw + 5)),
      ArrowRight: () => (camera.yaw = wrapYaw(camera.yaw - 5)),
      ArrowUp: () => (camera.tilt = clampTilt(camera.tilt + 3)),
      ArrowDown: () => (camera.tilt = clampTilt(camera.tilt - 3)),
      "+": () => (camera.zoom = Math.min(MAX_ZOOM, camera.zoom * 1.15)),
      "=": () => (camera.zoom = Math.min(MAX_ZOOM, camera.zoom * 1.15)),
      "-": () => (camera.zoom = Math.max(MIN_ZOOM, camera.zoom / 1.15)),
    };
    if (keys[event.key] && !guided) {
      event.preventDefault();
      cancelAnimationFrame(frame);
      keys[event.key]();
      view.apply();
    }
  });

  // ---------- The panel's options ----------
  tilt.oninput = () => {
    cancelAnimationFrame(frame);
    camera.tilt = Number(tilt.value);
    view.apply();
  };
  yaw.oninput = () => {
    cancelAnimationFrame(frame);
    camera.yaw = Number(yaw.value);
    view.apply();
  };
  /** The clouds' choice, only when there are clouds to draw (Weather's, with the weather on). */
  function showCloudsChoice() {
    $("cloudsRow").hidden = !options.weather || !scene?.weather.some((weather) => weather.type === "CLOUD");
  }
  /** A change of the options as shown (by hand, or the room's changed). */
  const applyOptions = (change: Partial<Options>) => {
    options = { ...options, ...change };
    view.setOptions(change);
    showOptions();
    if ("playerView" in change) {
      // Turned on: drawn once this client's own sight (Smoke & Spectre!'s local lights) is known, not
      // first without it (all under the fog, its doors cut) and then built again; nothing drawn meanwhile
      // (see refresh).
      // The last turn's alone (on, off and on again quickly: the first one's answer isn't the sight).
      awaitingSight = options.playerView;
      const asked = ++sightAsked;
      void watchLocal(options.playerView).then(() => {
        if (asked === sightAsked) {
          awaitingSight = false;
          refresh();
        }
      });
    }
    // The lines to the props come and go with these.
    if ("propDistances" in change || "showProps" in change) {
      showDistances();
    }
  };
  /** A change by hand: shown, and kept as this browser's own where it differs from the room's. */
  const set = (change: Partial<Options>) => {
    ownOptions = ownAfter(ownOptions, change);
    saveOwn(ownOptions);
    applyOptions(change);
    showRoom();
  };
  const persp = $<HTMLInputElement>("persp");
  const hscale = $<HTMLInputElement>("hscale");
  const shade = $<HTMLInputElement>("shade");
  const check = (id: string) => $<HTMLInputElement>(id);
  const anchor = $<HTMLSelectElement>("anchor");
  function showOptions() {
    persp.value = String(options.perspective);
    $("perspOut").textContent = t(options.perspective < 15 ? "vistazo.perspFlat" : options.perspective > 75 ? "vistazo.perspStrong" : "vistazo.perspMid");
    hscale.value = String(options.heightScale);
    $("hscaleOut").textContent = `×${options.heightScale}`;
    shade.value = String(Math.round(options.shade * 100));
    $("shadeOut").textContent = `${Math.round(options.shade * 100)}%`;
    check("tint").checked = options.tint;
    check("showTok").checked = options.tokens;
    // A token's point and its distance lines only mean something with the tokens shown.
    $("tokensMore").hidden = !options.tokens;
    $("labelsMore").hidden = !options.tokens;
    check("xray").checked = options.xray;
    check("edges").checked = options.edges;
    check("waterMotion").checked = options.waterMotion;
    check("videoMaps").checked = options.videoMaps;
    for (const button of $("quality").querySelectorAll("button")) {
      button.setAttribute("aria-pressed", String(button.value === options.quality));
    }
    check("levels").checked = options.levels;
    check("grid").checked = options.grid;
    check("distances").checked = options.distances;
    check("rings").checked = options.rings;
    check("playerView").checked = options.playerView;
    check("ringFill").checked = options.ringFill;
    check("weather").checked = options.weather;
    $<HTMLSelectElement>("clouds").value = options.clouds;
    showCloudsChoice();
    check("showProps").checked = options.showProps;
    $("propsMore").hidden = !options.showProps;
    check("propShadows").checked = options.propShadows;
    check("propDistances").checked = options.propDistances;
    check("propLines").checked = options.propLines;
    check("propLabels").checked = options.propLabels;
    $<HTMLSelectElement>("tokenLabels").value = options.tokenLabels;
    $<HTMLSelectElement>("props").value = options.props;
    $<HTMLSelectElement>("distanceLabels").value = options.distanceLabels;
    $<HTMLInputElement>("labelSize").value = String(options.labelSize);
    $("labelSizeOut").textContent = `${Math.round(options.labelSize * 100)}%`;
    $<HTMLInputElement>("relief").value = String(Math.round(options.relief * 100));
    $("reliefOut").textContent = `${Math.round(options.relief * 100)}%`;
    anchor.value = options.anchor;
  }
  persp.oninput = () => set({ perspective: Number(persp.value) });
  hscale.oninput = () => set({ heightScale: Number(hscale.value) });
  shade.oninput = () => set({ shade: Number(shade.value) / 100 });
  check("tint").onchange = () => set({ tint: check("tint").checked });
  check("showTok").onchange = () => set({ tokens: check("showTok").checked });
  check("xray").onchange = () => set({ xray: check("xray").checked });
  check("edges").onchange = () => set({ edges: check("edges").checked });
  check("waterMotion").onchange = () => set({ waterMotion: check("waterMotion").checked });
  check("videoMaps").onchange = () => set({ videoMaps: check("videoMaps").checked });
  for (const button of $("quality").querySelectorAll("button")) {
    button.onclick = () => set({ quality: button.value === "low" ? "low" : button.value === "medium" ? "medium" : "high" });
  }
  check("levels").onchange = () => set({ levels: check("levels").checked });
  check("grid").onchange = () => set({ grid: check("grid").checked });
  check("distances").onchange = () => set({ distances: check("distances").checked });
  check("rings").onchange = () => set({ rings: check("rings").checked });
  check("playerView").onchange = () => set({ playerView: check("playerView").checked });
  check("ringFill").onchange = () => set({ ringFill: check("ringFill").checked });
  check("weather").onchange = () => set({ weather: check("weather").checked });
  const clouds = $<HTMLSelectElement>("clouds");
  clouds.onchange = () => set({ clouds: clouds.value === "shadows" ? "shadows" : "mist" });
  check("showProps").onchange = () => set({ showProps: check("showProps").checked });
  check("propShadows").onchange = () => set({ propShadows: check("propShadows").checked });
  check("propDistances").onchange = () => set({ propDistances: check("propDistances").checked });
  check("propLines").onchange = () => set({ propLines: check("propLines").checked });
  check("propLabels").onchange = () => set({ propLabels: check("propLabels").checked });
  const props = $<HTMLSelectElement>("props");
  props.onchange = () => set({ props: props.value as Options["props"] });
  const tokenLabels = $<HTMLSelectElement>("tokenLabels");
  tokenLabels.onchange = () => set({ tokenLabels: tokenLabels.value as Options["tokenLabels"] });
  const distanceLabels = $<HTMLSelectElement>("distanceLabels");
  distanceLabels.onchange = () => set({ distanceLabels: distanceLabels.value as Options["distanceLabels"] });
  const labelSize = $<HTMLInputElement>("labelSize");
  labelSize.oninput = () => set({ labelSize: Number(labelSize.value) });
  const relief = $<HTMLInputElement>("relief");
  relief.oninput = () => set({ relief: Number(relief.value) / 100 });
  anchor.onchange = () => set({ anchor: anchor.value === "base" ? "base" : "center" });
  showOptions();

  // ---------- The room's options (see roomOptions.ts) ----------
  // A GM keeps theirs as the room's; everyone sees those under their own, and can go back to them.
  const roomSave = $<HTMLButtonElement>("roomSave");
  const roomReset = $<HTMLButtonElement>("roomReset");
  const factoryReset = $<HTMLButtonElement>("factoryReset");
  /** The options as shown brought to what the layers say now. */
  function followRoom() {
    const change = differences(optionsShown(), options);
    if (Object.keys(change).length > 0) {
      applyOptions(change);
    }
    showRoom();
  }
  /** The room's buttons, and the note when the room's changed and one's own hide some of it. */
  function showRoom() {
    roomSave.hidden = !isGM;
    roomSave.disabled = roomText(roomOptions, ownOptions) === roomStored;
    const matters = ownMatters(ownOptions, roomOptions);
    roomReset.disabled = !roomStored || !matters;
    factoryReset.disabled = isFactory(options);
    let note = false;
    if (roomStored && readSeen() !== roomStored) {
      if (hidesRoom(ownOptions, roomOptions)) {
        note = true;
      } else {
        saveSeen(roomStored);
      }
    }
    $("roomNote").hidden = !note;
  }
  const backToRoom = () => {
    ownOptions = ownReset(ownOptions);
    saveOwn(ownOptions);
    saveSeen(roomStored);
    followRoom();
  };
  roomReset.onclick = backToRoom;
  factoryReset.onclick = () => {
    ownOptions = ownFactory(ownOptions, roomOptions);
    saveOwn(ownOptions);
    saveSeen(roomStored);
    followRoom();
  };
  $("roomApply").onclick = () => {
    ownOptions = ownTakeRoom(ownOptions, roomOptions);
    saveOwn(ownOptions);
    saveSeen(roomStored);
    followRoom();
  };
  $("roomDismiss").onclick = () => {
    saveSeen(roomStored);
    showRoom();
  };
  roomSave.onclick = async () => {
    const text = roomText(roomOptions, ownOptions);
    roomSave.disabled = true;
    try {
      await OBR.room.setMetadata({ [ROOM_KEY]: text || undefined });
    } catch {
      void OBR.notification.show(t("vistazo.roomSaveFailed"), "ERROR");
      showRoom();
      return;
    }
    roomStored = text;
    roomOptions = roomOf({ [ROOM_KEY]: text });
    backToRoom();
  };
  OBR.room.onMetadataChange((metadata) => {
    const text = String(metadata[ROOM_KEY] ?? "");
    if (text !== roomStored) {
      roomStored = text;
      roomOptions = roomOf(metadata);
      followRoom();
    }
  });
  showRoom();

  // ---------- The scene's items and grid (kept up to date below) ----------
  let items = await OBR.scene.items.getItems();
  let sceneMetadata = metadata;
  let [dpi, scale] = await Promise.all([OBR.scene.grid.getDpi(), OBR.scene.grid.getScale()]);
  // The templates' size is typed in the grid's own unit.
  $("templateUnit").textContent = scale.parsed.unit;
  // Digits only, 1 to 999, typed or stepped.
  const templateSize = $<HTMLInputElement>("templateSize");
  const sizeTo = (value: number) => (templateSize.value = String(Math.min(999, Math.max(1, Math.round(value) || 1))));
  templateSize.oninput = () => (templateSize.value = templateSize.value.replace(/\D/g, ""));
  templateSize.onchange = () => sizeTo(Number(templateSize.value));
  for (const step of templateSize.parentElement!.querySelectorAll<HTMLButtonElement>(".step")) {
    step.onclick = () => sizeTo(Number(templateSize.value) + Number(step.dataset.by));
  }
  // On a hex grid, one cell's center: where its cells are drawn from (see useTexture).
  const findHexCenter = async () =>
    gridType === "HEX_HORIZONTAL" || gridType === "HEX_VERTICAL" ? await OBR.scene.grid.snapPosition({ x: 0, y: 0 }, 1, false, true) : null;
  let hexCenter = await findHexCenter().catch(() => null);
  // Owlbear's grid lines (width, colour, opacity, type): the 3D's grid and the relief editor's map drawn so.
  let gridLook = await readGridLook();
  view.setGridLook(gridLook);

  // ---------- What's measured: the selection, the Mediciones (own, fixed, others'), the free point, the lines ----------
  let selection: string[] = (await OBR.player.getSelection()) ?? [];
  /** The token being dragged (here, or with the Medición tool): its rings stay where the drag began, as on the map. */
  let draggingId: string | null = null;
  /** The player view just turned on, its sight (local items) not read yet: nothing drawn meanwhile (see set, refresh). */
  let awaitingSight = false;
  /** How many times the player view was turned on or off (see set): the last one's sight is waited for. */
  let sightAsked = 0;
  /**
   * What's measured from, as the map shows one Medición on each screen: this client's own while it
   * measures (a token it drags, here or with the map's Medición; that Medición; its free point here),
   * else the one someone else began last; null, neither (then the selected token's, see selectedOrigin).
   */
  const measuring = (): Measured | null => {
    // A Medición fija up: the map shows it, and only it, whatever's dragged or measured meanwhile.
    if (fixedMedicion) {
      return { point: fixedMedicion.center, own: fixedMedicion.height, radius: fixedMedicion.radius };
    }
    if (draggingId) {
      return { tokenId: draggingId };
    }
    if (ownMedicion) {
      return ownMedicion;
    }
    if (freePoint) {
      return { point: { x: freePoint.x, y: freePoint.y }, own: freePoint.own };
    }
    if (remoteMeasured && "point" in remoteMeasured && remotePoint) {
      return { point: remotePoint.shown, own: remoteMeasured.own };
    }
    return remoteMeasured;
  };
  /** What someone else measures from (see remote.ts and selectedOrigin), or null. */
  let remoteMeasured: Measured | null = null;
  /** This client's own Medición on the map, while it's up: what it measures from (see remote.ts' OWN_CHANNEL). */
  let ownMedicion: Measured | null = null;
  /** The Medición fija on this screen's map (see remote.ts' OWN_CHANNEL), while it's up. */
  let fixedMedicion: Fixed | null = null;
  /**
   * Someone else's free point, as it's shown: eased toward where it was last heard of, as their drags
   * are (a few messages a second come); on a hex grid, from cell to cell, as their screen has it.
   */
  let remotePoint: { target: Vector2; shown: Vector2 } | null = null;
  /**
   * Tokens someone else is dragging (see remote.ts): where they're heading (the last heard), where
   * they're shown (eased toward it: a few messages a second come), whether they're seen here (see
   * remoteSeen); once dropped (`until`), shown where they were left till the scene has them there.
   */
  const remoteLive = new Map<string, { target: Vector2; shown: Vector2; seen: boolean; until?: number }>();
  /** Whose rings (the reach) are shown: a token dragged keeps them where its drag began. */
  let reachOf: string | null = null;
  /** The selected token, or prop (with the lines to props on): where the lines and rings go from. */
  const selectedOrigin = () => {
    // A Medición (this client's, else someone else's: see measuring), unless it's out of sight here
    // (hidden, under the fog).
    const measured = measuring();
    if (measured && scene) {
      const origin =
        "point" in measured
          ? pointOrigin({ ...measured.point, own: measured.own ?? 0 }, measured.radius)
          : (scene.tokens.find((token) => token.id === measured.tokenId) ?? scene.props.find((prop) => prop.id === measured.tokenId));
      if (origin) {
        return origin;
      }
    }
    // None: the selected one's (only this screen's, as a selection on the map is).
    if (!scene || selection.length !== 1) {
      return undefined;
    }
    const withProps = options.propDistances && options.showProps;
    return scene.tokens.find((token) => token.id === selection[0]) ?? (withProps ? scene.props.find((prop) => prop.id === selection[0]) : undefined);
  };
  /**
   * The free point (or another, someone else's, or a Medición fija's) as an origin, a token's size (one
   * cell; `radius`, grid units: a bigger one's), at the ground there plus its own height: the item the
   * distance math reads is made up.
   */
  const pointOrigin = (point = freePoint, radius = 0) => {
    if (!scene || !point) {
      return undefined;
    }
    const terrain = scene.measuredAt(point.x, point.y);
    const item = {
      id: FREE_POINT,
      type: "IMAGE",
      name: "",
      position: { x: point.x, y: point.y },
      rotation: 0,
      // A cell across (measured as from a point), or a Medición fija's token's size, left where it was.
      scale: { x: Math.max(1, radius * 2), y: Math.max(1, radius * 2) },
      image: { width: dpi, height: dpi, url: "", mime: "image/png" },
      grid: { dpi, offset: { x: dpi / 2, y: dpi / 2 } },
      metadata: {},
      text: { plainText: "" },
    } as unknown as Image;
    return { id: FREE_POINT, x: point.x, y: point.y, terrain, own: point.own, item };
  };
  /** The free point (scene px, and its own height over the ground there), or none. */
  let freePoint: { x: number; y: number; own: number } | null = null;
  syncPad = syncHeightPad;
  /** This Vistazo's Medición (a token dragged, or the free point) on the maps too (see mirrorOut.ts). */
  const mirrorOut = new MirrorOut();
  /** What's measured here now, as the maps show it: a token dragged (not a hidden one: secret, as the map's), or the free point. */
  const measureNow = (): Measure | null => {
    const move = moving?.started ? moving : null;
    if (!scene || (!move && !freePoint) || (move && !visibleNow(itemsById(), move.item))) {
      return null;
    }
    const center = move ? move.item.position : { x: freePoint!.x, y: freePoint!.y };
    const at = move ? move.position : center;
    const settings = globalSettingsFromMetadata(sceneMetadata);
    const altitude = settings.enableAltitude ?? true;
    const own = altitude ? (move ? move.own : freePoint!.own) : 0;
    const height = scene.measuredAt(at.x, at.y) + own;
    const radius = move ? getTokenRadius(move.item, dpi, 0) : 0;
    const bandSet = onGrid(bandSetFromMetadata(sceneMetadata), gridType);
    const display = resolveDisplay(settings.display, bandSet, settings);
    const language = languageFromMetadata(sceneMetadata);
    const byId = itemsById();
    const owns = new Map(scene.tokens.map((token) => [token.id, token.own]));
    const tokens = items
      .filter((item): item is Image => item.type === "IMAGE" && item.layer === "CHARACTER" && item.id !== move?.id && visibleNow(byId, item))
      .map((token) => ({ token, position: token.position, height: scene!.measuredAt(token.position.x, token.position.y) + (altitude ? (owns.get(token.id) ?? 0) : 0) }));
    return {
      key: move ? `token:${move.id}` : "point",
      center,
      radius,
      originTokenId: move?.id,
      from: { center: at, height, radius },
      // Above the map's ground (see GlobalSettings.groundHeight), as the map's.
      heightText: altitude ? heightLabelText(own + shownBase(settings, height - own, terrainOn(settings, gridType)), bandSet, scale, language) : null,
      ctx: { bandSet, theme: getStoredTheme(), dpi, axonometry: 0, language, gridScale: scale, showDistance: showsDistance(display.lecturaLabel), display },
      tokens,
    };
  };
  const mirrorMeasure = () => mirrorOut.show(measureNow());
  /** The point's marker: of the Medición from a point shown (see measuring), this client's or someone else's. */
  const showPointMarker = () => {
    const measured = measuring();
    const at = measured && "point" in measured ? { ...measured.point, own: measured.own ?? 0 } : null;
    view.setPoint(at && scene ? { x: at.x, y: at.y, height: scene.measuredAt(at.x, at.y) + at.own } : null);
  };
  function placePoint(point: { x: number; y: number; own: number } | null) {
    // On a hex grid, as the map's Medición: at its cell's center or, near one, a corner (see snapToOrigin).
    const shape = onGrid(bandSetFromMetadata(sceneMetadata), gridType).shape;
    if (point && hexCenter && isHexShape(shape)) {
      point = { ...snapToOrigin(point, hexCenter, dpi, shape).point, own: point.own };
    }
    freePoint = point;
    // The scene's keys move the point now, not a template.
    if (point) {
      activeTemplate = null;
    }
    // A token selected is measured from first: the point takes its place.
    // Cleared here too, at once: Owlbear tells us a moment later.
    if (point && scene && selection.length > 0) {
      selection = [];
      view.setSelected([]);
      void OBR.player.deselect();
    }
    showPointMarker();
    showDistances();
    // To the others' Vistazos too, as the map's Medición from a point is (see remote.ts); and on the maps.
    dragSender().point(point);
    mirrorMeasure();
  }
  clearPoint = () => {
    if (!freePoint) {
      return false;
    }
    placePoint(null);
    return true;
  };
  /**
   * With one token selected, lines to every other token within a Banda —
   * the same readings as the Distancias panel (heights with the terrain).
   */
  const showDistances = () => {
    updateAffected();
    const origin = selectedOrigin();
    if (!scene || !origin) {
      view.setDistances(null, []);
      view.setReach(null);
      reachOf = null;
      return;
    }
    const bandSet = onGrid(bandSetFromMetadata(sceneMetadata), gridType);
    const theme = getStoredTheme();
    // The Bandas' reach around it, measured as a Lectura would (against a standard-sized token);
    // left where it was while it's dragged.
    const radius = getTokenRadius(origin.item, dpi, 0);
    if ((origin.id === draggingId || remoteLive.has(origin.id)) && reachOf === origin.id) {
      showLines();
      return;
    }
    const tolerance = (bandSet.tolerance ?? DEFAULT_TOLERANCE) / 100;
    view.setReach({
      x: origin.x,
      y: origin.y,
      z: bodyCenterHeight(origin.terrain + origin.own, radius),
      excess: excessRadius(radius),
      shape: bandSet.shape,
      // On a hex grid, the cells it's measured from: its own, or the three round a corner (as the map's).
      cells: isHexShape(bandSet.shape) && hexCenter ? originCellsAt(origin, hexCenter, dpi, bandSet.shape) : [{ x: 0, y: 0 }],
      bands: bandSet.bands.map((band, index) => ({ reach: band.radius + tolerance, color: getColorString(theme.colors[index % theme.colors.length]) })),
    });
    reachOf = origin.id;
    showLines();
  };
  /** The distance lines from the selected token, where it is now. */
  const showLines = () => {
    const origin = selectedOrigin();
    if (!scene || !origin) {
      return;
    }
    const bandSet = onGrid(bandSetFromMetadata(sceneMetadata), gridType);
    const bands = measuredBands(bandSet);
    const theme = getStoredTheme();
    // To the props as well, with their option on (and the props shown): each at its own height.
    const props = options.propDistances && options.showProps ? scene.props.filter((prop) => prop.id !== origin.id) : [];
    const heights = new Map([...scene.heights, ...props.map((prop) => [prop.id, prop.terrain + prop.own] as const), [origin.id, origin.terrain + origin.own] as const]);
    const rows = computeDistanceRows(
      origin.item,
      [...scene.tokens.filter((token) => token.id !== origin.id).map((token) => token.item), ...props.map((prop) => prop.item)],
      heights,
      bandSet,
      dpi,
      0
    );
    const lines: DistanceLine[] = [];
    for (const row of rows) {
      if (row.bandIndex === null) {
        continue;
      }
      lines.push({
        id: row.token.id,
        color: getColorString(theme.colors[row.bandIndex % theme.colors.length]),
        band: bands[row.bandIndex].name,
        distance: formatDistance(scale, row.distance),
      });
    }
    view.setDistances(origin.id, lines);
  };
  view.setSelected(selection);
  OBR.player.onChange((player) => {
    selection = player.selection ?? [];
    view.setSelected(selection);
    // A token (or prop) selected: measured from instead of the free point.
    if (selection.length > 0 && freePoint) {
      freePoint = null;
      showPointMarker();
      dragSender().point(null);
      mirrorMeasure();
    }
    showDistances();
  });

  // ---------- Tokens dragged live (here, in Owlbear or by others): where they're shown meanwhile ----------
  /**
   * Tokens being dragged (here or with the Medición tool), where they are now: kept
   * through any rebuild of the scene meanwhile (their light moving redoes the fog, from
   * the scene, which still has them where the drag began), and never hidden by the fog.
   */
  const live = new Map<string, { position: Vector2; own?: number }>();
  /**
   * The tokens and props attached to one being dragged (and to those, and so on), by the one dragged:
   * moved with it as it goes, as Owlbear's map shows them (else they'd jump to it once it's dropped).
   */
  const followers = new Map<string, string[]>();
  /** A token dragged (or landed) shown where the scene has it again, what's attached to it too. */
  const dropLive = (id: string) => {
    live.delete(id);
    for (const follower of followers.get(id) ?? []) {
      live.delete(follower);
    }
    followers.delete(id);
    // The fog worked out again from the scene (its lights where it has them), even if nothing moved there.
    fogKey = "";
  };
  /**
   * The fog as the scene has it, the lights on tokens being dragged where those are now (see live):
   * as Owlbear's map, the fog opens round a token as it's dragged, not once it's dropped.
   */
  const fogNow = () => {
    if (live.size === 0) {
      return fogOver(fogFilled, items, localItems, fogColor);
    }
    const by = new Map<string, Vector2>();
    for (const [id, at] of live) {
      const item = items.find((i) => i.id === id);
      if (item) {
        by.set(id, { x: at.position.x - item.position.x, y: at.position.y - item.position.y });
      }
    }
    const shifted = (list: Item[]) =>
      list.map((item) => {
        const d = item.type === "LIGHT" && item.attachedTo ? by.get(item.attachedTo) : undefined;
        return d ? { ...item, position: { x: item.position.x + d.x, y: item.position.y + d.y } } : item;
      });
    return fogOver(fogFilled, shifted(items), shifted(localItems), fogColor);
  };
  /** Whether a token being dragged carries a light (the fog then follows it: see fogNow). */
  const liveLit = () => live.size > 0 && [...items, ...localItems].some((item) => item.type === "LIGHT" && !!item.attachedTo && live.has(item.attachedTo));
  /** The fog again with the dragged tokens' lights where they are: the player view's, at most once a frame. */
  let liveFogFrame = 0;
  const liveFog = () => {
    if (liveFogFrame || !options.playerView || !liveLit()) {
      return;
    }
    liveFogFrame = requestAnimationFrame(() => {
      liveFogFrame = 0;
      if (options.playerView) {
        lastFog = time("vistazo.liveFog", fogNow);
        view.setFog(lastFog);
        // Which doors the fog leaves as wall, as it opens round the light: their boards follow (the
        // terrain's cut follows on the drop, built again). Drawn again only when that changed.
        const before = [...fogShut].join();
        readFogShut();
        if ([...fogShut].join() !== before) {
          showDoors();
        }
      }
    });
  };
  /** A token shown at `position` (and `own` height, if given), what's attached to it as far along (see followers). */
  const placeLive = (tokenId: string, position: Vector2, own?: number) => {
    if (!scene) {
      return;
    }
    live.set(tokenId, { position, own });
    scene = placed(scene, tokenId, position, own);
    // Where they are, kept in the scene's items till the drop's saved: the dragged one's too.
    const from = items.find((i) => i.id === tokenId)?.position;
    if (!from) {
      return;
    }
    let list = followers.get(tokenId);
    if (!list) {
      const under = itemActions.attachedUnder(items, tokenId, "POSITION");
      list = [...scene.tokens, ...scene.props].filter((t) => under.has(t.id)).map((t) => t.id);
      followers.set(tokenId, list);
    }
    for (const id of list) {
      const at = items.find((i) => i.id === id)?.position;
      if (at) {
        const moved = { x: at.x + position.x - from.x, y: at.y + position.y - from.y };
        live.set(id, { position: moved });
        scene = placed(scene, id, moved);
      }
    }
    liveFog();
  };
  /** `from` with a token moved to `position` (and `own` height). */
  function placed(from: VistazoScene, tokenId: string, position: Vector2, own?: number): VistazoScene {
    const token = from.tokens.find((t) => t.id === tokenId);
    if (!token) {
      // A prop: drawn again from its image where it's been moved.
      const prop = from.props.find((p) => p.id === tokenId);
      if (!prop) {
        return from;
      }
      const moved = propOf({ ...prop.item, position }, dpi, from.measuredAt, own ?? prop.own);
      return { ...from, props: from.props.map((p) => (p.id === tokenId ? moved : p)) };
    }
    const x = token.x + position.x - token.item.position.x;
    const y = token.y + position.y - token.item.position.y;
    const moved = { ...token, x, y, own: own ?? token.own, terrain: from.measuredAt(x, y), item: { ...token.item, position } };
    return { ...from, tokens: from.tokens.map((t) => (t.id === tokenId ? moved : t)), heights: new Map(from.heights).set(tokenId, moved.terrain + moved.own) };
  }
  /** A token shown here at `position` (and `own` height, if given) before the scene says so. */
  function showTokenAt(tokenId: string, position: Vector2, own?: number) {
    time("vistazo.dragMove", () => showTokenAtNow(tokenId, position, own));
  }
  function showTokenAtNow(tokenId: string, position: Vector2, own?: number) {
    if (!scene?.tokens.some((t) => t.id === tokenId) && !scene?.props.some((p) => p.id === tokenId)) {
      return;
    }
    // Measured from where it began (its rings stay there), then moved.
    if (draggingId !== tokenId) {
      draggingId = tokenId;
      showDistances();
    }
    placeLive(tokenId, position, own);
    // Drawn once a frame at most: a drag sends far more moves than the screen shows.
    if (!showFrame) {
      showFrame = requestAnimationFrame(() => {
        showFrame = 0;
        if (scene) {
          view.setScene(scene);
          showDistances();
        }
      });
    }
  }
  let showFrame = 0;

  // ---------- Someone else's Medición and drags (see remote.ts) ----------
  /** Whether a token someone else drags is seen here at a point: not hidden (but by a GM), nor under the fog in the player view. */
  const remoteSeen = (id: string, at: Vector2) => {
    const item = itemsById().get(id);
    if (!item || (!visibleNow(itemsById(), item) && (!isGM || options.playerView))) {
      return false;
    }
    if (!options.playerView || !lastFog) {
      return true;
    }
    // Where its picture's middle is (as the scene's fog test), not its position.
    const drawn = scene && [...scene.tokens, ...scene.props].find((t) => t.id === id);
    return !lastFog.at(drawn ? drawn.x + at.x - drawn.item.position.x : at.x, drawn ? drawn.y + at.y - drawn.item.position.y : at.y);
  };
  let remoteFrame = 0;
  let remoteTime = 0;
  /** Each frame while someone else drags: eased toward where they are; seen, or not, as the fog has it; landed. */
  const stepRemote = (now: number) => {
    remoteFrame = 0;
    if (!scene) {
      return;
    }
    const ease = 1 - Math.exp(-Math.min(100, now - (remoteTime || now - 16)) / 60);
    remoteTime = now;
    let changed = false;
    let rebuild = false;
    for (const [id, entry] of remoteLive) {
      const item = itemsById().get(id);
      if (entry.until !== undefined && (now > entry.until || (item && Math.hypot(item.position.x - entry.target.x, item.position.y - entry.target.y) < 0.5))) {
        // Landed (the scene has it there now), or waited for long enough: the scene's own place.
        remoteLive.delete(id);
        if (item) {
          scene = placed(scene, id, item.position);
        }
        changed = true;
        rebuild = rebuild || options.playerView;
        continue;
      }
      const [dx, dy] = [entry.target.x - entry.shown.x, entry.target.y - entry.shown.y];
      if (dx === 0 && dy === 0) {
        continue;
      }
      entry.shown = Math.hypot(dx, dy) < 0.5 ? { ...entry.target } : { x: entry.shown.x + dx * ease, y: entry.shown.y + dy * ease };
      scene = placed(scene, id, entry.shown);
      changed = true;
      // Into the fog, or out of it: the scene built again, to leave it out or put it back.
      const seen = remoteSeen(id, entry.shown);
      if (seen !== entry.seen) {
        entry.seen = seen;
        rebuild = true;
      }
    }
    if (changed) {
      view.setScene(scene);
    }
    // Someone else's free point, eased too.
    let pointMoved = false;
    if (remotePoint) {
      const { target, shown } = remotePoint;
      const [dx, dy] = [target.x - shown.x, target.y - shown.y];
      if (dx !== 0 || dy !== 0) {
        remotePoint.shown = Math.hypot(dx, dy) < 0.5 ? { ...target } : { x: shown.x + dx * ease, y: shown.y + dy * ease };
        pointMoved = true;
        showPointMarker();
      }
    }
    if (changed || pointMoved) {
      showDistances();
    }
    if (rebuild) {
      later();
    }
    if (remoteLive.size > 0 || pointMoved) {
      remoteFrame = requestAnimationFrame(stepRemote);
    }
  };
  const runRemote = () => {
    if (!remoteFrame) {
      remoteTime = 0;
      remoteFrame = requestAnimationFrame(stepRemote);
    }
  };
  /**
   * A token someone else drags to `position` (from `from`, where the scene has it), and the tokens and
   * props attached to it (and to those): each with where it goes. Only itself if either's unknown.
   */
  const remoteFollowing = (id: string, position: Vector2, from: Vector2): [string, Vector2][] => {
    const byId = itemsById();
    // What's attached to it, found once a drag (see remoteDragged).
    let followers = remoteDragged.get(id);
    if (!followers) {
      followers = new Set([id, ...[...itemActions.attachedUnder(items, id, "POSITION")].filter((f) => byId.get(f)?.type === "IMAGE")]);
      remoteDragged.set(id, followers);
    }
    const moved: [string, Vector2][] = [];
    for (const follower of followers) {
      const item = follower === id ? undefined : byId.get(follower);
      moved.push([follower, item ? { x: item.position.x + position.x - from.x, y: item.position.y + position.y - from.y } : position]);
    }
    return moved;
  };
  /** By token someone else drags: it and what follows it, shown moving (see remoteLive) till its drag ends. */
  const remoteDragged = new Map<string, Set<string>>();
  const remoteWatch = new RemoteWatch(
    (what) => {
      const was = remoteMeasured;
      remoteMeasured = what;
      if (what && "point" in what) {
        // Moved: eased there (not on a hex grid: from cell to cell, as on their screen). Put down: there at once.
        const hex = isHexShape(onGrid(bandSetFromMetadata(sceneMetadata), gridType).shape);
        if (remotePoint && was && "point" in was && !hex) {
          remotePoint.target = { ...what.point };
          runRemote();
        } else {
          remotePoint = { target: { ...what.point }, shown: { ...what.point } };
        }
      } else {
        remotePoint = null;
      }
      showPointMarker();
      showDistances();
    },
    (id, position) => {
      const item = itemsById().get(id);
      if (!item) {
        return;
      }
      // What's attached to it as far along, as Owlbear's map moves it (see followers).
      for (const [follower, offset] of remoteFollowing(id, position, item.position)) {
        const entry = remoteLive.get(follower);
        if (entry) {
          entry.target = offset;
          entry.until = undefined;
        } else {
          const followed = itemsById().get(follower);
          if (followed) {
            const shown = !!scene && [...scene.tokens, ...scene.props].some((t) => t.id === follower);
            remoteLive.set(follower, { target: offset, shown: { ...followed.position }, seen: shown });
          }
        }
      }
      runRemote();
    },
    (id, at) => {
      const byId = itemsById();
      const item = byId.get(id);
      // Where it was left, till the scene has it there; back where it began, at once. What's attached to
      // it too: every one shown moving with it, gone or detached since or not (none's left behind).
      const landing = at && item ? new Map(remoteFollowing(id, at, item.position)) : null;
      for (const follower of remoteDragged.get(id) ?? [id]) {
        const entry = remoteLive.get(follower);
        if (entry) {
          entry.target = landing?.get(follower) ?? byId.get(follower)?.position ?? entry.target;
          entry.until = landing?.has(follower) ? performance.now() + LANDING_MS : 0;
        }
      }
      remoteDragged.delete(id);
      runRemote();
    }
  );

  /** A move here released: its position saved (ending Owlbear's drag), then its height marker if it changed. */
  async function finishMove(move: NonNullable<typeof moving>): Promise<Vector2 | null> {
    try {
      if (move.started && move.interaction) {
        const [update, stop] = await move.interaction;
        // Snapped to the grid where it's let go, as Owlbear's own move does; not across a wall (Owlbear
        // would stop it there): then where it was let go.
        move.snapAsk = Infinity;
        const near = await OBR.scene.grid.snapPosition(move.free);
        const reached = move.reach !== null ? stopAtWalls(move.free, near, items, move.local, move.reach) : near;
        const snapped = Math.hypot(reached.x - near.x, reached.y - near.y) < 0.5 ? near : move.free;
        move.position = snapped;
        // Shown there now (not where it was let go, nor the steps it's saved along: see endMove); the
        // drag's over (it isn't taken for one again: showTokenAt would).
        if (live.has(move.id) && scene) {
          placeLive(move.id, snapped, move.own);
          view.setScene(scene!);
        }
        const final = update((token) => {
          token.position = snapped;
        });
        // Its landing is this drag's (its marker written below): the background's falls.ts only shows its fall.
        if (snapped.x !== move.item.position.x || snapped.y !== move.item.position.y) {
          const told: ToldLandingMessage = { tokenId: move.id, own: move.own, from: move.startOwn };
          await OBR.broadcast.sendMessage(TOLD_LANDING_CHANNEL, told, { destination: "LOCAL" }).catch(() => {});
        }
        try {
          // Along the way it was dragged, so the fog's walls don't stop it where it went around them, with
          // its attachments, as the Medición saves it (see saveDraggedToken).
          const saved = await saveDraggedToken(final, move.path);
          if (!saved) {
            // Not saved: ending the drag puts it back where it started (its height marker too, below).
            move.position = move.item.position;
            refresh();
          }
        } finally {
          stop();
        }
      }
      // Saved: the others' Vistazos let it land there (or back where it began, if it wasn't).
      dragSender().end(move.id, move.position);
      if (move.own !== move.startOwn) {
        await setTokenHeightMarker([{ ...move.item, position: move.position }], move.own);
      }
      return move.position;
    } catch (error) {
      console.error("Rising Ranges: 3D Glance couldn't save the moved token", error);
      dragSender().end(move.id, null);
      refresh();
      return null;
    }
  }

  // ---------- The player view: the fog and its doors ----------
  // The fog, for the player view: Owlbear's setting, and this client's local items (Smoke & Spectre's lights and walls).
  let fogFilled = await OBR.scene.fog.getFilled().catch(() => false);
  let fogColor = await OBR.scene.fog.getColor().catch(() => "#222222");
  let localItems = options.playerView ? await OBR.scene.local.getItems().catch(() => []) : [];
  /** What of the local items the fog depends on (lights and walls), so other local changes don't redo it. */
  const sightKey = (list: typeof localItems) =>
    JSON.stringify(
      list
        .filter((item) => item.type === "LIGHT" || item.type === "WALL")
        .map((item) => {
          const l = item as Partial<{ points: unknown; attenuationRadius: number; sourceRadius: number; falloff: number; innerAngle: number; outerAngle: number; lightType: string; blocking: boolean }>;
          return [item.id, item.position, item.rotation, item.visible, item.attachedTo, l.points, l.attenuationRadius, l.sourceRadius, l.falloff, l.innerAngle, l.outerAngle, l.lightType, l.blocking];
        })
    );
  let localSight = sightKey(localItems);
  let fogKey = "";
  let lastFog: ReturnType<typeof fogOver> | null = null;
  /**
   * The player view's doors the fog leaves as wall (see scene.ts Reliefs.shutDoors): shut, with the fog
   * on a side of them (not both: then none's drawn at all). Each with the side that's clear (1: its
   * normal's), for its board (see showDoors).
   */
  const fogShut = new Map<string, 1 | -1>();
  const readFogShut = () => {
    fogShut.clear();
    const fogAt = options.playerView && lastFog ? lastFog.at : null;
    if (!fogAt) {
      reliefs.shutDoors = undefined;
      return;
    }
    const reach = dpi * 0.5;
    for (const d of sceneDoors(items, reliefs.byImage, dpi)) {
      if (d.open) {
        continue;
      }
      const len = Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y) || 1;
      const [nx, ny] = [-(d.b.y - d.a.y) / len, (d.b.x - d.a.x) / len];
      const [mx, my] = [(d.a.x + d.b.x) / 2, (d.a.y + d.b.y) / 2];
      const [plus, minus] = [fogAt(mx + nx * reach, my + ny * reach), fogAt(mx - nx * reach, my - ny * reach)];
      if (plus !== minus) {
        fogShut.set(d.key, plus ? -1 : 1);
      }
    }
    reliefs.shutDoors = [...fogShut.keys()].sort();
  };
  /**
   * The doors, as open as their fog doors. To a player, none under the fog,
   * and a secret one, shut, none: it's the wall (not cut, see doorCut.ts).
   * One the fog leaves as wall (see fogShut): a board against the wall's
   * face on its clear side.
   */
  doorsAgain = () => showDoors();
  // A button over each door this player may open or shut (see doorControl.ts): written to its fog door.
  view.setDoorControls({
    // In the player view, as a player (the GM too: what they'd have, not what the GM may).
    can: (door) => {
      const asPlayer = !isGM || options.playerView;
      return !!door.link && mayOpen(door.link, items, sceneMetadata, !asPlayer, (item) => mayDo(item, "UPDATE", (p) => roomPermissions.includes(p), OBR.player.id));
    },
    label: (door) => t(door.open ? "vistazo.door.shut" : "vistazo.door.open"),
    toggle: (door) => {
      if (door.link) {
        setFogDoor(door.link, !door.open).catch((error) => {
          console.error("Rising Ranges: couldn't open or shut the door", error);
          message(t("vistazo.door.failed"));
        });
      }
    },
  });
  const showDoors = () => {
    if (!scene) {
      return;
    }
    const player = options.playerView;
    const fogAt = player && lastFog ? lastFog.at : null;
    // A door stands on the fog's edge (it's in a wall): hidden only if it's under the fog on both its sides.
    const reach = scene.dpi * 0.5;
    const hidden = (d: { a: { x: number; y: number }; b: { x: number; y: number } }) => {
      if (!fogAt) {
        return false;
      }
      const len = Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y) || 1;
      const [nx, ny] = [-(d.b.y - d.a.y) / len, (d.b.x - d.a.x) / len];
      const [mx, my] = [(d.a.x + d.b.x) / 2, (d.a.y + d.b.y) / 2];
      return fogAt(mx + nx * reach, my + ny * reach) && fogAt(mx - nx * reach, my - ny * reach);
    };
    view.setDoors(
      sceneDoors(items, reliefs.byImage, scene.dpi)
        .filter((d) => !hidden(d) && !(player && d.secret && !d.open))
        .map((d) => {
          const side = player ? fogShut.get(d.key) : undefined;
          if (!side) {
            return d;
          }
          // Its wall's face on the clear side, as far as the relief has it.
          const [image, index] = [d.key.slice(0, d.key.lastIndexOf(":")), Number(d.key.slice(d.key.lastIndexOf(":") + 1))];
          const relief = reliefs.byImage.get(image);
          const door = relief?.data.doors?.[index];
          const opening = relief && door ? doorOpening(relief, door) : null;
          const face = opening ? (side === 1 ? opening.doorway.p : opening.doorway.m) : 0.15;
          return { ...d, panel: side * face * d.cell };
        })
    );
  };
  OBR.scene.fog.onChange((fog) => {
    fogFilled = fog.filled;
    fogColor = fog.style.color;
    fogKey = "";
    later();
  });
  // Followed only for the player view: every local item comes with each change, and the Medición
  // redraws its own (the ruler, a free point's cells) on every move of the pointer.
  let unwatchLocal: (() => void) | null = null;
  const watchLocal = (on: boolean): Promise<void> => {
    if (on && !unwatchLocal) {
      unwatchLocal = OBR.scene.local.onChange((next) => {
        localItems = next;
        const key = sightKey(next);
        if (key !== localSight) {
          localSight = key;
          later();
        }
      });
      // What changed while it wasn't followed.
      return OBR.scene.local.getItems().then(
        (next) => {
          localItems = next;
          localSight = sightKey(next);
          // What changed since it was last read, drawn.
          later();
        },
        () => {}
      );
    } else if (!on && unwatchLocal) {
      unwatchLocal();
      unwatchLocal = null;
    }
    return Promise.resolve();
  };
  void watchLocal(options.playerView);

  // ---------- Drawing the scene again (refresh): what changed, how much is built again ----------
  /**
   * Only the relief's heights changed since it was drawn (a brush), within these boxes (scene px, the dabs
   * since: those that overlap taken as one): moved where they are (see VistazoView.reheight).
   */
  let heightsOnly: Region[] | null = null;
  /** The last dab's own box (scene px): its 3D done at once, the rest of heightsOnly a little at a time (see VistazoView.reheight). */
  let lastDab: Region | null = null;
  /**
   * How long (ms) after a brush's dab the 3D follows it (see refreshNow): 50, or twice what it took the last
   * time if more (a slow computer). The page is the 2D map's twice as long as the 3D's then: the brush keeps
   * up, the 3D a little behind it (the dabs meanwhile taken together); let go, the same.
   */
  let reheightAfter = 50;
  /** Where a brush went since the terrain was last built whole (scene px): let go, see settles. */
  let brushed: Region | null = null;
  /** A brush let go that settles: the next build, with the scene kept (see VistazoView.settleNext). */
  let settling = false;
  /** To tell, if something looks wrong after a brush: localStorage "rising-ranges/whole" = "1", and it's always built whole. */
  const wholeAlways = (() => {
    try {
      return localStorage.getItem("rising-ranges/whole") === "1";
    } catch {
      return false;
    }
  })();
  /** The reliefs' key the scene was last built with: a change of shapes since, and it's built again whatever. */
  let builtWith = "";
  /** Shapes being dragged whole (see VistazoView.moveShapes): till they're let go. */
  let dragging = false;
  const refresh = () => time("vistazo.refresh", refreshNow);
  const refreshNow = () => {
    // The player view just turned on: not till its sight is known (see set).
    if (awaitingSight) {
      return;
    }
    try {
      // A brush's dab: the heights moved where they are, nothing built again (or all of it, if that can't be).
      if (heightsOnly && scene && builtWith === `${reliefs.key}${reliefs.surfaced}`) {
        const regions = heightsOnly;
        const focus = lastDab ?? undefined;
        heightsOnly = null;
        lastDab = null;
        const reheightFrom = performance.now();
        const reheighted = time("vistazo.reheight", () => view.reheight(scene!, regions, focus));
        reheightAfter = Math.min(1500, Math.max(50, 2 * (performance.now() - reheightFrom)));
        if (reheighted) {
          syncTemplates();
          if (!settling) {
            return;
          }
        } else {
          reliefs.key = String(++reliefVersion);
          settling = false;
        }
      }
      // The player view's fog, worked out again only when what it depends on changed (not on every token move).
      if (options.playerView) {
        const key = time("vistazo.fogKey", () => JSON.stringify([fogFilled, sightKey(items), localSight, items.filter((item) => item.layer === "FOG").map((item) => [item.id, item.visible, item.zIndex, item.position, item.rotation, item.scale, item.lastModified])]));
        if (key !== fogKey || !lastFog || liveLit()) {
          fogKey = key;
          lastFog = time("vistazo.fogOver", fogNow);
          view.setFog(lastFog);
        }
      }
      // The doors the fog leaves as wall (see readFogShut): the terrain built so.
      time("vistazo.fogShut", readFogShut);
      // The fog doesn't touch the terrain: it's drawn whole, and the view leaves out what's under the fog
      // as it draws (see VistazoView.setFog), live, a light moving with a dragged token too.
      const t0 = stamp();
      // The map being edited drawn even hidden (a map got ready before it's shown).
      const drawn = session ? items.map((item) => (item.id === session!.imageId && !item.visible ? { ...item, visible: true } : item)) : items;
      scene = buildScene(
        sceneMetadata,
        drawn,
        dpi,
        scale,
        gridType,
        scene ?? undefined,
        hexCenter,
        options.playerView,
        reliefs
      );
      // What it was built from: its terrain worked out away from the page from it (see terrainJob).
      scene.recipe = {
        metadata: sceneMetadata,
        items: drawn,
        dpi,
        scale,
        gridType,
        hexCenter,
        playerView: options.playerView,
        reliefs,
      };
      since("vistazo.buildScene", t0);
      // The player view: heights as measured (free points, templates, tokens) read 0 where the fog hides
      // the terrain, as it's drawn (the terrain's built whole: see VistazoView.hiddenAt).
      // Once: a scene built on the last one's terrain has its (already wrapped) measuredAt; the raw one's kept.
      const measured: (x: number, y: number) => number = (scene.measuredAt as { raw?: (x: number, y: number) => number }).raw ?? scene.measuredAt;
      scene.measuredAt = Object.assign((x: number, y: number) => (options.playerView && view.hiddenAt(x, y) ? 0 : measured(x, y)), { raw: measured });
      builtWith = `${reliefs.key}${reliefs.surfaced}`;
      heightsOnly = null;
      // The templates as the scene has them now, at the ground's height under them.
      syncTemplates();
      for (const [id, at] of live) {
        scene = placed(scene, id, at.position, at.own);
      }
      // Someone else's drags: not kept from the fog (below), as live's are; where they're shown now.
      for (const [id, entry] of remoteLive) {
        scene = placed(scene, id, entry.shown);
      }
      if (options.playerView) {
        // As a player sees it: what's under the fog, and what the GM hides, left out.
        const fog = lastFog!.at;
        scene = { ...scene, tokens: scene.tokens.filter((t) => live.has(t.id) || (!t.hidden && !fog(t.x, t.y))), props: scene.props.filter((p) => live.has(p.id) || !fog(p.x, p.y)) };
      } else if (lastFog) {
        lastFog = null;
        fogKey = "";
        view.setFog(null);
      }
      $("terrainOff").hidden = !scene.terrainOff;
      showCloudsChoice();
      if (settling) {
        settling = false;
        view.settleNext();
      }
      // What OBR moved (a drop on the map) slides there; what's being dragged here is already where it is.
      time("vistazo.setScene", () => view.setScene(scene!, { except: new Set([...live.keys(), ...(draggingId ? [draggingId] : [])]) }));
      time("vistazo.doors", showDoors);
      time("vistazo.distances", showDistances);
    } catch (error) {
      console.error("Rising Ranges: 3D Glance couldn't draw the scene", error);
    } finally {
      $("loading").hidden = true;
    }
  };
  let pending = 0;
  const later = () => {
    clearTimeout(pending);
    pending = window.setTimeout(refresh, 150);
  };
  // The reliefs kept on this device (the relief editor's), from the background page: where there's one,
  // its map image's terrain is the relief's (see relief/vistazo.ts).
  let reliefVersion = 0;
  /** Map images whose relief this version can't read (a newer one's): not edited here (it'd start from nothing and save over it). */
  const unreadableReliefs = new Set<string>();
  /** The background has answered: the reliefs kept here are all known (editing can't start before, or it'd start from nothing). */
  let reliefsKnown = false;
  watchReliefs(
    (image, data, unreadable) => {
      if (unreadable) {
        unreadableReliefs.add(image);
        console.warn("Rising Ranges: a map image's relief was made by a newer version of the extension: it's left as it is, not edited here");
      } else {
        unreadableReliefs.delete(image);
      }
      // The one being edited is the editor's: what comes back is its own save.
      if (session?.imageId === image) {
        return;
      }
      if (data) {
        reliefs.byImage.set(image, new Relief(data));
      } else {
        reliefs.byImage.delete(image);
      }
      reliefs.key = String(++reliefVersion);
      later();
    },
    () => {
      reliefsKnown = true;
      if (editAsked) {
        enterEdit();
      }
    }
  );

  // ---------- Editing the relief (the GM's, in full screen) ----------
  let session: EditSession | null = null;
  /** Opened to edit (from the panel's button): editing starts once the reliefs are known. */
  let editAsked = FULL && new URLSearchParams(location.search).has("edit");
  /**
   * The relief editor's code and look, fetched the first time they're needed (see enterEdit), not with
   * the Glance's: players never edit. Opened to edit, fetched at once, while the reliefs come in.
   */
  type EditorModule = typeof import("../relief/editor/session");
  let editor: EditorModule | null = null;
  let editorLoading: Promise<EditorModule> | null = null;
  const loadEditor = () =>
    (editorLoading ??= Promise.all([import("../relief/editor/session"), import("../relief/editor/editor.css")])
      .then(([module]) => (editor = module))
      .catch((error: unknown) => {
        // Not kept: asked again (the button pressed again), fetched again.
        editorLoading = null;
        throw error;
      }));
  if (editAsked && isGM) {
    // Said if it fails once it's asked for (see enterEdit).
    loadEditor().catch(() => {});
  }
  /** Opened to edit from the panel: done editing, back to the panel as it was (its size, where it was). */
  const backToPanel = FULL && new URLSearchParams(location.search).has("back");
  /** While editing, the scene drawn again a few times a second at most (not only once it's still). */
  let soonTimer = 0;
  /** The 3D hidden beside the relief editor's map (see onStage), and a build it's owed meanwhile. */
  let stageHidden = false;
  let refreshOwed = false;
  const soon = (ms = 150) => {
    // The 3D hidden while the relief's edited (its 2D map alone): built once it shows again.
    if (stageHidden) {
      refreshOwed = true;
      return;
    }
    if (!soonTimer) {
      soonTimer = window.setTimeout(() => {
        soonTimer = 0;
        refresh();
      }, ms);
    }
  };
  /** The map images to edit, the largest (in the scene) first. */
  const mapImages = () =>
    items
      .filter(isMapImage)
      .map((item) => ({ item, size: Math.abs(item.image.width * item.image.height * item.scale.x * item.scale.y) / item.grid.dpi ** 2 }))
      // Hidden ones too (a map got ready before it's shown), after those shown.
      .sort((a, b) => Number(b.item.visible) - Number(a.item.visible) || b.size - a.size)
      .map(({ item }) => item);
  function enterEdit() {
    editAsked = false;
    if (!isGM || session || !reliefsKnown) {
      return;
    }
    // Its code not here yet: fetched, then in (the button waiting meanwhile).
    if (!editor) {
      $("reliefEdit").classList.add("waiting");
      void loadEditor()
        .then(() => enterEdit())
        .catch((error) => console.error("Rising Ranges: the relief editor couldn't load", error))
        .finally(() => $("reliefEdit").classList.remove("waiting"));
      return;
    }
    const images = mapImages().filter((image) => !unreadableReliefs.has(image.id));
    if (images.length === 0) {
      // Nothing to edit: said, and back where it was opened from (the panel), not left on an empty screen.
      void OBR.notification.show(t(unreadableReliefs.size > 0 ? "relief.newerVersion" : "relief.noMaps"), "WARNING");
      if (backToPanel) {
        leaveFull();
      }
      return;
    }
    $("app").classList.add("editing");
    $("reMap").hidden = false;
    // Every piece with its surface while it's edited: a brush's heights move them where they are.
    reliefs.surfaced = true;
    // Opened from a map image's menu: that one (see createReliefMenu); otherwise the largest.
    const asked = new URLSearchParams(location.search).get("image");
    session = editor.startEditing({
      t,
      ground: () => {
        const settings = globalSettingsFromMetadata(sceneMetadata);
        return settings.groundHeight ?? null;
      },
      // The room's GM setting (see TerrenoTab), from a shape's height: heights shown above it from now on.
      setGround: async (groundHeight) => {
        const settings = globalSettingsFromMetadata(await OBR.scene.getMetadata());
        await setGlobalSettings({ ...settings, groundHeight });
        sceneMetadata = await OBR.scene.getMetadata();
      },
      // While the brush is in hand, its first dab readied after each build (see prepareBrush).
      onBrushTool: (inHand) => view.setEditing(inHand),
      images,
      reliefs: reliefs.byImage,
      root: $("reMap"),
      map: $<HTMLCanvasElement>("reMapCanvas"),
      unit: (h) => formatHeight(scale, Math.abs(h)),
      onDoors: (image, relief) => {
        reliefs.byImage.set(image, relief);
        showDoors();
      },
      onRelief: (image, relief, lite, heights, moving, settle, dab) => {
        reliefs.byImage.set(image, relief);
        // A brush let go, where it can be drawn so: the scene kept, built again from it (see settles).
        if (settle && !wholeAlways && !lite && scene && brushed && !dragging && builtWith === `${reliefs.key}${reliefs.surfaced}` && settles(scene, brushed)) {
          view.setLite(false, true);
          settling = true;
          brushed = null;
          soon(0);
          return;
        }
        view.setLite(lite);
        const map = items.find((item): item is Image => item.id === image && item.type === "IMAGE");
        // Shapes dragged whole: their meshes moved as they are; the first time, what's under them (where
        // they were) drawn, only there. Let go, all of it is built again. Not one with a soft edge: that's
        // the ground round it (not its own meshes), drawn again as it goes, lightly.
        const soft = !!moving && moving.shapes.some((si) => (relief.data.shapes[si]?.soft ?? 0) > 0);
        if (lite && moving && !soft && map && scene && (dragging || builtWith === `${reliefs.key}${reliefs.surfaced}`)) {
          const anchor = anchorOf(map);
          // Its shapes as the scene numbers them (see VistazoScene.firstShape).
          const at = scene.firstShape[image] ?? 0;
          const moved = time("vistazo.moveShapes", () => view.moveShapes(moving.shapes.map((si) => si + at), sceneMap(anchor, dpi, moving.map)));
          if (moved === "started") {
            dragging = true;
            time("vistazo.fillUnder", () => view.fillUnder(underShapes(relief, anchor, dpi, moving)));
          }
          if (moved) {
            return;
          }
        }
        dragging = false;
        if (lite && heights && map) {
          // The same pieces (their surfaces read the relief as it is): only their heights moved, there.
          const anchor = anchorOf(map);
          const cornersOf = (b: { x0: number; y0: number; x1: number; y1: number }) =>
            [
              [b.x0, b.y0],
              [b.x1, b.y0],
              [b.x1, b.y1],
              [b.x0, b.y1],
            ].map(([x, y]) => cellToScene(anchor, dpi, x, y));
          const corners = cornersOf(heights);
          const boxOf = (points: { x: number; y: number }[]): Region => ({
            x0: Math.min(...points.map((p) => p.x)),
            y0: Math.min(...points.map((p) => p.y)),
            x1: Math.max(...points.map((p) => p.x)),
            y1: Math.max(...points.map((p) => p.y)),
          });
          const grow = (before: Region | null): Region => ({
            x0: Math.min(before?.x0 ?? Infinity, ...corners.map((p) => p.x)),
            y0: Math.min(before?.y0 ?? Infinity, ...corners.map((p) => p.y)),
            x1: Math.max(before?.x1 ?? -Infinity, ...corners.map((p) => p.x)),
            y1: Math.max(before?.y1 ?? -Infinity, ...corners.map((p) => p.y)),
          });
          // This dab's box, with those it overlaps (they, and it, then one box round them), the others as they are.
          let box = grow(null);
          // The brush's own circle (not what else moved with it) the 3D does first.
          lastDab = dab ? boxOf(cornersOf(dab)) : box;
          const apart: Region[] = [];
          for (const other of heightsOnly ?? []) {
            if (other.x0 <= box.x1 && other.x1 >= box.x0 && other.y0 <= box.y1 && other.y1 >= box.y0) {
              box = { x0: Math.min(box.x0, other.x0), y0: Math.min(box.y0, other.y0), x1: Math.max(box.x1, other.x1), y1: Math.max(box.y1, other.y1) };
            } else {
              apart.push(other);
            }
          }
          heightsOnly = [...apart, box];
          brushed = grow(brushed);
          view.brushDab();
          soon(reheightAfter);
          return;
        }
        heightsOnly = null;
        brushed = null;
        reliefs.key = String(++reliefVersion);
        // Its terrain worked out away from the page (see terrainJob): drawn again as often as it can be
        // during a drag (the worker takes only the last asked), not a few times a second. A change made
        // at once (a height, a vertex let go): drawn at once, not after a wait.
        soon(!lite ? 0 : view.terrainAway ? 40 : 150);
      },
      scene: () => ({
        items,
        dpi,
        grid: gridType === "SQUARE" ? "square" : gridType === "HEX_HORIZONTAL" || gridType === "HEX_VERTICAL" ? "hex" : "none",
        hex: scene?.hexGrid ?? null,
        gridLook,
      }),
      // The edited image's shapes, as the scene numbers them (see VistazoScene.firstShape): not another image's of the same number.
      onPick: (shapes) => {
        const at = (session && scene?.firstShape[session.imageId]) ?? 0;
        view.highlight(
          shapes.map((si) => si + at),
          getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#bb99ff"
        );
      },
      onDone: leaveEdit,
      onStage: (shown) => {
        stageHidden = !shown;
        view.setHidden(!shown);
        if (shown && refreshOwed) {
          refreshOwed = false;
          soon(0);
        }
      },
    }, images.some((image) => image.id === asked) ? asked! : undefined);
  }
  function leaveEdit() {
    // Built just below, all of it (not once more for the 3D shown again).
    refreshOwed = false;
    session?.stop();
    session = null;
    view.setEditing(false);
    $("app").classList.remove("editing");
    $("reMap").hidden = true;
    reliefs.surfaced = false;
    heightsOnly = null;
    view.setLite(false);
    refresh();
    if (backToPanel) {
      leaveFull();
    } else if (vistazoAccess(settingsOf(sceneMetadata)) === "off") {
      // Hidden: opened from the map's menu only to edit, it closes once that's done.
      void OBR.modal.close(FULL_MODAL_ID);
    }
  }
  const reliefButton = $("reliefEdit");
  // Edited in Owlbear (its full screen), not in a tab of its own.
  reliefButton.hidden = !isGM || TAB;
  reliefButton.onclick = () => {
    if (FULL) {
      enterEdit();
      return;
    }
    // From the panel: to full screen, editing there.
    handCamera();
    void OBR.modal.open({ id: FULL_MODAL_ID, url: "/vistazo.html?full&edit&back", fullScreen: true });
    void closeVistazoPanel(true);
  };
  // While editing, the keys are the editor's first. An Escape it had no use for is the Vistazo's
  // (the free point, a template), but it never leaves the full screen. The free point goes before
  // what's picked in the editor (its panel stays), not before a menu or an outline half drawn.
  document.addEventListener(
    "keydown",
    (event) => {
      if (!session) {
        return;
      }
      if (event.key === "Escape" && !(cancelMove || placing || aiming || attaching) && !session.pending() && clearPoint()) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      const taken = session.key(event);
      if (!taken && event.key === "Escape" && (cancelMove || placing || aiming || attaching)) {
        return;
      }
      if (taken || event.key === "Escape") {
        if (!taken) {
          clearPoint();
        }
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },
    true
  );

  // ---------- Owlbear's changes (items, metadata, grid, broadcasts), and the first frame ----------
  OBR.scene.items.onChange((next) => {
    // How many items each change brings (the whole scene's list each time), and how often.
    record("vistazo.itemsChange (avg = items)", next.length);
    items = next;
    if (landing.size > 0) {
      landed();
    }
    later();
  });
  OBR.scene.onMetadataChange((next) => {
    // The ground height changed: the tokens' heights are shown from it (see tokenText).
    const groundChanged = globalSettingsFromMetadata(next).groundHeight !== globalSettingsFromMetadata(sceneMetadata).groundHeight;
    sceneMetadata = next;
    if (groundChanged) {
      view.relabel();
    }
    const now = vistazoAccess(settingsOf(next));
    if (now !== "everyone" && !isGM) {
      void (TAB ? window.parent.close() : FULL ? OBR.modal.close(FULL_MODAL_ID) : closeVistazoPanel());
      return;
    }
    const nextLanguage = languageFromMetadata(next);
    if (nextLanguage !== language) {
      language = nextLanguage;
      fill();
      fitBar();
      session?.retext();
      showOptions();
      showRoom();
      // What isn't filled in by key: the camera's readings, the templates' list, the tokens' labels.
      showCameraTexts();
      showTemplates();
      view.relabel();
    }
    later();
  });
  /** Turned isometric or dimetric while open: said so, and it starts over once the grid's seen from above again. */
  let axonometric = false;
  OBR.scene.grid.onChange(async (grid) => {
    if (axonometryOf(grid.type) > 0) {
      axonometric = true;
      message(t("vistazo.axonometric"));
      return;
    }
    if (axonometric) {
      window.location.reload();
      return;
    }
    gridType = grid.type;
    [dpi, scale] = await Promise.all([OBR.scene.grid.getDpi(), OBR.scene.grid.getScale()]);
    $("templateUnit").textContent = scale.parsed.unit;
    hexCenter = await findHexCenter().catch(() => null);
    gridLook = gridLookOf(grid);
    view.setGridLook(gridLook);
    // The relief editor's map too, if it's open (its cells follow once the scene's built again).
    session?.redraw();
    // The free point on the new grid's cells (or a corner), as the map's Medición.
    if (freePoint) {
      placePoint(freePoint);
    }
    later();
  });
  // Someone else's Medición and drags (see remoteWatch): heard from now, with everything they use set up.
  // Who's watching in a Vistazo, known before this one's first drag (see dragSender).
  othersWatching();
  // This client's own Medición on the map; asked for, if one's up already.
  OBR.broadcast.onMessage(OWN_CHANNEL, (event) => {
    const message = event.data as OwnMessage | null;
    if (message?.type === "own") {
      ownMedicion = message.measured;
      showPointMarker();
      showDistances();
    } else if (message?.type === "fixed") {
      fixedMedicion = message.fixed;
      showPointMarker();
      showDistances();
    }
  });
  void OBR.broadcast.sendMessage(OWN_CHANNEL, { type: "hello" } satisfies OwnMessage, { destination: "LOCAL" }).catch(() => {});
  // Closed with a free point up: taken away on the others' screens now, not at their timeout.
  addEventListener("pagehide", () => {
    dragSender().point(null);
    mirrorOut.end();
  });
  OBR.broadcast.onMessage(REMOTE_DRAG_CHANNEL, (event) => remoteWatch.drag(event.connectionId, event.data as RemoteDrag));
  OBR.broadcast.onMessage(MIRROR_CHANNEL, (event) => remoteWatch.mirror(event.connectionId, event.data as Parameters<RemoteWatch["mirror"]>[1]));
  OBR.party.onChange((players) => remoteWatch.left(new Set(players.map((player) => player.connectionId))));
  setInterval(() => remoteWatch.expire(), 1000);
  // A token dragged with the Medición tool, moved here as it goes; the scene catches up once it's dropped.
  OBR.broadcast.onMessage(LIVE_DRAG_CHANNEL, (event) => {
    const { tokenId, position } = event.data as LiveDrag;
    if (position) {
      showTokenAt(tokenId, position);
    } else if (draggingId === tokenId || live.has(tokenId)) {
      // Dropped: its rings move to where it is (the scene has it there now, or soon).
      draggingId = null;
      dropLive(tokenId);
      showDistances();
      later();
    }
  });
  OBR.scene.onReadyChange((ready) => {
    if (TAB) {
      // Another scene: this tab starts over with it, once it's there.
      if (ready) {
        location.reload();
      }
    } else if (!ready) {
      void (FULL ? OBR.modal.close(FULL_MODAL_ID) : closeVistazoPanel());
    }
  });

  refresh();
  // It opens from straight above and tilts up into 3D.
  // Coming from the other view (full screen or back): its camera, as it was. Otherwise it opens from
  // straight above and tilts up into 3D.
  const handed = takeCamera();
  if (handed) {
    Object.assign(camera, handed.camera);
    view.apply();
    // The GM's sync goes on across full screen and back.
    if (handed.syncing && isGM) {
      setSyncing(true);
    }
  } else {
    setTimeout(() => animateTo(POSE, 1200), 250);
  }
}

OBR.onReady(() => {
  start().catch((error) => console.error("Rising Ranges: failed to open the Vistazo 3D", error));
});
