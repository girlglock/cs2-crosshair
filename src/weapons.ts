//weapons.vdata

import weaponData from "./weapons.json";

export interface WeaponStats {
    id: string;
    type?: string;
    spread: number[];
    inaccuracyStand: number[];
    inaccuracyCrouch: number[];
    inaccuracyMove: number[];
    inaccuracyJump: number[];
    inaccuracyLand: number[];
    inaccuracyFire: number[];
    inaccuracyJumpInitial?: number;
    recoveryTimeStand: number;
    recoveryTimeCrouch: number;
    recoveryTimeStandFinal: number;
    recoveryTimeCrouchFinal: number;
    recoveryTransitionStartBullet: number;
    recoveryTransitionEndBullet: number;
    maxSpeed: number[];
    cycleTime: number | number[];
    fullAuto: boolean;
}

export const WEAPONS = weaponData as unknown as WeaponStats[];

export function weaponLabel(weapon: WeaponStats): string {
    return weapon.id.replace(/^weapon_/, "");
}

const TICK = 1 / 64;
const LN10 = Math.log(10);
const SHOT_FEEDBACK_DELTA = 3;

export interface SimInput {
    crouch: boolean;
    speed: number;
    airborne: boolean;
    firing: boolean;
}

export class WeaponSim {
    penalty = 0;
    inaccuracy = 0;
    shotsFired = 0;

    shotFeedback = 0;

    private accumulator = 0;
    private nextShot = 0;

    weapon: WeaponStats;

    constructor(weapon: WeaponStats) {
        this.weapon = weapon;
        this.reset();
    }

    reset(): void {
        this.penalty = this.baseInaccuracy(false);
        this.inaccuracy = this.penalty;
        this.shotsFired = 0;
        this.shotFeedback = 0;
        this.nextShot = 0;
    }

    get spread(): number {
        return this.weapon.spread[0];
    }

    get cycleTime(): number {
        return Array.isArray(this.weapon.cycleTime) ? this.weapon.cycleTime[0] : this.weapon.cycleTime;
    }

    private baseInaccuracy(crouch: boolean): number {
        return crouch ? this.weapon.inaccuracyCrouch[0] : this.weapon.inaccuracyStand[0];
    }

    private recoveryTime(crouch: boolean): number {
        const weapon = this.weapon;
        const start = crouch ? weapon.recoveryTimeCrouch : weapon.recoveryTimeStand;
        const final = crouch ? weapon.recoveryTimeCrouchFinal : weapon.recoveryTimeStandFinal;

        if (final <= 0) {
            return start;
        }

        const span = weapon.recoveryTransitionEndBullet - weapon.recoveryTransitionStartBullet;
        const t = span <= 0 ? 0 : Math.min(1, Math.max(0, (this.shotsFired - weapon.recoveryTransitionStartBullet) / span));

        return start + (final - start) * t;
    }

    private tick(input: SimInput, now: number): void {
        const base = this.baseInaccuracy(input.crouch);

        if (input.firing && now >= this.nextShot) {
            this.penalty += this.weapon.inaccuracyFire[0];
            this.shotsFired += 1;
            this.nextShot = now + this.cycleTime;
            this.shotFeedback = Math.min(25, this.shotFeedback + SHOT_FEEDBACK_DELTA / 3.5);
        }

        if (!input.firing && now >= this.nextShot) {
            this.shotsFired = 0;
        }

        const decay = Math.exp(-TICK * (LN10 / Math.max(0.001, this.recoveryTime(input.crouch))));

        this.penalty = base + (this.penalty - base) * decay;
        this.shotFeedback = Math.max(0, this.shotFeedback - TICK * 42);

        const maxSpeed = this.weapon.maxSpeed[0];
        const moveScale = Math.min(1, Math.max(0, (input.speed - maxSpeed * 0.34) / (maxSpeed * 0.95 - maxSpeed * 0.34)));

        let inaccuracy = this.penalty + moveScale * this.weapon.inaccuracyMove[0];

        if (input.airborne) {
            inaccuracy += this.weapon.inaccuracyJump[0];
        }

        this.inaccuracy = inaccuracy;
    }

    advance(dt: number, input: SimInput, now: number): void {
        this.accumulator += Math.min(dt, 0.25);

        let tickTime = now - this.accumulator;

        while (this.accumulator >= TICK) {
            this.accumulator -= TICK;
            tickTime += TICK;
            this.tick(input, tickTime);
        }
    }
}

export class PreviewShotFeedback {
    value = 0;
    private timer = 0;

    advance(dt: number): void {
        this.timer -= dt;

        if (this.timer < 0) {
            this.value += 15;
            this.timer = Math.random() * 0.6;
        }

        this.value = Math.min(25, Math.max(0, this.value));
        this.value = this.value <= 0 ? 0 : this.value - dt * 42;
        this.value = Math.max(0, this.value);
    }
}
