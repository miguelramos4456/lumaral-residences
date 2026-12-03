import * as THREE from 'three';

export interface Hotspot {
  id: string;
  title: string;
  subtitle?: string;
  position: THREE.Vector3;
  kind: 'amenity' | 'building' | 'parking';
}
export interface BuildingHit { id: string; name: string; meta: string; box: THREE.Box3 }
export interface InteractOptions {
  camera: THREE.PerspectiveCamera;
  dom: HTMLElement;
  layer: HTMLElement;
  hotspots: Hotspot[];
  buildings: BuildingHit[];
  onHotspot(id: string): void;
  onBuilding(id: string): void;
  onBuildingHover(id: string | null): void;
  onExploreChange(active: boolean): void;
  /** screen points (page px) covered by page UI: a pin there is hidden */
  covered?(x: number, y: number): boolean;
}
export interface ExploreController {
  readonly active: boolean;
  /** Start free orbit around target, starting from the current camera pose. */
  enter(target: THREE.Vector3, fromPos: THREE.Vector3): void;
  exit(): void;
  /** Writes the explore camera pose for this frame. */
  pose(outPos: THREE.Vector3, outTarget: THREE.Vector3): void;
}
export interface Interact {
  update(dt: number, state: { showPins: boolean; pickBuildings: boolean; kinds?: Hotspot['kind'][] }): void;
  setActive(id: string | null): void;
  explore: ExploreController;
  dispose(): void;
}

