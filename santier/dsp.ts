// =================================================================================
// Calcule pentru modulele de șantier: vibrații placă și planeitate.
// Funcții pure, fără dependențe de browser, ca să poată fi testate separat.
// =================================================================================

export interface Sample { t: number; a: number } // t în secunde, a în m/s²

/** Reeșantionează uniform (interpolare liniară) un semnal cu timpi neregulați. */
export function resampleUniform(samples: Sample[], fs: number): number[] {
    if (samples.length < 2) return [];
    const t0 = samples[0].t, t1 = samples[samples.length - 1].t;
    const n = Math.floor((t1 - t0) * fs) + 1;
    const out: number[] = new Array(n);
    let j = 0;
    for (let i = 0; i < n; i++) {
        const t = t0 + i / fs;
        while (j < samples.length - 2 && samples[j + 1].t < t) j++;
        const a = samples[j], b = samples[j + 1];
        const span = b.t - a.t;
        const u = span > 0 ? (t - a.t) / span : 0;
        out[i] = a.a + (b.a - a.a) * Math.min(1, Math.max(0, u));
    }
    return out;
}

/** Rata medie de eșantionare a senzorului, din timpii reali (robustă: mediana pașilor). */
export function estimateSampleRate(samples: Sample[]): number {
    if (samples.length < 3) return 0;
    const dts = [];
    for (let i = 1; i < samples.length; i++) {
        const dt = samples[i].t - samples[i - 1].t;
        if (dt > 0) dts.push(dt);
    }
    dts.sort((x, y) => x - y);
    const med = dts[Math.floor(dts.length / 2)];
    return med > 0 ? 1 / med : 0;
}

/** Elimină media și tendința liniară. */
export function detrend(x: number[]): number[] {
    const n = x.length;
    if (n < 2) return x.slice();
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let i = 0; i < n; i++) { sx += i; sy += x[i]; sxx += i * i; sxy += i * x[i]; }
    const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx);
    const icpt = (sy - slope * sx) / n;
    return x.map((v, i) => v - (icpt + slope * i));
}

/** FFT radix-2 in-place (re, im au lungime putere a lui 2). */
function fft(re: Float64Array, im: Float64Array) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
        let bit = n >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
    }
    for (let len = 2; len <= n; len <<= 1) {
        const ang = -2 * Math.PI / len;
        const wr = Math.cos(ang), wi = Math.sin(ang);
        for (let i = 0; i < n; i += len) {
            let cr = 1, ci = 0;
            for (let k = 0; k < len / 2; k++) {
                const ar = re[i + k], ai = im[i + k];
                const br = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
                const bi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
                re[i + k] = ar + br; im[i + k] = ai + bi;
                re[i + k + len / 2] = ar - br; im[i + k + len / 2] = ai - bi;
                const ncr = cr * wr - ci * wi;
                ci = cr * wi + ci * wr; cr = ncr;
            }
        }
    }
}

export interface Spectrum { freq: number[]; amp: number[] }

/** Spectrul de amplitudine (fereastră Hann, completare cu zero de 4x pentru rezoluție). */
export function amplitudeSpectrum(x: number[], fs: number): Spectrum {
    const n = x.length;
    let size = 1;
    while (size < n * 4) size <<= 1;
    const re = new Float64Array(size), im = new Float64Array(size);
    for (let i = 0; i < n; i++) {
        const w = 0.5 * (1 - Math.cos(2 * Math.PI * i / (n - 1)));
        re[i] = x[i] * w;
    }
    fft(re, im);
    const half = size / 2;
    const freq: number[] = [], amp: number[] = [];
    for (let k = 0; k <= half; k++) {
        freq.push(k * fs / size);
        amp.push(Math.hypot(re[k], im[k]) * 4 / n); // factor 2 (o parte) x 2 (Hann)
    }
    return { freq, amp };
}

