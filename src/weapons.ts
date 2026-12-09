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
    recoilAngle?: number[];
    recoilAngleVariance?: number[];
    recoilMagnitude?: number[];
    recoilMagnitudeVariance?: number[];
    recoilSeed?: number;
}

export const WEAPONS = weaponData as unknown as WeaponStats[];

export function weaponLabel(weapon: WeaponStats): string {
    return weapon.id.replace(/^weapon_/, "");
}

const TICK = 1 / 64;
const LN10 = Math.log(10);
const SHOT_FEEDBACK_DELTA = 3;

const RECOIL_TABLE_SIZE = 64;
const RECOIL_VARIANCE = 0.55; //weapon_recoil_variance
const RECOIL_SUPPRESSION_SHOTS = 4; //weapon_recoil_suppression_shots
const RECOIL_SUPPRESSION_FACTOR = 0.75; //weapon_recoil_suppression_factor
const RECOIL_DECAY_EXP = 8; //weapon_recoil_decay2_exp
const RECOIL_DECAY_LIN = 18; //weapon_recoil_decay2_lin
const RECOIL_VEL_DECAY = 4.5; //weapon_recoil_vel_decay
const RECOIL_SCALE = 2; //weapon_recoil_scale
const RECOIL_INDEX_DECAY = 2; //weapon_recoil_decay_coefficient
const VIEW_RECOIL_TRACKING = 0.45; //view_recoil_tracking

const float = Math.fround;

//vstdlib CUniformRandomStream
class UniformRandomStream {
    private idum = 0;
    private iy = 0;
    private readonly iv = new Array<number>(32).fill(0);

    setSeed(seed: number): void {
        this.idum = seed < 0 ? seed : -seed;
        this.iy = 0;
    }

    private next(): number {
        const ia = 16807;
        const im = 2147483647;
        const iq = 127773;
        const ir = 2836;
        const ntab = 32;
        const ndiv = 1 + Math.trunc((im - 1) / ntab);

        if (this.idum <= 0 || !this.iy) {
            this.idum = -this.idum < 1 ? 1 : -this.idum;

            for (let j = ntab + 7; j >= 0; j--) {
                const k = Math.trunc(this.idum / iq);

                this.idum = ia * (this.idum - k * iq) - ir * k;

                if (this.idum < 0) {
                    this.idum += im;
                }

                if (j < ntab) {
                    this.iv[j] = this.idum;
                }
            }

            this.iy = this.iv[0];
        }

        const k = Math.trunc(this.idum / iq);

        this.idum = ia * (this.idum - k * iq) - ir * k;

        if (this.idum < 0) {
            this.idum += im;
        }

        const j = Math.trunc(this.iy / ndiv);

        this.iy = this.iv[j];
        this.iv[j] = this.idum;

        return this.iy;
    }

    randomFloat(low: number, high: number): number {
        let fl = float((1 / 2147483647) * this.next());

        if (fl > 1 - 1.2e-7) {
            fl = float(1 - 1.2e-7);
        }

        return float(float(fl * float(high - low)) + low);
    }
}

const lerp = (t: number, from: number, to: number) => float(from + float(float(to - from) * t));

export interface RecoilStep {
    angle: number;
    magnitude: number;
}

const recoilTables = new Map<string, RecoilStep[]>();

