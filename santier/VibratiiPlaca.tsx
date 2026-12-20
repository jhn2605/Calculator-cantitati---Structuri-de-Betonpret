import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Card, Title, Btn, Num, Status, Note, LineChart } from './ui';
import {
    Sample, estimateSampleRate, resampleUniform, detrend, amplitudeSpectrum, findPeak,
    plateFrequency, vibrationVerdict, Rezemare, PeakResult, Spectrum,
} from './dsp';

const CLASE_E: Record<string, number> = { // Ecm (GPa), SR EN 1992-1-1
    'C16/20': 29, 'C20/25': 30, 'C25/30': 31, 'C30/37': 33, 'C35/45': 34,
};

const DURATA_S = 10;

interface Masurare { id: number; fs: number; peak: PeakResult; ora: string }

type Faza = 'gata' | 'numaratoare' | 'inregistrare';

/** Semnal de test: placă cu frecvența f și amortizare ζ, lovită la t = 1 s. */
function semnalDemo(f: number, zeta: number): Sample[] {
    const s: Sample[] = [];
    const w = 2 * Math.PI * f;
    for (let t = 0; t < DURATA_S; t += 0.01 + (Math.random() - 0.5) * 0.002) {
        const resp = t > 1 ? 0.3 * Math.exp(-zeta * w * (t - 1)) * Math.sin(w * Math.sqrt(1 - zeta * zeta) * (t - 1)) : 0;
        s.push({ t, a: 9.81 + resp + 0.01 * (Math.random() - 0.5) });
    }
    return s;
}

