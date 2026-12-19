import OBR, { buildPath, isImage, type GridScale, type GridType, type Image, type Item, type PathCommand } from "@owlbear-rodeo/sdk";
import { getTokenBounds } from "../render/iconAnchor";
import { onFloor } from "../tokenHeight/lift";
import { svgCommands } from "../render/svgPath";
import fallSvg from "../assets/fall.svg?raw";
import { getBandLabel, LABEL_FONT_SIZE, lecturaColor } from "../render/lecturaItems";
import { getPluginId } from "../util/getPluginId";
import { terrainNow } from "../relief/live";
import { floorsAt, landedOwn, TOLD_LANDING_CHANNEL, type ToldLandingMessage } from "../terrain/landing";
import { bandSetFromMetadata } from "../bandSets/bandSets";
import { getTokenHeight, isTokenHeightMarker, setTokenHeightMarker } from "../tokenHeight/markers";
import { formatHeight } from "../util/flattenGridScale";
import { globalSettingsFromMetadata, terrainOn } from "../settings/globalSettings";

// A token this player moved: where it lands up and down (onto a slab, off
// one: see terrain/landing.ts), its height marker written so; and, let go
// lower than it stood (off a ledge, down a pit, off a bridge), how far it
// fell, for a moment beside it (a falling figure and the drop), for the
// fall's rules. Only on this client (local items), the one that moved it.

const FALL_KEY = getPluginId("fall");
/** The least drop (grid units) told: a whole one (the drop is shown in whole units of the scene's measure). */
const FALL_MIN = 1;
/** How long it's shown (ms). */
const SHOWN_MS = 3500;

/** The label's background: a Lectura's own grey. */
const LABEL_COLOR = lecturaColor;

/** The falling figure (src/assets/fall.svg, drawn in Inkscape), in a 64-unit box. */
const FIGURE = svgCommands(fallSvg, 64, 64);

const isToken = (item: Item): item is Image => isImage(item) && (item.layer === "CHARACTER" || item.layer === "MOUNT");

/** How long (ms) a token's moves have to stop before it lands: a drag saved in steps (see saveDrag.ts) is one move. */
const SETTLE_MS = 350;
/** How long (ms) a landing told by what moved it (see toldLanding) stands for its move. */
const TOLD_MS = 3000;

/**
 * Landings worked out by what moved the token (the Medición, the Vistazo: they write its marker
 * themselves): tokenId -> its height then, and when its move began (its marker may have been
 * rewritten during the drag, so what was last seen isn't it).
 */
const told = new Map<string, { own: number; from: number; at: number }>();

/**
 * A token this client moved and wrote the marker of itself, landed as
 * landing.ts says (or as its user set it): not to be landed again here,
 * only its fall shown, from `from` (its height when the move began).
 */
export function toldLanding(tokenId: string, own: number, from: number) {
  told.set(tokenId, { own, from, at: Date.now() });
}