//WeaponRecoilData::GenerateRecoilTable
export function recoilTable(weapon: WeaponStats): RecoilStep[] {
    const cached = recoilTables.get(weapon.id);

    if (cached) {
        return cached;
    }

    const random = new UniformRandomStream();
    const baseAngle = weapon.recoilAngle?.[0] ?? 0;
    const angleVariance = weapon.recoilAngleVariance?.[0] ?? 0;
    const baseMagnitude = weapon.recoilMagnitude?.[0] ?? 0;
    const magnitudeVariance = weapon.recoilMagnitudeVariance?.[0] ?? 0;
    const table: RecoilStep[] = [];

    let angle = 0;
    let magnitude = 0;

    random.setSeed(weapon.recoilSeed ?? 0);

    for (let i = 0; i < RECOIL_TABLE_SIZE; i++) {
        const newAngle = float(baseAngle + random.randomFloat(-angleVariance, angleVariance));
        const newMagnitude = float(baseMagnitude + random.randomFloat(-magnitudeVariance, magnitudeVariance));

        if (weapon.fullAuto && i > 0) {
            angle = lerp(RECOIL_VARIANCE, angle, newAngle);
            magnitude = lerp(RECOIL_VARIANCE, magnitude, newMagnitude);
        } else {
            angle = newAngle;
            magnitude = newMagnitude;
        }

        if (weapon.fullAuto && i < RECOIL_SUPPRESSION_SHOTS) {
            magnitude = float(magnitude * lerp(i / RECOIL_SUPPRESSION_SHOTS, RECOIL_SUPPRESSION_FACTOR, 1));
        }

        table.push({ angle, magnitude });
    }

    recoilTables.set(weapon.id, table);

    return table;
}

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

    //m_aimPunchAngle / m_aimPunchAngleVel in deg
    punchPitch = 0;
    punchYaw = 0;
    punchPitchVel = 0;
    punchYawVel = 0;

    //m_flRecoilIndex
    recoilIndex = 0;

    private accumulator = 0;
    private nextShot = 0;
    private lastShot = -Infinity;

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
        this.lastShot = -Infinity;
        this.punchPitch = 0;
        this.punchYaw = 0;
        this.punchPitchVel = 0;
        this.punchYawVel = 0;
        this.recoilIndex = 0;
    }

    get recoilPitch(): number {
        return this.punchPitch * RECOIL_SCALE * (1 - VIEW_RECOIL_TRACKING);
    }

    get recoilYaw(): number {
        return this.punchYaw * RECOIL_SCALE * (1 - VIEW_RECOIL_TRACKING);
    }

    //CCSPlayer::KickBack
    private kickBack(): void {
        const table = recoilTable(this.weapon);
        const step = table[Math.floor(this.recoilIndex) % table.length];
        const radians = (step.angle * Math.PI) / 180;

        this.punchYawVel += -Math.sin(radians) * step.magnitude;
        this.punchPitchVel += -Math.cos(radians) * step.magnitude;
        this.recoilIndex += 1;
    }

    //CCSGameMovement::DecayAimPunchAngle
    private decayPunch(): void {
        const exponential = Math.exp(-RECOIL_DECAY_EXP * TICK);

        this.punchPitch *= exponential;
        this.punchYaw *= exponential;

        const length = Math.hypot(this.punchPitch, this.punchYaw);
        const linear = RECOIL_DECAY_LIN * TICK;

        if (length > linear) {
            const scale = 1 - linear / length;

            this.punchPitch *= scale;
            this.punchYaw *= scale;
        } else {
            this.punchPitch = 0;
            this.punchYaw = 0;
        }

        this.punchPitch += this.punchPitchVel * TICK * 0.5;
        this.punchYaw += this.punchYawVel * TICK * 0.5;

        const velocityDecay = Math.exp(-TICK * RECOIL_VEL_DECAY);

        this.punchPitchVel *= velocityDecay;
        this.punchYawVel *= velocityDecay;

        this.punchPitch += this.punchPitchVel * TICK * 0.5;
        this.punchYaw += this.punchYawVel * TICK * 0.5;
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
        const t = span <= 0 ? 0 : Math.min(1, Math.max(0, (Math.floor(this.recoilIndex) - weapon.recoveryTransitionStartBullet) / span));

        return start + (final - start) * t;
    }

    private tick(input: SimInput, now: number): void {
        const base = this.baseInaccuracy(input.crouch);

        if (input.firing && now >= this.nextShot) {
            this.penalty += this.weapon.inaccuracyFire[0];
            this.shotsFired += 1;
            this.nextShot = now + this.cycleTime;
            this.lastShot = now;
            this.shotFeedback = Math.min(25, this.shotFeedback + SHOT_FEEDBACK_DELTA / 3.5);
            this.kickBack();
        }

        if (!input.firing && now >= this.nextShot) {
            this.shotsFired = 0;
        }

        this.decayPunch();

        //CWeaponCSBase::UpdateAccuracyPenalty
        if (now > this.lastShot + this.cycleTime + TICK) {
            this.recoilIndex *= Math.exp(-TICK * LN10 * RECOIL_INDEX_DECAY);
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
