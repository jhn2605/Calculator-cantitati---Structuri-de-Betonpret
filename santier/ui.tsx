import React, { useRef, useState } from 'react';

export const Card: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className = '' }) => (
    <div className={`bg-white shadow-lg rounded-xl p-6 border border-slate-200 ${className}`}>{children}</div>
);

export const Title: React.FC<{ children: React.ReactNode; subtitle?: React.ReactNode }> = ({ children, subtitle }) => (
    <div className="mb-5">
        <h2 className="text-xl font-bold text-slate-800">{children}</h2>
        {subtitle && <p className="text-sm text-slate-500 mt-1">{subtitle}</p>}
    </div>
);

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost';
export const Btn: React.FC<{ children: React.ReactNode; onClick?: () => void; disabled?: boolean; variant?: Variant; className?: string }> =
    ({ children, onClick, disabled, variant = 'primary', className = '' }) => {
        const colors: Record<Variant, string> = {
            primary: 'bg-blue-600 hover:bg-blue-700 text-white',
            secondary: 'bg-slate-200 hover:bg-slate-300 text-slate-800',
            danger: 'bg-red-600 hover:bg-red-700 text-white',
            ghost: 'bg-transparent hover:bg-slate-100 text-slate-600',
        };
        return (
            <button onClick={onClick} disabled={disabled}
                className={`px-4 py-2 rounded-lg font-semibold transition flex items-center justify-center gap-2 ${colors[variant]} ${disabled ? 'opacity-50 cursor-not-allowed' : ''} ${className}`}>
                {children}
            </button>
        );
    };

export const Num: React.FC<{ label: string; value: number; onChange: (v: number) => void; step?: number; min?: number; unit?: string }> =
    ({ label, value, onChange, step = 0.01, min, unit }) => (
        <label className="block">
            <span className="block text-sm font-medium text-slate-600 mb-1">{label}{unit ? ` (${unit})` : ''}</span>
            <input type="number" inputMode="decimal" value={Number.isFinite(value) ? value : ''} step={step} min={min}
                onChange={e => onChange(parseFloat(e.target.value))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-blue-500 focus:border-blue-500" />
        </label>
    );

const STATUS = {
    bun: { cls: 'bg-green-50 border-green-300 text-green-900', icon: '✔', label: 'Bun' },
    atentie: { cls: 'bg-amber-50 border-amber-300 text-amber-900', icon: '!', label: 'Atenție' },
    risc: { cls: 'bg-orange-50 border-orange-400 text-orange-900', icon: '▲', label: 'Risc' },
    problema: { cls: 'bg-red-50 border-red-400 text-red-900', icon: '✖', label: 'Problemă' },
} as const;
export type StatusLevel = keyof typeof STATUS;

/** Mesaj de stare: culoarea e însoțită mereu de pictogramă și etichetă. */
export const Status: React.FC<{ level: StatusLevel; children: React.ReactNode }> = ({ level, children }) => {
    const s = STATUS[level];
    return (
        <div className={`border rounded-lg p-3 flex gap-3 items-start ${s.cls}`}>
            <span aria-hidden className="font-bold w-5 text-center">{s.icon}</span>
            <div><span className="font-bold">{s.label}: </span>{children}</div>
        </div>
    );
};

export const Note: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <p className="text-xs text-slate-500 leading-relaxed">{children}</p>
);

// ---------------------------------------------------------------------------------
// Grafic linie (o singură serie), cu linie de urmărire + tooltip și vizualizare tabel
// ---------------------------------------------------------------------------------

export interface RefLine { y?: number; x?: number; label: string }

interface LineChartProps {
    xs: number[];
    ys: number[];
    xLabel: string;
    yLabel: string;
    fmtX?: (v: number) => string;
    fmtY?: (v: number) => string;
    refLines?: RefLine[];
    markers?: boolean;
    height?: number;
    ariaLabel: string;
    tableMax?: number;
}

function niceTicks(min: number, max: number, count = 5): number[] {
    if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
    if (min === max) { min -= 1; max += 1; }
    const raw = (max - min) / count;
    const pow = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map(m => m * pow).find(s => s >= raw) || raw;
    const out: number[] = [];
    for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-6; v += step) out.push(+v.toPrecision(10));
    return out;
}

