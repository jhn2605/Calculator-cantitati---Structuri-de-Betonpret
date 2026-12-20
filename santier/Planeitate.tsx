import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Card, Title, Btn, Num, Status, Note, LineChart } from './ui';
import { buildProfile, calibrationOffset, deviationFromBestFit, maxGapUnderRule, averageSlope } from './dsp';

interface Linie { id: number; nume: string; unghiuri: number[] }

const MEDIERE_MS = 1500;

export const Planeitate: React.FC = () => {
    const [pas, setPas] = useState(0.5);
    const [dreptar, setDreptar] = useState(2);
    const [toleranta, setToleranta] = useState(5);
    const [linii, setLinii] = useState<Linie[]>([{ id: 1, nume: 'Linia A', unghiuri: [] }]);
    const [activ, setActiv] = useState(1);
    const [offset, setOffset] = useState(0);
    const [cal0, setCal0] = useState<number | null>(null);

    // --- senzor de înclinare
    const [senzorPornit, setSenzorPornit] = useState(false);
    const [unghiLive, setUnghiLive] = useState<number | null>(null);
    const [citeste, setCiteste] = useState<string | null>(null);
    const [eroare, setEroare] = useState('');
    const fereastra = useRef<{ t: number; v: number }[]>([]);

    const onOrient = useRef((e: DeviceOrientationEvent) => {
        if (e.beta === null) return;
        const now = performance.now();
        fereastra.current.push({ t: now, v: e.beta });
        fereastra.current = fereastra.current.filter(p => now - p.t <= MEDIERE_MS);
    });

    useEffect(() => {
        if (!senzorPornit) return;
        const id = window.setInterval(() => {
            const w = fereastra.current;
            if (w.length) setUnghiLive(w.reduce((s, p) => s + p.v, 0) / w.length);
        }, 250);
        return () => clearInterval(id);
    }, [senzorPornit]);
    useEffect(() => () => window.removeEventListener('deviceorientation', onOrient.current), []);

    const pornesteSenzor = async () => {
        setEroare('');
        if (typeof DeviceOrientationEvent === 'undefined') { setEroare('Senzorul de înclinare nu e disponibil pe acest dispozitiv. Puteți introduce unghiurile manual.'); return; }
        const DOE = DeviceOrientationEvent as any;
        if (typeof DOE.requestPermission === 'function') {
            try { if (await DOE.requestPermission() !== 'granted') { setEroare('Accesul la senzor a fost refuzat.'); return; } }
            catch { setEroare('Nu s-a putut cere accesul la senzor.'); return; }
        }
        window.addEventListener('deviceorientation', onOrient.current);
        setSenzorPornit(true);
        window.setTimeout(() => { if (!fereastra.current.length) setEroare('Senzorul nu trimite date. Deschideți pagina pe telefon, prin HTTPS.'); }, 2000);
    };

    /** Așteaptă o fereastră completă de citiri stabile și întoarce media. */
    const citireStabila = (eticheta: string): Promise<number | null> => new Promise(resolve => {
        setCiteste(eticheta);
        fereastra.current = [];
        window.setTimeout(() => {
            const w = fereastra.current;
            setCiteste(null);
            if (w.length < 3) { setEroare('Prea puține citiri de la senzor.'); resolve(null); return; }
            const vals = w.map(p => p.v);
            const m = vals.reduce((s, v) => s + v, 0) / vals.length;
            const sd = Math.sqrt(vals.reduce((s, v) => s + (v - m) ** 2, 0) / vals.length);
            if (sd > 0.3) { setEroare('Telefonul s-a mișcat în timpul citirii. Repetați, fără să atingeți telefonul.'); resolve(null); return; }
            resolve(m);
        }, MEDIERE_MS + 200);
    });

    const linie = linii.find(l => l.id === activ) ?? linii[0];
    const setUnghiuri = (fn: (u: number[]) => number[]) =>
        setLinii(prev => prev.map(l => l.id === linie.id ? { ...l, unghiuri: fn(l.unghiuri) } : l));

    const adaugaCitire = async () => {
        setEroare('');
        const v = await citireStabila('Citesc punctul…');
        if (v !== null) setUnghiuri(u => [...u, +v.toFixed(3)]);
    };

    const calibreaza = async () => {
        setEroare('');
        if (cal0 === null) {
            const v = await citireStabila('Citire de calibrare 1/2…');
            if (v !== null) setCal0(v);
        } else {
            const v = await citireStabila('Citire de calibrare 2/2…');
            if (v !== null) { setOffset(+calibrationOffset(cal0, v).toFixed(3)); setCal0(null); }
        }
    };

    const linieNoua = () => {
        const id = Date.now();
        setLinii(prev => [...prev, { id, nume: `Linia ${String.fromCharCode(65 + prev.length)}`, unghiuri: [] }]);
        setActiv(id);
    };

    // --- calcule
    const analiza = (l: Linie) => {
        const prof = buildProfile(l.unghiuri.filter(Number.isFinite), pas, offset);
        const dev = deviationFromBestFit(prof);
        const gol = maxGapUnderRule(prof, dreptar);
        const panta = averageSlope(prof);
        const ampl = Math.max(...dev.map(p => p.h)) - Math.min(...dev.map(p => p.h));
        return { prof, dev, gol, panta, ampl };
    };
    const rez = useMemo(() => analiza(linie), [linie, pas, offset, dreptar]);
    const rezumat = useMemo(() => linii.filter(l => l.unghiuri.length >= 2).map(l => ({ l, r: analiza(l) })), [linii, pas, offset, dreptar]);
    const lungime = linie.unghiuri.length * pas;
    const destulPentruDreptar = lungime >= dreptar;

    return (
        <Card>
            <Title subtitle="Telefonul pus pe un dreptar sau o nivelă devine aparat de măsurat planeitatea: se mută cap la cap și se citește înclinarea în fiecare poziție.">
                Planeitatea plăcii
            </Title>

            <div className="space-y-6">
                <section className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <Num label="Lungime dreptar sub telefon" unit="m" value={pas} onChange={setPas} step={0.1} min={0.1} />
                    <Num label="Dreptar de verificare" unit="m" value={dreptar} onChange={setDreptar} step={0.5} min={0.5} />
                    <Num label="Gol admis sub dreptar" unit="mm" value={toleranta} onChange={setToleranta} step={0.5} min={0} />
                    <Num label="Corecție senzor" unit="°" value={offset} onChange={setOffset} step={0.01} />
                </section>
                <Note>Golul admis depinde de stratul următor (șapă, pardoseală, gresie). Luați valoarea din caietul de sarcini sau din normativul aplicabil.</Note>

                <section>
                    <h3 className="font-semibold text-slate-700 mb-2">Măsurare</h3>
                    <ol className="list-decimal list-inside text-sm text-slate-600 space-y-1 mb-3">
                        <li>Așezați telefonul pe dreptar, <b>cu partea de sus spre direcția de mers</b>.</li>
                        <li><b>Calibrare</b> (o dată): citire, apoi întoarceți telefonul cu 180° pe același loc și mai citiți o dată.</li>
                        <li>Mutați dreptarul cap la cap de-a lungul liniei și apăsați „Citește punctul” la fiecare poziție.</li>
                    </ol>
                    <div className="flex flex-wrap gap-3 items-center">
                        {!senzorPornit ? (
                            <Btn onClick={pornesteSenzor}>Pornește senzorul</Btn>
                        ) : (
                            <>
                                <div className="bg-slate-900 text-white rounded-lg px-4 py-2 font-mono text-lg min-w-[8rem] text-center">
                                    {unghiLive !== null ? `${(unghiLive - offset).toFixed(2)}°` : '—'}
                                </div>
                                <Btn onClick={adaugaCitire} disabled={!!citeste}>Citește punctul</Btn>
                                <Btn variant="secondary" onClick={calibreaza} disabled={!!citeste}>
                                    {cal0 === null ? 'Calibrare: citire 1' : 'Întors 180°: citire 2'}
                                </Btn>
                            </>
                        )}
                        {citeste && <span className="text-slate-600 font-semibold">{citeste} nu atingeți telefonul</span>}
                    </div>
                    {eroare && <div className="mt-3"><Status level="atentie">{eroare}</Status></div>}
                </section>

                <section>
                    <div className="flex flex-wrap gap-2 items-center mb-3">
                        {linii.map(l => (
                            <button key={l.id} onClick={() => setActiv(l.id)}
                                className={`px-3 py-1 rounded-full text-sm font-semibold border ${l.id === linie.id ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-300'}`}>
                                {l.nume} ({l.unghiuri.length})
                            </button>
                        ))}
                        <Btn variant="ghost" onClick={linieNoua}>+ Linie nouă</Btn>
                    </div>
                    <div className="flex flex-wrap gap-2">
                        {linie.unghiuri.map((u, i) => (
                            <div key={i} className="flex items-center gap-1 border rounded-lg px-2 py-1 bg-slate-50">
                                <span className="text-xs text-slate-500">{((i + 1) * pas).toFixed(1)} m</span>
                                <input type="number" step={0.01} value={u}
                                    onChange={e => { const v = parseFloat(e.target.value); setUnghiuri(arr => arr.map((x, j) => j === i ? v : x)); }}
                                    className="w-20 px-1 py-0.5 border rounded text-sm" aria-label={`Unghi la ${((i + 1) * pas).toFixed(1)} m`} />
                                <span className="text-xs">°</span>
                                <button onClick={() => setUnghiuri(arr => arr.filter((_, j) => j !== i))} className="text-slate-400 hover:text-red-600 px-1" aria-label="Șterge citirea">×</button>
                            </div>
                        ))}
                        <button onClick={() => setUnghiuri(arr => [...arr, 0])} className="border border-dashed rounded-lg px-3 py-1 text-sm text-slate-500 hover:bg-slate-50">+ manual</button>
                    </div>
                </section>

                {rez.prof.length >= 3 && (
                    <section className="space-y-4">
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                            <Stat label="Lungime măsurată" value={`${lungime.toFixed(1)} m`} />
                            <Stat label="Pantă generală" value={`${rez.panta.toFixed(1)} mm/m`} />
                            <Stat label="Denivelare (fără pantă)" value={`${rez.ampl.toFixed(1)} mm`} />
                            <Stat label={`Gol max. sub ${dreptar} m`} value={destulPentruDreptar ? `${rez.gol.gap.toFixed(1)} mm` : '—'} />
                        </div>
                        {destulPentruDreptar ? (
                            rez.gol.gap <= toleranta
                                ? <Status level="bun">Golul maxim sub dreptarul de {dreptar} m este {rez.gol.gap.toFixed(1)} mm, sub limita de {toleranta} mm.</Status>
                                : <Status level="problema">Gol de {rez.gol.gap.toFixed(1)} mm sub dreptarul de {dreptar} m, în jurul poziției {rez.gol.at.toFixed(1)} m (limita: {toleranta} mm).</Status>
                        ) : (
                            <Status level="atentie">Linia are {lungime.toFixed(1)} m; pentru verificarea cu dreptarul de {dreptar} m mai trebuie măsurat.</Status>
                        )}
                        <div>
                            <h4 className="text-sm font-semibold text-slate-600 mb-1">Profilul liniei, fără panta generală</h4>
                            <LineChart xs={rez.dev.map(p => p.x)} ys={rez.dev.map(p => p.h)} xLabel="Poziție (m)" yLabel="Abatere (mm)"
                                fmtX={v => v.toFixed(1)} fmtY={v => v.toFixed(1)} markers ariaLabel={`Profilul de planeitate pentru ${linie.nume}`}
                                refLines={[{ y: 0, label: 'plan mediu' }]} />
                        </div>
                        <div>
                            <h4 className="text-sm font-semibold text-slate-600 mb-1">Cotele reale față de punctul de start</h4>
                            <LineChart xs={rez.prof.map(p => p.x)} ys={rez.prof.map(p => p.h)} xLabel="Poziție (m)" yLabel="Cotă (mm)" height={160}
                                fmtX={v => v.toFixed(1)} fmtY={v => v.toFixed(1)} markers ariaLabel={`Cotele relative pentru ${linie.nume}`} />
                        </div>
                    </section>
                )}

                {rezumat.length > 1 && (
                    <section>
                        <h3 className="font-semibold text-slate-700 mb-2">Rezumat pe linii</h3>
                        <table className="w-full text-sm">
                            <thead><tr className="text-left text-slate-500"><th>Linie</th><th>Lungime</th><th>Pantă</th><th>Gol max.</th><th>Stare</th></tr></thead>
                            <tbody>{rezumat.map(({ l, r }) => {
                                const ok = l.unghiuri.length * pas >= dreptar ? r.gol.gap <= toleranta : null;
                                return (
                                    <tr key={l.id} className="border-t">
                                        <td className="py-1">{l.nume}</td><td>{(l.unghiuri.length * pas).toFixed(1)} m</td>
                                        <td>{r.panta.toFixed(1)} mm/m</td><td>{r.gol.gap.toFixed(1)} mm</td>
                                        <td>{ok === null ? 'incomplet' : ok ? '✔ conform' : '✖ neconform'}</td>
                                    </tr>
                                );
                            })}</tbody>
                        </table>
                    </section>
                )}
                <Note>Precizia depinde de senzorul telefonului (de obicei circa 0,1°, adică aproximativ 1 mm pe 0,5 m). Calibrarea prin întoarcere la 180° elimină eroarea sistematică a senzorului. Pentru recepții oficiale, confirmați zonele neconforme cu dreptarul și pana gradată.</Note>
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
