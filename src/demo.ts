import { type WeaponStats, WeaponSim } from "./weapons.ts";

const WALK_FRACTION = 0.52;
const SPEED_RAMP = 0.2;
const SPRAY_SHOTS = 30;
const SPRAY_TIME = 3.5;
const TRIGGER_RELEASE = 0.05;

type Step =
    | { kind: "move"; label: string; duration: number; fraction: number }
    | { kind: "stop"; label: string; duration: number }
    | { kind: "shoot"; label: string; shots: number; after: number };

const STEPS: Step[] = [
    { kind: "move", label: "Walking", duration: 2, fraction: WALK_FRACTION },
    { kind: "stop", label: "Full Stop", duration: 1 },
    { kind: "move", label: "Running", duration: 2, fraction: 1 },
    { kind: "stop", label: "Full Stop", duration: 1 },
    { kind: "shoot", label: "Single Shot", shots: 1, after: 1.2 },
    { kind: "shoot", label: "3 Round Burst", shots: 3, after: 1.2 },
    { kind: "shoot", label: "Spray", shots: SPRAY_SHOTS, after: 1.5 },
];

export interface DemoInput {
    speed: number;
    firing: boolean;
    label: string;
}

interface Segment {
    start: number;
    end: number;
    step: Step;
    holdTime: number;
}

const TICK_RATE = 64;

function shotInterval(weapon: WeaponStats): number {
    const cycle = Array.isArray(weapon.cycleTime) ? weapon.cycleTime[0] : weapon.cycleTime;

    return Math.ceil(cycle * TICK_RATE - 1e-6) / TICK_RATE;
}

function segments(weapon: WeaponStats): Segment[] {
    const list: Segment[] = [];

    let start = 0;

    for (const step of STEPS) {
        const cycle = shotInterval(weapon);
        const shots = step.kind === "shoot" ? Math.min(step.shots, Math.floor(SPRAY_TIME / cycle) + 1) : 0;
        const holdTime = shots > 0 ? (shots - 1) * cycle + Math.min(TRIGGER_RELEASE, cycle / 2) : 0;
        const duration = step.kind === "shoot" ? holdTime + Math.max(step.after, cycle) : step.duration;

        list.push({ start, end: start + duration, step, holdTime });
        start += duration;
    }

    return list;
}

export function demoLength(weapon: WeaponStats): number {
    const list = segments(weapon);

    return list[list.length - 1].end;
}

//walking, stop, running, stop, 1s, stop, 3s, stop, spray, stop
export function demoInput(weapon: WeaponStats, time: number): DemoInput {
    const list = segments(weapon);
    const local = time % list[list.length - 1].end;
    const segment = list.find((entry) => local < entry.end) ?? list[0];
    const step = segment.step;
    const elapsed = local - segment.start;
    const maxSpeed = weapon.maxSpeed[0];

    if (step.kind === "move") {
        const rampUp = Math.min(1, elapsed / SPEED_RAMP);

        return { speed: maxSpeed * step.fraction * rampUp, firing: false, label: step.label };
    }

    if (step.kind === "stop") {
        const previous = list[list.indexOf(segment) - 1]?.step;
        const fraction = previous?.kind === "move" ? previous.fraction : 0;
        const rampDown = Math.max(0, 1 - elapsed / SPEED_RAMP);

        return { speed: maxSpeed * fraction * rampDown, firing: false, label: step.label };
    }

    return { speed: 0, firing: elapsed < segment.holdTime, label: step.label };
}

export interface DemoFrame {
    time: number;
    speed: number;
    sim: WeaponSim;
}

export function* demoFrames(weapon: WeaponStats, fps: number, crouch: boolean, airborne: boolean): Generator<DemoFrame> {
    const sim = new WeaponSim(weapon);
    const length = demoLength(weapon);
    const frameTime = 1 / fps;

    for (let time = 0; time < length; time += frameTime) {
        const input = demoInput(weapon, time);

        sim.advance(frameTime, { crouch, speed: input.speed, airborne, firing: input.firing }, time);

        yield { time, speed: input.speed, sim };
    }
}