export function startFalls() {
  /** Where each token was last seen. */
  const seen = new Map<string, { x: number; y: number }>();
  /** What's shown for each token's last fall (one at a time: a new one takes its place). */
  const shown = new Map<string, string[]>();
  const drop = (tokenId: string) => {
    const ids = shown.get(tokenId);
    shown.delete(tokenId);
    return ids ? OBR.scene.local.deleteItems(ids).catch(() => {}) : Promise.resolve();
  };
  let me = "";
  let scale: GridScale | null = null;
  let dpi = 150;
  let gridType: GridType = "SQUARE";
  let metadata: Record<string, unknown> = {};
  const read = async () => {
    [me, scale, dpi, gridType, metadata] = await Promise.all([
      OBR.player.getId(),
      OBR.scene.grid.getScale(),
      OBR.scene.grid.getDpi(),
      OBR.scene.grid.getType(),
      OBR.scene.getMetadata(),
    ]);
  };
  const show = async (token: Image, fell: number) => {
    if (!scale) {
      return;
    }
    // Under the token, centred: a Lectura's label (the same rules: it follows the map's zoom, as the
    // token does), its background fainter, the figure drawn over the room its text leaves at its left.
    const { topLeft, scaledWidth, scaledHeight } = getTokenBounds(onFloor(token), dpi);
    const text = formatHeight(scale, fell);
    const label = getBandLabel({ x: 0, y: 0 }, { x: 0, y: 0 }, `  ${text}`, LABEL_COLOR);
    // Its left end where it's put (so the figure's place in it is known), the whole about centred.
    const padding = 8;
    const width = padding * 2 + LABEL_FONT_SIZE * 1.5 + text.length * LABEL_FONT_SIZE * 0.55;
    const left = topLeft.x + scaledWidth / 2 - width / 2;
    const y = topLeft.y + scaledHeight + LABEL_FONT_SIZE;
    label.position = { x: left, y };
    label.style.pointerDirection = "LEFT";
    label.style.backgroundOpacity = 0.55;
    label.zIndex = 1;
    label.metadata[FALL_KEY] = true;
    const size = LABEL_FONT_SIZE * 1.35;
    const k = size / 64;
    const figure = buildPath()
      .commands(FIGURE.map((command) => command.map((v, i) => (i === 0 ? v : v * k)) as PathCommand))
      .position({ x: left + padding + LABEL_FONT_SIZE / 2 - size / 2, y: y - size / 2 })
      .fillColor("#ffffff")
      .fillOpacity(1)
      .fillRule("nonzero")
      .strokeWidth(0)
      .strokeOpacity(0)
      .layer("POPOVER")
      .locked(true)
      .disableHit(true)
      .zIndex(2)
      .metadata({ [FALL_KEY]: true })
      .build();
    const items = [label, figure];
    const ids = items.map((item) => item.id);
    // This one's in place before anything's awaited: a fall right after it takes its place, not the other way.
    void drop(token.id);
    shown.set(token.id, ids);
    await OBR.scene.local.addItems(items).catch(() => {});
    // Replaced (or the token moved on) while it was being added: its own gone too.
    if (shown.get(token.id) !== ids) {
      void OBR.scene.local.deleteItems(ids).catch(() => {});
      return;
    }
    setTimeout(() => {
      if (shown.get(token.id) === ids) {
        void drop(token.id);
      }
    }, SHOWN_MS);
  };
  /** Each token's height marker, as last seen. */
  const seenOwn = new Map<string, number>();
  /** The scene's items, as last seen. */
  let latest: Item[] = [];
  /** Tokens this player is moving: where the moves began, its height then, and the wait for them to stop. */
  const moving = new Map<string, { from: { x: number; y: number }; own: number; timer: ReturnType<typeof setTimeout> }>();
  const ownsOf = (items: Item[]) => {
    const bandSet = bandSetFromMetadata(metadata);
    const owns = new Map<string, number>();
    for (const item of items) {
      if (item.attachedTo && isTokenHeightMarker(item) && !owns.has(item.attachedTo)) {
        owns.set(item.attachedTo, getTokenHeight(item, bandSet) ?? 0);
      }
    }
    return owns;
  };
  /** A token's moves stopped: where it lands, its marker written so, and its fall. */
  const land = async (tokenId: string, from: { x: number; y: number }, fromOwn: number) => {
    const token = latest.find((item): item is Image => item.id === tokenId && isToken(item));
    if (!token) {
      return;
    }
    const settings = globalSettingsFromMetadata(metadata);
    const terrain = terrainOn(settings, gridType) ? terrainNow() : [];
    const altitude = settings.enableAltitude ?? true;
    const own = altitude ? (ownsOf(latest).get(tokenId) ?? 0) : 0;
    const before = floorsAt(terrain, from);
    const after = floorsAt(terrain, token.position);
    const told_ = told.get(tokenId);
    told.delete(tokenId);
    const byTool = told_ && Date.now() - told_.at < TOLD_MS ? told_ : null;
    let landed: number;
    if (byTool) {
      landed = byTool.own;
      fromOwn = byTool.from;
    } else if (!altitude || own !== fromOwn) {
      // Its height was set while it moved (the Vistazo's drag, a hotkey): as it was set.
      landed = own;
    } else {
      landed = landedOwn(fromOwn, before, after);
      if (Math.abs(landed - own) > 1e-3) {
        await setTokenHeightMarker([token], landed);
      }
    }
    const fell = before.ground + fromOwn - (after.ground + landed);
    if ((settings.showFalls ?? true) && terrain.length > 0 && fell >= FALL_MIN) {
      await show(token, fell);
    }
  };
  const take = (items: Item[]) => {
    latest = items;
    const owns = ownsOf(items);
    for (const token of items.filter(isToken)) {
      const before = seen.get(token.id);
      const ownBefore = seenOwn.get(token.id) ?? 0;
      seen.set(token.id, { ...token.position });
      seenOwn.set(token.id, owns.get(token.id) ?? 0);
      if (!before || (before.x === token.position.x && before.y === token.position.y)) {
        continue;
      }
      // Moved on: a fall told of where it was isn't where it is (what's told isn't attached to it).
      if (shown.has(token.id)) {
        void drop(token.id);
      }
      if (token.lastModifiedUserId !== me) {
        continue;
      }
      // Landed once its moves stop, from where (and as high as) they began.
      const going = moving.get(token.id);
      if (going) {
        clearTimeout(going.timer);
      }
      const start = going ?? { from: before, own: ownBefore };
      moving.set(token.id, {
        ...start,
        timer: setTimeout(() => {
          moving.delete(token.id);
          land(token.id, start.from, start.own).catch((error) => console.error("Rising Ranges: couldn't land a moved token", error));
        }, SETTLE_MS),
      });
    }
  };
  const load = async () => {
    await read();
    seen.clear();
    shown.clear();
    take(await OBR.scene.items.getItems());
    // Shown when the scene was left: gone.
    const left = await OBR.scene.local.getItems((item) => FALL_KEY in item.metadata);
    if (left.length > 0) {
      await OBR.scene.local.deleteItems(left.map((item) => item.id));
    }
  };
  OBR.scene.items.onChange(take);
  OBR.broadcast.onMessage(TOLD_LANDING_CHANNEL, (event) => {
    const told_ = event.data as ToldLandingMessage;
    if (typeof told_?.tokenId === "string" && Number.isFinite(told_.own) && Number.isFinite(told_.from)) {
      toldLanding(told_.tokenId, told_.own, told_.from);
    }
  });
  OBR.scene.onMetadataChange((next) => (metadata = next));
  OBR.scene.grid.onChange(() => void read().catch(() => {}));
  OBR.scene.onReadyChange((ready) => {
    if (ready) {
      void load().catch((error) => console.error("Rising Ranges: falls couldn't start", error));
    } else {
      seen.clear();
      seenOwn.clear();
      moving.forEach((going) => clearTimeout(going.timer));
      moving.clear();
    }
  });
  void OBR.scene.isReady().then((ready) => (ready ? load() : undefined)).catch(() => {});
}