export const LineChart: React.FC<LineChartProps> = ({ xs, ys, xLabel, yLabel, fmtX = v => v.toFixed(1), fmtY = v => v.toFixed(2), refLines = [], markers = false, height = 220, ariaLabel, tableMax = 60 }) => {
    const svgRef = useRef<SVGSVGElement>(null);
    const [hover, setHover] = useState<number | null>(null);
    const [showTable, setShowTable] = useState(false);
    if (xs.length < 2) return null;

    const W = 640, H = height, m = { l: 52, r: 16, t: 12, b: 36 };
    const xmin = Math.min(...xs), xmax = Math.max(...xs);
    const refYs = refLines.filter(r => r.y !== undefined).map(r => r.y as number);
    let ymin = Math.min(...ys, ...refYs), ymax = Math.max(...ys, ...refYs);
    if (ymin === ymax) { ymin -= 1; ymax += 1; }
    const pad = (ymax - ymin) * 0.08; ymin -= pad; ymax += pad;
    const sx = (v: number) => m.l + (v - xmin) / (xmax - xmin || 1) * (W - m.l - m.r);
    const sy = (v: number) => H - m.b - (v - ymin) / (ymax - ymin) * (H - m.t - m.b);
    const d = xs.map((x, i) => `${i ? 'L' : 'M'}${sx(x).toFixed(1)},${sy(ys[i]).toFixed(1)}`).join('');

    const onMove = (e: React.PointerEvent) => {
        const svg = svgRef.current; if (!svg) return;
        const r = svg.getBoundingClientRect();
        const px = (e.clientX - r.left) / r.width * W;
        let best = 0, bd = Infinity;
        xs.forEach((x, i) => { const dd = Math.abs(sx(x) - px); if (dd < bd) { bd = dd; best = i; } });
        setHover(best);
    };

    const hx = hover !== null ? sx(xs[hover]) : 0, hy = hover !== null ? sy(ys[hover]) : 0;
    const tipW = 150, tipX = hx + tipW + 12 > W ? hx - tipW - 8 : hx + 8;
    const step = Math.max(1, Math.ceil(xs.length / tableMax));

    return (
        <div>
            <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="w-full h-auto select-none touch-none" role="img" aria-label={ariaLabel}
                onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)}>
                {niceTicks(ymin, ymax).map(t => (
                    <g key={`y${t}`}>
                        <line x1={m.l} x2={W - m.r} y1={sy(t)} y2={sy(t)} stroke="#e5e7eb" strokeWidth={1} />
                        <text x={m.l - 6} y={sy(t) + 4} textAnchor="end" fontSize={11} fill="#666">{fmtY(t)}</text>
                    </g>
                ))}
                {niceTicks(xmin, xmax, 6).map(t => (
                    <text key={`x${t}`} x={sx(t)} y={H - m.b + 16} textAnchor="middle" fontSize={11} fill="#666">{fmtX(t)}</text>
                ))}
                <text x={(m.l + W - m.r) / 2} y={H - 4} textAnchor="middle" fontSize={11} fill="#666">{xLabel}</text>
                <text x={12} y={(m.t + H - m.b) / 2} textAnchor="middle" fontSize={11} fill="#666" transform={`rotate(-90 12 ${(m.t + H - m.b) / 2})`}>{yLabel}</text>
                {refLines.map((r, i) => r.y !== undefined ? (
                    <g key={`r${i}`}>
                        <line x1={m.l} x2={W - m.r} y1={sy(r.y)} y2={sy(r.y)} stroke="#9ca3af" strokeDasharray="4 4" strokeWidth={1} />
                        <text x={W - m.r - 4} y={sy(r.y) - 4} textAnchor="end" fontSize={10} fill="#666">{r.label}</text>
                    </g>
                ) : r.x !== undefined && r.x >= xmin && r.x <= xmax ? (
                    <g key={`r${i}`}>
                        <line x1={sx(r.x)} x2={sx(r.x)} y1={m.t} y2={H - m.b} stroke="#9ca3af" strokeDasharray="4 4" strokeWidth={1} />
                        <text x={sx(r.x) + 4} y={m.t + 10 + i * 13} fontSize={10} fill="#666">{r.label}</text>
                    </g>
                ) : null)}
                <path d={d} fill="none" stroke="#257de0" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                {markers && xs.map((x, i) => (
                    <circle key={i} cx={sx(x)} cy={sy(ys[i])} r={4} fill="#257de0" stroke="#fff" strokeWidth={2} />
                ))}
                {hover !== null && (
                    <g pointerEvents="none">
                        <line x1={hx} x2={hx} y1={m.t} y2={H - m.b} stroke="#666" strokeWidth={1} />
                        <circle cx={hx} cy={hy} r={5} fill="#257de0" stroke="#fff" strokeWidth={2} />
                        <rect x={tipX} y={m.t} width={tipW} height={40} rx={6} fill="#fff" stroke="#d1d5db" />
                        <text x={tipX + 8} y={m.t + 16} fontSize={11} fill="#666">{xLabel}: {fmtX(xs[hover])}</text>
                        <text x={tipX + 8} y={m.t + 32} fontSize={12} fontWeight={600} fill="#191919">{fmtY(ys[hover])} {yLabel.replace(/^.*\(/, '(')}</text>
                    </g>
                )}
            </svg>
            <button className="text-xs text-blue-600 hover:underline mt-1" onClick={() => setShowTable(s => !s)}>
                {showTable ? 'Ascunde tabelul' : 'Arată valorile în tabel'}
            </button>
            {showTable && (
                <div className="max-h-48 overflow-auto mt-2 border rounded">
                    <table className="w-full text-xs">
                        <thead className="bg-slate-50 sticky top-0"><tr><th className="p-1 text-left">{xLabel}</th><th className="p-1 text-right">{yLabel}</th></tr></thead>
                        <tbody>
                            {xs.map((x, i) => i % step === 0 ? (
                                <tr key={i} className="border-t"><td className="p-1">{fmtX(x)}</td><td className="p-1 text-right">{fmtY(ys[i])}</td></tr>
                            ) : null)}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
};

/** Citește un fișier imagine ca base64 (fără prefixul data:). */
export function fileToBase64(file: File): Promise<{ data: string; mimeType: string; url: string }> {
    return new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => {
            const url = String(r.result);
            resolve({ data: url.split(',')[1], mimeType: file.type || 'image/jpeg', url });
        };
        r.onerror = () => reject(r.error);
        r.readAsDataURL(file);
    });
}