export interface PeakResult {
    frequency: number;      // Hz
    amplitude: number;
    dampingRatio: number | null; // ζ din lățimea de bandă la jumătate de putere
    prominence: number;     // vârf / mediana spectrului din bandă (cât de clar e vârful)
}

/** Găsește vârful dominant în banda [fMin, fMax], cu interpolare parabolică. */
export function findPeak(spec: Spectrum, fMin: number, fMax: number): PeakResult | null {
    const { freq, amp } = spec;
    let best = -1;
    const band: number[] = [];
    for (let k = 1; k < freq.length - 1; k++) {
        if (freq[k] < fMin || freq[k] > fMax) continue;
        band.push(amp[k]);
        if (best < 0 || amp[k] > amp[best]) best = k;
    }
    if (best < 0 || amp[best] <= 0) return null;
    const df = freq[1] - freq[0];
    const y0 = amp[best - 1], y1 = amp[best], y2 = amp[best + 1];
    const denom = y0 - 2 * y1 + y2;
    const delta = denom !== 0 ? 0.5 * (y0 - y2) / denom : 0;
    const frequency = freq[best] + delta * df;

    // Jumătate de putere: amplitudine / √2, căutare liniară de o parte și de alta.
    const target = y1 / Math.SQRT2;
    let lo = best, hi = best;
    while (lo > 0 && amp[lo] > target) lo--;
    while (hi < amp.length - 1 && amp[hi] > target) hi++;
    const interp = (i: number, j: number) => {
        const a = amp[i], b = amp[j];
        return b !== a ? freq[i] + (target - a) / (b - a) * (freq[j] - freq[i]) : freq[i];
    };
    let dampingRatio: number | null = null;
    if (lo > 0 && hi < amp.length - 1) {
        const f1 = interp(lo, lo + 1), f2 = interp(hi - 1, hi);
        dampingRatio = (f2 - f1) / (2 * frequency);
    }
    band.sort((a, b) => a - b);
    const median = band[Math.floor(band.length / 2)] || 1e-12;
    return { frequency, amplitude: y1, dampingRatio, prominence: y1 / median };
}

// ---------------------------------------------------------------------------------
// Frecvența teoretică a unei plăci dreptunghiulare (modul 1,1)
// ---------------------------------------------------------------------------------

export type Rezemare = 'simplu' | 'partial' | 'incastrat';

/** Factor aproximativ față de placa simplu rezemată (placă pătrată: 35,99/19,74 ≈ 1,82). */
export const REZEMARE_FACTOR: Record<Rezemare, number> = { simplu: 1.0, partial: 1.4, incastrat: 1.82 };

export interface PlateInput {
    a: number;          // deschidere 1 (m)
    b: number;          // deschidere 2 (m); pentru placă pe o direcție se dă o valoare mare
    h: number;          // grosime (m)
    E: number;          // modul de elasticitate (GPa)
    masaSupl: number;   // masă suplimentară: finisaje + încărcare cvasi-permanentă (kg/m²)
    rezemare: Rezemare;
}

export function plateFrequency(p: PlateInput): number {
    const nu = 0.2, rho = 2500;
    const E = p.E * 1e9;
    const D = E * p.h ** 3 / (12 * (1 - nu * nu));
    const m = rho * p.h + p.masaSupl;
    const fSS = (Math.PI / 2) * (1 / (p.a * p.a) + 1 / (p.b * p.b)) * Math.sqrt(D / m);
    return fSS * REZEMARE_FACTOR[p.rezemare];
}

export interface Verdict { nivel: 'bun' | 'atentie' | 'risc' | 'problema'; text: string }

