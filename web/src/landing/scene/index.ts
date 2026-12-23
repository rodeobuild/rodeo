// The 3D drawing behind the landing page's hero and story (player.ts plays it). The hero plays the
// house, then the next project, and so on round, until someone picks a project or Plan | Model |
// Render, or turns the drawing. The story below is the house's: it scrubs through those and its site
// as the page scrolls. The pointer leans the view, and reads out where it is on the plan.

import { Plane, Raycaster, Vector2, Vector3 } from "three";
import { clamp, damp, easeInOut, ramp, reducedMotion } from "../lib.ts";
import type { Mode } from "./kit.ts";
import { createPlayer, mix, type Pose, type ProjectName } from "./player.ts";
import { say } from "../i18n/say.ts";

export async function start(canvas: HTMLCanvasElement): Promise<void> {
  const heroEl = document.querySelector<HTMLElement>(".hero");
  const storyEl = document.querySelector<HTMLElement>(".story");
  const beats = [...document.querySelectorAll<HTMLElement>(".beat")];
  const modesEl = document.getElementById("modes");
  const projectsEl = document.getElementById("projects");
  const hud = document.getElementById("hud");
  const hudX = document.getElementById("hud-x");
  const hudY = document.getElementById("hud-y");
  const hudSnap = document.getElementById("hud-snap");
  const snapMark = document.createElement("div");
  snapMark.className = "snap-mark";
  heroEl?.append(snapMark);

  let width = 1;
  let height = 1;
  let wide = true;
  let fit = 1;
  let userAz = 0;
  let userEl = 0;
  let dragging = false;
  const pointer = new Vector2(0, 0);
  const pointerPx = new Vector2(-1, -1);
  let pointerIn = false;
  /** whether the pose being made is one of the story's, which sits higher in a narrow window */
  let story = false;

  const inHero = (): boolean => scrollY < 80;
  const themeNight = (): boolean => document.documentElement.dataset.theme !== "light";
  const press = (box: HTMLElement | null, key: "mode" | "project", value: string): void => {
    for (const b of box?.querySelectorAll("button") ?? []) b.setAttribute("aria-pressed", String(b.dataset[key] === value));
  };

  /** What the page asks for at this scroll position: the hero's own loop, then the story's beats in turn. */
  const scratch = {} as Pose;
  const want = (hero: Pose): Pose => {
    if (!storyEl || beats.length === 0) return hero;
    const y = scrollY;
    const stops: number[] = [Math.min(innerHeight * 0.12, 120)];
    if (y <= (stops[0] ?? 0)) return hero;
    const poses: Pose[] = [hero];
    story = true;
    for (const beat of beats) {
      // the place where the beat's words sit in the middle of a wide window, or low in a narrow one, under the drawing
      const card = beat.querySelector<HTMLElement>(".beat-card") ?? beat;
      const top = card.getBoundingClientRect().top + y;
      stops.push(top + card.offsetHeight / 2 - innerHeight * (wide ? 0.5 : 0.74));
      poses.push(player.pose((beat.dataset.beat as Mode | undefined) ?? "render"));
    }
    story = false;
    // the story is the house's, whichever project the hero was on
    if (y > innerHeight * 0.3) player.goTo("house");
    for (let i = 0; i < stops.length - 1; i++) {
      const a = stops[i] ?? 0;
      const b = stops[i + 1] ?? 0;
      if (y < b) return mix(poses[i] ?? hero, poses[i + 1] ?? hero, easeInOut(ramp((y - a) / (b - a), 0.14, 0.86)), scratch);
    }
    return poses[poses.length - 1] ?? hero;
  };

  const player = createPlayer(
    canvas,
    {
      small: () => !wide,
      place: (mode, project, folding) => ({
        sx: wide ? (mode === "site" ? 0.2 : 0.235) : 0,
        sy: wide ? (mode === "plan" ? 0 : 0.03) : story || (folding && !inHero()) ? -0.19 : 0.25,
        back: fit * (wide ? 1 : project.back),
        zoom: 1,
      }),
      visible: () => !storyEl || scrollY < storyEl.offsetTop + storyEl.offsetHeight + innerHeight * 0.2,
      rolling: inHero,
      want,
      turn: (dt, rise) => {
        if (!dragging) {
          userAz = damp(userAz, 0, 0.9, dt);
          userEl = damp(userEl, 0, 0.9, dt);
        }
        const lean = reducedMotion || !pointerIn ? 0 : rise;
        return [userAz - pointer.x * 0.035 * lean, userEl + pointer.y * 0.02 * lean];
      },
      onMode: (mode) => press(modesEl, "mode", mode),
      onProject: (name) => press(projectsEl, "project", name),
      after: () => readout(),
    },
    "house",
    themeNight(),
  );

  modesEl?.addEventListener("click", (e) => {
    const mode = (e.target as HTMLElement).closest("button")?.dataset.mode as Mode | undefined;
    if (!mode) return;
    player.stop();
    player.setMode(mode);
  });
  projectsEl?.addEventListener("click", (e) => {
    const button = (e.target as HTMLElement).closest("button");
    const name = button?.dataset.project as ProjectName | undefined;
    if (!name) return;
    player.stop();
    // the one on show, picked again, is played again
    if (button?.getAttribute("aria-pressed") === "true") player.replay();
    player.goTo(name);
  });

  // ---- size ----
  const resize = (): void => {
    width = canvas.clientWidth || innerWidth;
    height = canvas.clientHeight || innerHeight;
    wide = width > 820;
    const aspect = width / height;
    fit = wide ? clamp(1.62 / aspect, 0.92, 1.5) : clamp(1.05 / aspect, 1.3, 2.4);
    player.resize(width, height);
  };
  resize();
  addEventListener("resize", resize);

  // ---- the pointer: it leans the view, drags it round, and reads out where it is on the plan ----
  addEventListener(
    "pointermove",
    (e) => {
      pointer.set((e.clientX / innerWidth) * 2 - 1, (e.clientY / innerHeight) * 2 - 1);
      pointerPx.set(e.clientX, e.clientY);
      pointerIn = e.pointerType === "mouse";
      if (dragging) {
        userAz = clamp(userAz - e.movementX * 0.0042, -1.3, 1.3);
        userEl = clamp(userEl + e.movementY * 0.003, -0.16, 0.3);
      }
    },
    { passive: true },
  );
  const main = document.querySelector("main");
  main?.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse" || e.button !== 0) return;
    const el = e.target as Element;
    if (!el.closest(".hero, .story") || el.closest("a, button, .hero-copy, .beat-card, .modes")) return;
    dragging = true;
    player.stop();
    document.documentElement.classList.add("orbiting");
    e.preventDefault();
  });
  addEventListener("pointerup", () => {
    dragging = false;
    document.documentElement.classList.remove("orbiting");
  });
  document.addEventListener("rodeo:theme", () => {
    player.setNight(themeNight());
  });

  const raycaster = new Raycaster();
  const groundPlane = new Plane(new Vector3(0, 1, 0), 0);
  const hit = new Vector3();
  const projected = new Vector3();
  const thousands = (mm: number): string => Math.round(mm).toLocaleString("en-US").replace(/,/g, " ");

  const readout = (): void => {
    const show = pointerIn && wide && scrollY < innerHeight * 0.5 && !dragging;
    hud?.classList.toggle("on", show);
    if (!show) {
      snapMark.classList.remove("on");
      return;
    }
    const { project, cur, camera } = player;
    // the pointer's place in the camera's (shifted) picture
    const sx = cur.sx * 2;
    const sy = cur.sy * 2;
    raycaster.setFromCamera(new Vector2(pointer.x - sx, -(pointer.y - sy)), camera);
    if (!raycaster.ray.intersectPlane(groundPlane, hit)) return;
    let snapped: Vector3 | null = null;
    let best = 13;
    for (const corner of project.plan.corners) {
      projected.copy(corner).project(camera);
      const px = ((projected.x + sx + 1) / 2) * width;
      const py = ((-projected.y + sy + 1) / 2) * height;
      const d = Math.hypot(px - pointerPx.x, py - pointerPx.y);
      if (d < best) {
        best = d;
        snapped = corner;
        snapMark.style.transform = `translate(${px}px, ${py}px)`;
      }
    }
    const at = snapped ?? hit;
    if (hudX) hudX.textContent = thousands(at.x * project.mm);
    if (hudY) hudY.textContent = thousands(-at.z * project.mm);
    if (hudSnap) hudSnap.textContent = snapped ? say(project.snap) : "";
    snapMark.classList.toggle("on", snapped !== null);
  };

  addEventListener(
    "scroll",
    () => {
      // the opening is the visitor's to skip: scrolling ends it
      if (player.opening() && scrollY > 60) player.setMode("render");
      player.wake();
    },
    { passive: true },
  );
  await player.begin();
}