export function createInteract(o: InteractOptions): Interact {
  const { dom, layer, camera } = o;
  const removers: (() => void)[] = [];
  function listen<K extends keyof HTMLElementEventMap>(
    el: HTMLElement, type: K, handler: (e: HTMLElementEventMap[K]) => void,
  ): void {
    el.addEventListener(type, handler);
    removers.push(() => el.removeEventListener(type, handler));
  }
  const previousLayerEvents = layer.style.pointerEvents;
  layer.style.pointerEvents = 'none';
  let disposed = false, active = false, pickBuildings = false;
  let hovered: BuildingHit | null = null, ownsCursor = false, previousCursor = '';
  let touchAction = '', idle = 0, velocityTheta = 0, velocityPhi = 0;
  let mouseX = 0, mouseY = 0, mouseInside = false;
  let left = 0, top = 0, width = 0, height = 0, offsetX = 0, offsetY = 0;
  const target = new THREE.Vector3(), projected = new THREE.Vector3();
  const hitPoint = new THREE.Vector3(), offset = new THREE.Vector3();
  const ndc = new THREE.Vector2(), raycaster = new THREE.Raycaster();
  const current = new THREE.Spherical(), desired = new THREE.Spherical();
  const clamp = THREE.MathUtils.clamp;
  function bounds(): void {
    const canvasRect = dom.getBoundingClientRect(), layerRect = layer.getBoundingClientRect();
    left = canvasRect.left; top = canvasRect.top;
    width = canvasRect.width; height = canvasRect.height;
    offsetX = left - layerRect.left - layer.clientLeft + layer.scrollLeft;
    offsetY = top - layerRect.top - layer.clientTop + layer.scrollTop;
  }
  bounds();
  const observer = new ResizeObserver(bounds);
  observer.observe(dom); observer.observe(layer);
  window.addEventListener('resize', bounds);
  window.addEventListener('scroll', bounds, true);

  const pins = o.hotspots.map(hotspot => {
    const button = document.createElement('button');
    button.type = 'button'; button.className = `pin pin--${hotspot.kind}`;
    button.dataset.id = hotspot.id;
    button.setAttribute('aria-label', [hotspot.title, hotspot.subtitle].filter(Boolean).join(' · '));
    button.style.pointerEvents = 'auto';
    const dot = document.createElement('span'), card = document.createElement('span');
    const title = document.createElement('b'), sub = document.createElement('span');
    dot.className = 'pin-dot'; card.className = 'pin-card';
    title.className = 'pin-title'; sub.className = 'pin-sub';
    title.textContent = hotspot.title; sub.textContent = hotspot.subtitle ?? '';
    card.append(title, sub); button.append(dot, card); layer.append(button);
    button.disabled = true;
    listen(button, 'pointerenter', () => button.classList.add('is-hover'));
    listen(button, 'pointerleave', () => button.classList.remove('is-hover'));
    // Native buttons synthesize click for Enter/Space without duplicate callbacks.
    listen(button, 'click', e => {
      e.stopPropagation(); input();
      if (!button.disabled && !disposed) o.onHotspot(hotspot.id);
    });
    return { hotspot, button };
  });
  const tip = document.createElement('div'), tipName = document.createElement('b');
  const tipMeta = document.createElement('span');
  tip.className = 'bld-tip'; tip.append(tipName, tipMeta); layer.append(tip);
  function hover(hit: BuildingHit | null): void {
    if (hit && !ownsCursor) {
      previousCursor = dom.style.cursor; dom.style.cursor = 'pointer'; ownsCursor = true;
    } else if (!hit && ownsCursor) {
      if (dom.style.cursor === 'pointer') dom.style.cursor = previousCursor;
      ownsCursor = false;
    }
    tip.classList.toggle('is-on', hit !== null);
    if (hit) {
      tipName.textContent = hit.name; tipMeta.textContent = hit.meta;
      tip.style.transform = `translate3d(${mouseX - left + offsetX + 18}px, ${mouseY - top + offsetY + 18}px, 0)`;
    }
    if (hovered?.id !== hit?.id) { hovered = hit; o.onBuildingHover(hit?.id ?? null); }
  }
  function pick(x: number, y: number): BuildingHit | null {
    if (!pickBuildings || width <= 0 || height <= 0 ||
      x < left || x > left + width || y < top || y > top + height) return null;
    ndc.set((x - left) / width * 2 - 1, 1 - (y - top) / height * 2);
    raycaster.setFromCamera(ndc, camera);
    let nearest: BuildingHit | null = null, distance = Infinity;
    for (const building of o.buildings) {
      if (raycaster.ray.intersectBox(building.box, hitPoint)) {
        const d = raycaster.ray.origin.distanceToSquared(hitPoint);
        if (d < distance) { distance = d; nearest = building; }
      }
    }
    return nearest;
  }
  function input(): void { idle = 0; }
  function constrain(): void {
    desired.radius = clamp(desired.radius, 35, 420);
    desired.phi = clamp(desired.phi, 0.18, 1.35);
  }
  type Pointer = { x: number; y: number; startX: number; startY: number;
    time: number; moved: boolean; hit: string | null };
  const pointers = new Map<number, Pointer>();
  function pinchDistance(): number {
    let first: Pointer | undefined;
    for (const p of pointers.values()) {
      if (first) return Math.hypot(p.x - first.x, p.y - first.y);
      first = p;
    }
    return 0;
  }
  function releasePointers(): void {
    for (const id of pointers.keys()) {
      if (dom.hasPointerCapture(id)) dom.releasePointerCapture(id);
    }
    pointers.clear();
  }
  listen(dom, 'pointerdown', e => {
    input(); bounds();
    if (e.button !== 0) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, startX: e.clientX,
      startY: e.clientY, time: performance.now(), moved: false, hit: pick(e.clientX, e.clientY)?.id ?? null });
    if (pointers.size > 1) for (const p of pointers.values()) p.moved = true;
    if (active) { velocityTheta = 0; velocityPhi = 0; e.preventDefault(); }
    dom.setPointerCapture(e.pointerId);
  });
  listen(dom, 'pointermove', e => {
    input();
    if (e.pointerType === 'mouse') {
      mouseX = e.clientX; mouseY = e.clientY; mouseInside = true;
    }
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const before = pinchDistance(), dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (Math.hypot(p.x - p.startX, p.y - p.startY) > 6) p.moved = true;
    if (!active) return;
    if (pointers.size > 1) {
      const after = pinchDistance();
      if (before > 0 && after > 0) desired.radius *= before / after;
      velocityTheta = 0; velocityPhi = 0;
    } else {
      desired.theta -= dx * 0.005; desired.phi -= dy * 0.005;
      velocityTheta = clamp(-dx * 0.15, -3, 3);
      velocityPhi = clamp(-dy * 0.15, -3, 3);
    }
    constrain();
  });
  function endPointer(e: PointerEvent, cancelled: boolean): void {
    const p = pointers.get(e.pointerId);
    pointers.delete(e.pointerId);
    if (dom.hasPointerCapture(e.pointerId)) dom.releasePointerCapture(e.pointerId);
    if (!cancelled && p && !p.moved && performance.now() - p.time < 500 &&
      Math.hypot(e.clientX - p.startX, e.clientY - p.startY) <= 6) {
      const hit = pick(e.clientX, e.clientY);
      if (hit && hit.id === p.hit) o.onBuilding(hit.id);
    }
  }
  listen(dom, 'pointerup', e => endPointer(e, false));
  listen(dom, 'pointercancel', e => endPointer(e, true));
  listen(dom, 'lostpointercapture', e => pointers.delete(e.pointerId));
  listen(dom, 'pointerleave', e => {
    if (e.pointerType === 'mouse') { mouseInside = false; hover(null); }
  });
  function wheel(e: WheelEvent): void {
    e.preventDefault(); input();
    const units = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? height : 1;
    desired.radius *= Math.exp(clamp(e.deltaY * units * 0.001, -1, 1)); constrain();
  }
  function key(e: KeyboardEvent): void {
    if (!active) return;
    input();
    if (e.target instanceof HTMLElement && (e.target.isContentEditable ||
      /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName))) return;
    switch (e.key) {
      case 'ArrowLeft': desired.theta += 0.12; break;
      case 'ArrowRight': desired.theta -= 0.12; break;
      case 'ArrowUp': desired.phi -= 0.08; break;
      case 'ArrowDown': desired.phi += 0.08; break;
      case '+': case '=': desired.radius *= 0.9; break;
      case '-': case '_': desired.radius *= 1.1; break;
      case 'Escape': explore.exit(); break;
      default: return;
    }
    e.preventDefault(); constrain();
  }
  window.addEventListener('keydown', key);
  const explore: ExploreController = {
    get active() { return active; },
    enter(nextTarget, fromPos) {
      if (disposed) return;
      target.copy(nextTarget); offset.copy(fromPos).sub(target);
      current.setFromVector3(offset); desired.copy(current); constrain();
      velocityTheta = 0; velocityPhi = 0; input();
      if (active) return;
      active = true; touchAction = dom.style.touchAction; dom.style.touchAction = 'none';
      dom.addEventListener('wheel', wheel, { passive: false });
      o.onExploreChange(true);
    },
    exit() {
      if (!active) return;
      active = false; releasePointers();
      dom.removeEventListener('wheel', wheel); dom.style.touchAction = touchAction;
      velocityTheta = 0; velocityPhi = 0; o.onExploreChange(false);
    },
    pose(outPos, outTarget) {
      outPos.setFromSpherical(current).add(target); outTarget.copy(target);
    },
  };
  return {
    explore,
    update(dt, state) {
      if (disposed) return;
      const seconds = Number.isFinite(dt) ? Math.max(0, dt) : 0;
      if (active) {
        idle += seconds;
        const decay = Math.exp(-seconds * 6), alpha = 1 - decay;
        if (pointers.size === 0) {
          desired.theta += velocityTheta * alpha / 6;
          desired.phi += velocityPhi * alpha / 6;
          velocityTheta *= decay; velocityPhi *= decay;
          // idle auto-orbit removed: the camera only moves when the visitor moves it
        }
        constrain();
        current.theta += (desired.theta - current.theta) * alpha;
        current.phi += (desired.phi - current.phi) * alpha;
        current.radius += (desired.radius - current.radius) * alpha;
      }
      camera.updateWorldMatrix(true, false);
      pickBuildings = state.pickBuildings;
      hover(mouseInside && pointers.size === 0 ? pick(mouseX, mouseY) : null);
      for (const pin of pins) {
        projected.copy(pin.hotspot.position).applyMatrix4(camera.matrixWorldInverse);
        const inFront = projected.z < 0;
        projected.applyMatrix4(camera.projectionMatrix);
        const x = (projected.x + 1) * width / 2, y = (1 - projected.y) * height / 2;
        const visible = state.showPins && inFront && width > 0 && height > 0 &&
          projected.z >= -1 && projected.z <= 1 && x >= -40 && x <= width + 40 &&
          y >= -40 && y <= height + 40 && (!state.kinds || state.kinds.includes(pin.hotspot.kind)) &&
          !(o.covered?.(x + left, y + top) ?? false);
        pin.button.classList.toggle('is-on', visible);
        pin.button.classList.toggle('is-near', visible && x >= width * 0.3 &&
          x <= width * 0.7 && y >= height * 0.3 && y <= height * 0.7);
        pin.button.disabled = !visible;
        pin.button.setAttribute('aria-hidden', String(!visible));
        if (!visible) pin.button.classList.remove('is-hover');
        if (Number.isFinite(x) && Number.isFinite(y)) {
          pin.button.style.transform = `translate3d(${x + offsetX}px, ${y + offsetY}px, 0) translate(-50%, -50%)`;
          pin.button.style.zIndex = String(Math.round((1 - clamp(projected.z, -1, 1)) * 10000));
        }
      }
    },
    setActive(id) {
      for (const { hotspot, button } of pins) {
        button.classList.toggle('is-active', hotspot.id === id);
        button.setAttribute('aria-pressed', String(hotspot.id === id));
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true; explore.exit(); releasePointers(); hover(null);
      for (const remove of removers) remove();
      window.removeEventListener('keydown', key);
      window.removeEventListener('resize', bounds);
      window.removeEventListener('scroll', bounds, true); observer.disconnect();
      for (const { button } of pins) button.remove();
      tip.remove(); layer.style.pointerEvents = previousLayerEvents;
    },
  };
}
