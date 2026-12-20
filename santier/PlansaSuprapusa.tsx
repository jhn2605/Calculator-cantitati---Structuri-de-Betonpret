import React, { useEffect, useRef, useState } from 'react';
import { Card, Title, Btn, Status, Note } from './ui';

type Fundal = 'alb' | 'negru';
interface Transf { x: number; y: number; s: number; r: number }
const INITIAL: Transf = { x: 0, y: 0, s: 1, r: 0 };

export const PlansaSuprapusa: React.FC = () => {
    const containerRef = useRef<HTMLDivElement>(null);
    const videoRef = useRef<HTMLVideoElement>(null);
    const imgRef = useRef<HTMLImageElement>(null);
    const streamRef = useRef<MediaStream | null>(null);

    const [camera, setCamera] = useState(false);
    const [pozaFundal, setPozaFundal] = useState<string | null>(null);
    const [plansa, setPlansa] = useState<string | null>(null);
    const [fundal, setFundal] = useState<Fundal>('alb');
    const [opacitate, setOpacitate] = useState(0.7);
    const [t, setT] = useState<Transf>(INITIAL);
    const [blocat, setBlocat] = useState(false);
    const [inghetat, setInghetat] = useState(false);
    const [eroare, setEroare] = useState('');

    const opresteCamera = () => { streamRef.current?.getTracks().forEach(tr => tr.stop()); streamRef.current = null; setCamera(false); };
    useEffect(() => opresteCamera, []);

    const pornesteCamera = async () => {
        setEroare('');
        if (!navigator.mediaDevices?.getUserMedia) { setEroare('Camera nu e accesibilă din acest browser (necesită HTTPS). Puteți folosi o fotografie.'); return; }
        try {
            const st = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 } }, audio: false });
            streamRef.current = st;
            setPozaFundal(null); setCamera(true); setInghetat(false);
            requestAnimationFrame(() => { if (videoRef.current) { videoRef.current.srcObject = st; videoRef.current.play(); } });
        } catch { setEroare('Accesul la cameră a fost refuzat sau camera e folosită de altă aplicație.'); }
    };

    const citesteFisier = (f: File | undefined, cb: (url: string) => void) => {
        if (!f) return;
        if (f.type === 'application/pdf') { setEroare('PDF-ul nu poate fi suprapus direct. Exportați planșa ca imagine PNG/JPG (din AutoCAD: Plot → PNG, sau o captură de ecran).'); return; }
        const r = new FileReader(); r.onload = () => cb(String(r.result)); r.readAsDataURL(f);
    };

    const inghet = () => {
        const v = videoRef.current; if (!v) return;
        if (inghetat) { v.play(); setInghetat(false); } else { v.pause(); setInghetat(true); }
    };

    // --- gesturi: un deget mută, două degete scalează și rotesc
    const pointeri = useRef(new Map<number, { x: number; y: number }>());
    const onDown = (e: React.PointerEvent) => {
        if (blocat || !plansa) return;
        (e.target as Element).setPointerCapture(e.pointerId);
        pointeri.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    };
    const onMove = (e: React.PointerEvent) => {
        const p = pointeri.current;
        if (!p.has(e.pointerId)) return;
        const prev = new Map(p);
        p.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (p.size === 1) {
            const a = prev.get(e.pointerId)!;
            setT(o => ({ ...o, x: o.x + e.clientX - a.x, y: o.y + e.clientY - a.y }));
        } else if (p.size === 2) {
            const ids = [...p.keys()];
            const [a0, b0] = ids.map(i => prev.get(i)!), [a1, b1] = ids.map(i => p.get(i)!);
            const d0 = Math.hypot(b0.x - a0.x, b0.y - a0.y), d1 = Math.hypot(b1.x - a1.x, b1.y - a1.y);
            const g0 = Math.atan2(b0.y - a0.y, b0.x - a0.x), g1 = Math.atan2(b1.y - a1.y, b1.x - a1.x);
            const mx = (a1.x + b1.x - a0.x - b0.x) / 2, my = (a1.y + b1.y - a0.y - b0.y) / 2;
            setT(o => ({ x: o.x + mx, y: o.y + my, s: Math.max(0.05, o.s * (d0 ? d1 / d0 : 1)), r: o.r + (g1 - g0) * 180 / Math.PI }));
        }
    };
    const onUp = (e: React.PointerEvent) => { pointeri.current.delete(e.pointerId); };
    const onWheel = (e: React.WheelEvent) => {
        if (blocat || !plansa) return;
        setT(o => ({ ...o, s: Math.max(0.05, o.s * (e.deltaY < 0 ? 1.05 : 1 / 1.05)) }));
    };

    /** Salvează imaginea compusă (cameră + planșă), pentru dosarul de recepție. */
    const salveaza = () => {
        const c = containerRef.current, img = imgRef.current;
        if (!c || !img) return;
        const v = videoRef.current;
        const src: CanvasImageSource | null = camera && v ? v : (c.querySelector('img[data-fundal]') as HTMLImageElement | null);
        if (!src) return;
        const srcW = camera && v ? v.videoWidth : (src as HTMLImageElement).naturalWidth;
        const srcH = camera && v ? v.videoHeight : (src as HTMLImageElement).naturalHeight;
        const Wc = c.clientWidth, k = srcW / Wc;
        const canvas = document.createElement('canvas');
        canvas.width = srcW; canvas.height = srcH;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(src, 0, 0, srcW, srcH);
        ctx.globalAlpha = opacitate;
        ctx.globalCompositeOperation = fundal === 'alb' ? 'multiply' : 'screen';
        const w = Wc * 0.8 * t.s * k, h = w * img.naturalHeight / img.naturalWidth;
        ctx.translate((Wc / 2 + t.x) * k, (c.clientHeight / 2 + t.y) * k);
        ctx.rotate(t.r * Math.PI / 180);
        ctx.drawImage(img, -w / 2, -h / 2, w, h);
        const a = document.createElement('a');
        a.download = `suprapunere-plansa-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.png`;
        a.href = canvas.toDataURL('image/png');
        a.click();
    };

    const areFundal = camera || !!pozaFundal;

    return (
        <Card>
            <Title subtitle="Planșa de armare apare peste imaginea camerei. O aliniați cu degetele pe cofraj și vedeți imediat ce diferă.">
                Planșa suprapusă peste realitate
            </Title>
            <div className="space-y-4">
                <div className="flex flex-wrap gap-3">
                    {!camera ? <Btn onClick={pornesteCamera}>Pornește camera</Btn> : <Btn variant="secondary" onClick={opresteCamera}>Oprește camera</Btn>}
                    <label className="px-4 py-2 rounded-lg font-semibold bg-slate-200 hover:bg-slate-300 text-slate-800 cursor-pointer">
                        Fundal din fotografie
                        <input type="file" accept="image/*" className="hidden" onChange={e => citesteFisier(e.target.files?.[0], url => { opresteCamera(); setPozaFundal(url); })} />
                    </label>
                    <label className="px-4 py-2 rounded-lg font-semibold bg-blue-600 hover:bg-blue-700 text-white cursor-pointer">
                        {plansa ? 'Altă planșă' : 'Încarcă planșa (PNG/JPG)'}
                        <input type="file" accept="image/*,application/pdf" className="hidden" onChange={e => citesteFisier(e.target.files?.[0], url => { setPlansa(url); setT(INITIAL); setEroare(''); })} />
                    </label>
                </div>
                {eroare && <Status level="atentie">{eroare}</Status>}

                <div ref={containerRef}
                    className="relative w-full bg-slate-900 rounded-xl overflow-hidden touch-none select-none"
                    style={{ aspectRatio: areFundal ? undefined : '4 / 3', minHeight: areFundal ? undefined : 240 }}
                    onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onWheel={onWheel}>
                    {camera && <video ref={videoRef} playsInline muted className="w-full h-auto block" />}
                    {!camera && pozaFundal && <img data-fundal src={pozaFundal} alt="Fotografia cofrajului" className="w-full h-auto block" draggable={false} />}
                    {!areFundal && (
                        <div className="absolute inset-0 flex items-center justify-center text-slate-400 text-sm p-6 text-center">
                            Porniți camera sau alegeți o fotografie a cofrajului, apoi încărcați planșa.
                        </div>
                    )}
                    {plansa && (
                        <img ref={imgRef} src={plansa} alt="Planșa de armare suprapusă" draggable={false}
                            className="absolute left-1/2 top-1/2 pointer-events-none"
                            style={{
                                width: '80%', opacity: opacitate,
                                mixBlendMode: fundal === 'alb' ? 'multiply' : 'screen',
                                transform: `translate(-50%, -50%) translate(${t.x}px, ${t.y}px) rotate(${t.r}deg) scale(${t.s})`,
                            }} />
                    )}
                    {blocat && plansa && <div className="absolute top-2 right-2 bg-black/60 text-white text-xs px-2 py-1 rounded">🔒 blocat</div>}
                </div>

                {plansa && (
                    <div className="space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                            <Slider label={`Transparență planșă: ${Math.round(opacitate * 100)}%`} min={0.1} max={1} step={0.05} value={opacitate} onChange={setOpacitate} />
                            <Slider label={`Scară: ${t.s.toFixed(2)}×`} min={0.1} max={5} step={0.01} value={t.s} onChange={s => setT(o => ({ ...o, s }))} />
                            <Slider label={`Rotire: ${t.r.toFixed(1)}°`} min={-180} max={180} step={0.5} value={t.r} onChange={r => setT(o => ({ ...o, r }))} />
                        </div>
                        <div className="flex flex-wrap gap-2 items-center">
                            <span className="text-sm text-slate-600">Planșa are fundal:</span>
                            {(['alb', 'negru'] as Fundal[]).map(f => (
                                <button key={f} onClick={() => setFundal(f)}
                                    className={`px-3 py-1 rounded-full text-sm font-semibold border ${fundal === f ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-300'}`}>
                                    {f === 'alb' ? 'alb (print)' : 'negru (AutoCAD)'}
                                </button>
                            ))}
                        </div>
                        <div className="flex flex-wrap gap-3">
                            <Btn variant="secondary" onClick={() => setBlocat(b => !b)}>{blocat ? 'Deblochează' : 'Blochează poziția'}</Btn>
                            {camera && <Btn variant="secondary" onClick={inghet}>{inghetat ? 'Reia imaginea live' : 'Îngheață imaginea'}</Btn>}
                            <Btn variant="secondary" onClick={() => setT(INITIAL)}>Resetează</Btn>
                            <Btn onClick={salveaza} disabled={!areFundal}>Salvează imaginea comparativă</Btn>
                        </div>
                    </div>
                )}
                <Note>Un deget mută planșa, două degete o măresc și o rotesc (pe calculator: rotița mouse-ului). Aliniați două repere cunoscute (de exemplu colțurile cofrajului), apoi blocați poziția. Cu fundalul alb, liniile planșei se văd peste imagine fără ca albul să acopere camera. Imaginea salvată poate fi atașată la procesul-verbal de lucrări ascunse.</Note>
            </div>
        </Card>
    );
};

const Slider: React.FC<{ label: string; min: number; max: number; step: number; value: number; onChange: (v: number) => void }> =
    ({ label, min, max, step, value, onChange }) => (
        <label className="block">
            <span className="block text-sm font-medium text-slate-600 mb-1">{label}</span>
            <input type="range" min={min} max={max} step={step} value={value} onChange={e => onChange(parseFloat(e.target.value))} className="w-full" />
        </label>
    );