export const VibratiiPlaca: React.FC = () => {
    // --- estimare teoretică
    const [a, setA] = useState(5);
    const [b, setB] = useState(6);
    const [h, setH] = useState(0.15);
    const [clasa, setClasa] = useState('C25/30');
    const [masaSupl, setMasaSupl] = useState(150);
    const [rezemare, setRezemare] = useState<Rezemare>('partial');
    const fTeor = useMemo(() => {
        if (![a, b, h, masaSupl].every(v => Number.isFinite(v) && v > 0)) return null;
        return plateFrequency({ a, b, h, E: CLASE_E[clasa], masaSupl, rezemare });
    }, [a, b, h, clasa, masaSupl, rezemare]);

    // --- măsurare
    const [faza, setFaza] = useState<Faza>('gata');
    const [secunde, setSecunde] = useState(0);
    const [eroare, setEroare] = useState('');
    const [semnal, setSemnal] = useState<Sample[] | null>(null);
    const [istoric, setIstoric] = useState<Masurare[]>([]);
    const buf = useRef<Sample[]>([]);
    const t0 = useRef(0);
    const timers = useRef<number[]>([]);

    const handler = useRef((e: DeviceMotionEvent) => {
        const z = e.accelerationIncludingGravity?.z;
        if (z === null || z === undefined) return;
        if (!t0.current) t0.current = e.timeStamp;
        buf.current.push({ t: (e.timeStamp - t0.current) / 1000, a: z });
    });

    const opreste = () => {
        window.removeEventListener('devicemotion', handler.current);
        timers.current.forEach(clearTimeout);
        timers.current = [];
    };
    useEffect(() => opreste, []);

    const beep = () => {
        try {
            const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
            const o = ctx.createOscillator(); o.frequency.value = 880; o.connect(ctx.destination);
            o.start(); o.stop(ctx.currentTime + 0.15);
        } catch { /* fără sunet */ }
    };

    const analizeaza = (s: Sample[]) => {
        const fs = estimateSampleRate(s);
        if (s.length < 50 || fs < 20) {
            setEroare(`Senzorul a trimis prea puține date (${s.length} citiri, ${fs.toFixed(0)} Hz). Încercați alt browser (Chrome pe Android, Safari pe iPhone).`);
            return;
        }
        const x = detrend(resampleUniform(s, fs));
        const spec = amplitudeSpectrum(x, fs);
        const peak = findPeak(spec, 2, Math.min(40, fs * 0.45));
        if (!peak) { setEroare('Nu s-a găsit niciun vârf în semnal. Repetați măsurarea.'); return; }
        setSemnal(s);
        setIstoric(prev => [{ id: Date.now(), fs, peak, ora: new Date().toLocaleTimeString('ro-RO') }, ...prev]);
    };

    const start = async () => {
        setEroare('');
        if (typeof DeviceMotionEvent === 'undefined') {
            setEroare('Acest dispozitiv nu are accelerometru accesibil din browser. Deschideți pagina pe telefon (prin HTTPS).');
            return;
        }
        const DME = DeviceMotionEvent as any;
        if (typeof DME.requestPermission === 'function') {
            try {
                if (await DME.requestPermission() !== 'granted') { setEroare('Accesul la senzorul de mișcare a fost refuzat.'); return; }
            } catch { setEroare('Nu s-a putut cere accesul la senzorul de mișcare.'); return; }
        }
        buf.current = []; t0.current = 0;
        setFaza('numaratoare'); setSecunde(3);
        [2, 1].forEach((v, i) => timers.current.push(window.setTimeout(() => setSecunde(v), (i + 1) * 1000)));
        timers.current.push(window.setTimeout(() => {
            beep();
            window.addEventListener('devicemotion', handler.current);
            setFaza('inregistrare'); setSecunde(DURATA_S);
            for (let k = 1; k < DURATA_S; k++) timers.current.push(window.setTimeout(() => setSecunde(DURATA_S - k), k * 1000));
            timers.current.push(window.setTimeout(() => {
                opreste(); beep(); setFaza('gata');
                analizeaza(buf.current.slice());
            }, DURATA_S * 1000));
        }, 3000));
    };

    const anuleaza = () => { opreste(); setFaza('gata'); };

    // --- rezultat curent
    const ultim = istoric[0];
    const spectru: Spectrum | null = useMemo(() => {
        if (!semnal || !ultim) return null;
        const x = detrend(resampleUniform(semnal, ultim.fs));
        return amplitudeSpectrum(x, ultim.fs);
    }, [semnal, ultim]);

    const graficSpectru = useMemo(() => {
        if (!spectru || !ultim) return null;
        const fMax = Math.min(40, ultim.fs * 0.45);
        const xs: number[] = [], ys: number[] = [];
        spectru.freq.forEach((f, i) => { if (f >= 1 && f <= fMax) { xs.push(f); ys.push(spectru.amp[i] * 1000); } });
        return { xs, ys };
    }, [spectru, ultim]);

    const graficTimp = useMemo(() => {
        if (!semnal || semnal.length < 2) return null;
        const step = Math.max(1, Math.floor(semnal.length / 600));
        const mean = semnal.reduce((s, p) => s + p.a, 0) / semnal.length;
        const pts = semnal.filter((_, i) => i % step === 0);
        return { xs: pts.map(p => p.t), ys: pts.map(p => p.a - mean) };
    }, [semnal]);

    const medie = istoric.length ? istoric.reduce((s, m) => s + m.peak.frequency, 0) / istoric.length : null;
    const verdict = medie !== null ? vibrationVerdict(medie) : null;
    const clar = ultim ? ultim.peak.prominence >= 8 : false;

    return (
        <Card>
            <Title subtitle="Telefonul devine senzor de vibrații: măsoară frecvența proprie a plăcii și o compară cu valoarea teoretică.">
                Placa care vibrează
            </Title>

            <div className="space-y-6">
                <section>
                    <h3 className="font-semibold text-slate-700 mb-3">1. Estimare teoretică (opțional)</h3>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                        <Num label="Deschidere a" unit="m" value={a} onChange={setA} step={0.1} />
                        <Num label="Deschidere b" unit="m" value={b} onChange={setB} step={0.1} />
                        <Num label="Grosime placă" unit="m" value={h} onChange={setH} step={0.01} />
                        <label className="block">
                            <span className="block text-sm font-medium text-slate-600 mb-1">Clasa betonului</span>
                            <select value={clasa} onChange={e => setClasa(e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                                {Object.keys(CLASE_E).map(c => <option key={c}>{c}</option>)}
                            </select>
                        </label>
                        <Num label="Masă finisaje + mobilier" unit="kg/m²" value={masaSupl} onChange={setMasaSupl} step={10} />
                        <label className="block">
                            <span className="block text-sm font-medium text-slate-600 mb-1">Rezemare pe contur</span>
                            <select value={rezemare} onChange={e => setRezemare(e.target.value as Rezemare)} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                                <option value="simplu">Simplu rezemată</option>
                                <option value="partial">Parțial încastrată (continuă)</option>
                                <option value="incastrat">Încastrată</option>
                            </select>
                        </label>
                    </div>
                    {fTeor !== null && (
                        <p className="mt-3 text-slate-700">Frecvența proprie estimată: <span className="text-2xl font-bold text-slate-900">{fTeor.toFixed(1)} Hz</span></p>
                    )}
                    <Note>Formula plăcii dreptunghiulare izotrope (modul 1), beton nefisurat, ν = 0,2, ρ = 2500 kg/m³. Pentru o placă pe o singură direcție dați b mult mai mare decât a.</Note>
                </section>

                <section>
                    <h3 className="font-semibold text-slate-700 mb-3">2. Măsurare pe șantier</h3>
                    <ol className="list-decimal list-inside text-sm text-slate-600 space-y-1 mb-4">
                        <li>Puneți telefonul pe <b>mijlocul plăcii</b>, culcat, cu ecranul în sus, fără husă moale.</li>
                        <li>Apăsați „Pornește”, îndepărtați-vă la circa 1 m și așteptați bipul.</li>
                        <li>După bip, <b>săriți o dată</b> pe călcâie (sau loviți placa cu un ciocan de cauciuc), apoi stați nemișcat.</li>
                        <li>Repetați de 2–3 ori; se face media.</li>
                    </ol>
                    <div className="flex flex-wrap gap-3 items-center">
                        {faza === 'gata' ? (
                            <>
                                <Btn onClick={start}>Pornește măsurarea</Btn>
                                <Btn variant="secondary" onClick={() => { setEroare(''); analizeaza(semnalDemo(fTeor ?? 9, 0.02)); }}>Semnal demo (simulat)</Btn>
                                {istoric.length > 0 && <Btn variant="ghost" onClick={() => { setIstoric([]); setSemnal(null); }}>Șterge măsurările</Btn>}
                            </>
                        ) : (
                            <>
                                <div className="text-lg font-bold text-slate-800">
                                    {faza === 'numaratoare' ? `Pregătiți-vă… ${secunde}` : `Înregistrare: ${secunde} s — săriți acum!`}
                                </div>
                                <Btn variant="danger" onClick={anuleaza}>Anulează</Btn>
                            </>
                        )}
                    </div>
                    {eroare && <div className="mt-3"><Status level="problema">{eroare}</Status></div>}
                </section>

                {ultim && (
                    <section className="space-y-4">
                        <h3 className="font-semibold text-slate-700">3. Rezultat</h3>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                            <Stat label="Frecvența măsurată" value={`${ultim.peak.frequency.toFixed(2)} Hz`} />
                            <Stat label={`Media (${istoric.length} măs.)`} value={`${medie!.toFixed(2)} Hz`} />
                            <Stat label="Amortizare estimată" value={ultim.peak.dampingRatio !== null ? `${(ultim.peak.dampingRatio * 100).toFixed(1)} %` : '—'} />
                            <Stat label="Rată senzor" value={`${ultim.fs.toFixed(0)} Hz`} />
                        </div>
                        {!clar && <Status level="atentie">Vârful din spectru nu e clar (semnal slab sau zgomot). Repetați cu o săritură mai fermă, telefonul la mijlocul plăcii.</Status>}
                        {ultim.fs < 50 && <Status level="atentie">Senzorul eșantionează doar la {ultim.fs.toFixed(0)} Hz, deci frecvențele peste {(ultim.fs * 0.45).toFixed(0)} Hz nu pot fi măsurate.</Status>}
                        {verdict && <Status level={verdict.nivel}>{verdict.text}</Status>}
                        {fTeor !== null && medie !== null && (
                            <Status level={Math.abs(medie - fTeor) / fTeor <= 0.25 ? 'bun' : 'atentie'}>
                                Măsurat {medie.toFixed(1)} Hz față de {fTeor.toFixed(1)} Hz teoretic ({((medie / fTeor - 1) * 100).toFixed(0)} %).{' '}
                                {Math.abs(medie - fTeor) / fTeor <= 0.25
                                    ? 'Comportarea plăcii corespunde ipotezelor de calcul.'
                                    : medie < fTeor
                                        ? 'Placa e mai flexibilă decât în calcul: posibil fisurată, rezemare mai slabă sau masă mai mare. Merită investigat.'
                                        : 'Placa e mai rigidă decât în calcul: rezemare mai fermă sau pereți care conlucrează.'}
                            </Status>
                        )}
                        {graficSpectru && (
                            <div>
                                <h4 className="text-sm font-semibold text-slate-600 mb-1">Spectrul vibrației (vârful = frecvența proprie)</h4>
                                <LineChart xs={graficSpectru.xs} ys={graficSpectru.ys} xLabel="Frecvență (Hz)" yLabel="Amplitudine (mm/s²)"
                                    fmtX={v => v.toFixed(1)} fmtY={v => v.toFixed(1)} ariaLabel="Spectrul de amplitudine al vibrației plăcii"
                                    refLines={[{ x: ultim.peak.frequency, label: `${ultim.peak.frequency.toFixed(2)} Hz` }, ...(fTeor ? [{ x: fTeor, label: 'teoretic' }] : [])]} />
                            </div>
                        )}
                        {graficTimp && (
                            <div>
                                <h4 className="text-sm font-semibold text-slate-600 mb-1">Semnalul înregistrat</h4>
                                <LineChart xs={graficTimp.xs} ys={graficTimp.ys} xLabel="Timp (s)" yLabel="Accelerație (m/s²)" height={160}
                                    fmtX={v => v.toFixed(1)} fmtY={v => v.toFixed(2)} ariaLabel="Accelerația verticală în timp" />
                            </div>
                        )}
                        {istoric.length > 1 && (
                            <table className="w-full text-sm">
                                <thead><tr className="text-left text-slate-500"><th>Ora</th><th>Frecvență</th><th>Amortizare</th><th>Claritate vârf</th></tr></thead>
                                <tbody>{istoric.map(m => (
                                    <tr key={m.id} className="border-t">
                                        <td className="py-1">{m.ora}</td><td>{m.peak.frequency.toFixed(2)} Hz</td>
                                        <td>{m.peak.dampingRatio !== null ? `${(m.peak.dampingRatio * 100).toFixed(1)} %` : '—'}</td>
                                        <td>{m.peak.prominence >= 8 ? 'clar' : 'slab'}</td>
                                    </tr>
                                ))}</tbody>
                            </table>
                        )}
                        <Note>Praguri orientative uzuale pentru planșee de locuințe și birouri. Măsurarea cu telefonul e o verificare rapidă, nu înlocuiește o expertiză dinamică cu accelerometre calibrate. Amortizarea e aproximativă (metoda lățimii de bandă).</Note>
                    </section>
                )}
            </div>
        </Card>
    );
};

const Stat: React.FC<{ label: string; value: string }> = ({ label, value }) => (
    <div className="bg-slate-50 rounded-lg p-3 border border-slate-200">
        <div className="text-xs text-slate-500">{label}</div>
        <div className="text-lg font-bold text-slate-900">{value}</div>
    </div>
);