/** Praguri orientative uzuale pentru planșee de locuințe și birouri (frecvența proprie). */
export function vibrationVerdict(f: number): Verdict {
    if (f >= 8) return { nivel: 'bun', text: 'Peste 8 Hz: de regulă placa nu e resimțită ca „elastică” la mers.' };
    if (f >= 5) return { nivel: 'atentie', text: '5–8 Hz: acceptabil, dar vibrațiile pot fi percepute în încăperi liniștite.' };
    if (f >= 3) return { nivel: 'risc', text: '3–5 Hz: risc de disconfort la mers sau sărit; recomandată o verificare detaliată.' };
    return { nivel: 'problema', text: 'Sub 3 Hz: placa e foarte flexibilă; verificați rigiditatea și rezemarea.' };
}

// ---------------------------------------------------------------------------------
// Planeitate: profil din înclinări citite pe dreptar
// ---------------------------------------------------------------------------------

export interface ProfilePoint { x: number; h: number } // x în m, h în mm

/**
 * Construiește profilul de cote: dreptarul de lungime L (m) e mutat cap la cap,
 * iar la fiecare poziție se citește înclinarea (grade). offset = eroarea senzorului.
 */
export function buildProfile(anglesDeg: number[], L: number, offsetDeg: number): ProfilePoint[] {
    const pts: ProfilePoint[] = [{ x: 0, h: 0 }];
    let h = 0;
    anglesDeg.forEach((ang, i) => {
        const rad = (ang - offsetDeg) * Math.PI / 180;
        h += L * Math.sin(rad) * 1000;
        pts.push({ x: (i + 1) * L, h });
    });
    return pts;
}

/** Calibrare prin întoarcere la 180°: eroarea senzorului e media celor două citiri. */
export function calibrationOffset(read0: number, read180: number): number {
    return (read0 + read180) / 2;
}

/** Abaterea față de dreapta de regresie (elimină panta generală a plăcii). */
export function deviationFromBestFit(pts: ProfilePoint[]): ProfilePoint[] {
    const n = pts.length;
    if (n < 2) return pts.map(p => ({ x: p.x, h: 0 }));
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const p of pts) { sx += p.x; sy += p.h; sxx += p.x * p.x; sxy += p.x * p.h; }
    const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx || 1);
    const icpt = (sy - slope * sx) / n;
    return pts.map(p => ({ x: p.x, h: p.h - (icpt + slope * p.x) }));
}

/** Panta medie a profilului, în mm/m (‰). */
export function averageSlope(pts: ProfilePoint[]): number {
    if (pts.length < 2) return 0;
    const a = pts[0], b = pts[pts.length - 1];
    return (b.h - a.h) / (b.x - a.x || 1);
}

/**
 * Golul maxim sub un dreptar de lungime ruleLen (m) așezat oriunde pe profil:
 * dreptarul se sprijină pe punctele cele mai înalte (anvelopa convexă superioară)
 * din fiecare fereastră.
 */
export function maxGapUnderRule(pts: ProfilePoint[], ruleLen: number): { gap: number; at: number } {
    let worst = { gap: 0, at: 0 };
    const eps = 1e-9;
    for (let s = 0; s < pts.length; s++) {
        const win = pts.filter(p => p.x >= pts[s].x - eps && p.x <= pts[s].x + ruleLen + eps);
        if (win.length < 3) continue;
        const hull: ProfilePoint[] = [];
        for (const p of win) {
            while (hull.length >= 2) {
                const o = hull[hull.length - 2], a = hull[hull.length - 1];
                const cross = (a.x - o.x) * (p.h - o.h) - (a.h - o.h) * (p.x - o.x);
                if (cross >= 0) hull.pop(); else break;
            }
            hull.push(p);
        }
        for (const p of win) {
            for (let k = 0; k < hull.length - 1; k++) {
                const a = hull[k], b = hull[k + 1];
                if (p.x >= a.x - eps && p.x <= b.x + eps) {
                    const hh = b.x !== a.x ? a.h + (b.h - a.h) * (p.x - a.x) / (b.x - a.x) : a.h;
                    const gap = hh - p.h;
                    if (gap > worst.gap) worst = { gap, at: p.x };
                    break;
                }
            }
        }
    }
    return worst;
}
