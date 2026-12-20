import React, { useState } from 'react';
import { GoogleGenAI, Type } from '@google/genai';
import { Card, Title, Btn, Num, Status, Note, fileToBase64, StatusLevel } from './ui';

let ai: GoogleGenAI | null = null;
try { ai = new GoogleGenAI({ apiKey: process.env.API_KEY as string }); } catch { ai = null; }

type TipElement = 'stalp' | 'grinda' | 'placa' | 'perete';
const TIPURI: Record<TipElement, string> = { stalp: 'Stâlp', grinda: 'Grindă', placa: 'Placă', perete: 'Perete / diafragmă' };
const DIAMETRE = [6, 8, 10, 12, 14, 16, 18, 20, 22, 25, 28, 32];

interface RezultatAI {
    bareLongitudinale: number | null;
    diametruLongitudinalMm: number | null;
    pasEtrieriCm: number | null;
    pasDirectia1Cm: number | null;
    pasDirectia2Cm: number | null;
    distantieriVizibili: boolean | null;
    probleme: string[];
    incredere: 'scazuta' | 'medie' | 'ridicata';
    comentariu: string;
}

interface Constatare { nivel: StatusLevel; text: string }

const SCHEMA = {
    type: Type.OBJECT,
    properties: {
        bareLongitudinale: { type: Type.INTEGER, nullable: true, description: 'Numărul total de bare longitudinale ale carcasei (stâlp/grindă). null dacă nu se pot număra sigur.' },
        diametruLongitudinalMm: { type: Type.NUMBER, nullable: true, description: 'Diametrul estimat al barelor principale, în mm. null dacă nu există referință de scară.' },
        pasEtrieriCm: { type: Type.NUMBER, nullable: true, description: 'Distanța medie dintre etrieri, în cm (stâlp/grindă).' },
        pasDirectia1Cm: { type: Type.NUMBER, nullable: true, description: 'Distanța dintre bare pe direcția 1, în cm (placă/perete).' },
        pasDirectia2Cm: { type: Type.NUMBER, nullable: true, description: 'Distanța dintre bare pe direcția 2, în cm (placă/perete).' },
        distantieriVizibili: { type: Type.BOOLEAN, nullable: true, description: 'Se văd distanțieri pentru acoperirea cu beton?' },
        probleme: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'Probleme vizibile: bare lipsă, etrieri lipsă sau neînchiși, legături lipsă, armătură pe cofraj fără distanțieri, rugină în exces, murdărie, înnădiri suspecte.' },
        incredere: { type: Type.STRING, enum: ['scazuta', 'medie', 'ridicata'], description: 'Încrederea în numărători și măsurători.' },
        comentariu: { type: Type.STRING, description: 'Observații scurte, în română, despre ce se vede și ce nu se poate verifica din poză.' },
    },
    required: ['probleme', 'incredere', 'comentariu'],
};

function compara(tip: TipElement, p: Proiect, r: RezultatAI): Constatare[] {
    const out: Constatare[] = [];
    const pas = (nume: string, proiect: number, real: number | null) => {
        if (real === null || !Number.isFinite(proiect)) return;
        const dif = real - proiect;
        if (dif > Math.max(2, proiect * 0.15)) out.push({ nivel: 'problema', text: `${nume}: ~${real.toFixed(0)} cm în poză față de ${proiect} cm în proiect (prea rar).` });
        else if (dif < -Math.max(2, proiect * 0.15)) out.push({ nivel: 'atentie', text: `${nume}: ~${real.toFixed(0)} cm față de ${proiect} cm (mai des decât în proiect).` });
        else out.push({ nivel: 'bun', text: `${nume}: ~${real.toFixed(0)} cm, corespunde cu ${proiect} cm din proiect.` });
    };
    if (tip === 'stalp' || tip === 'grinda') {
        if (r.bareLongitudinale !== null && Number.isFinite(p.nrBare)) {
            const dif = p.nrBare - r.bareLongitudinale;
            if (dif > 0) out.push({ nivel: 'problema', text: `Lipsesc ${dif} ${dif === 1 ? 'bară' : 'bare'} Ø${p.diametru}: în poză se văd ${r.bareLongitudinale}, în proiect sunt ${p.nrBare}.` });
            else if (dif < 0) out.push({ nivel: 'atentie', text: `În poză apar ${r.bareLongitudinale} bare, mai multe decât cele ${p.nrBare} din proiect. Verificați dacă nu sunt bare de montaj.` });
            else out.push({ nivel: 'bun', text: `Numărul de bare longitudinale (${p.nrBare}) corespunde.` });
        }
        pas('Pas etrieri', p.pasEtrieri, r.pasEtrieriCm);
    } else {
        pas('Pas bare direcția 1', p.pas1, r.pasDirectia1Cm);
        pas('Pas bare direcția 2', p.pas2, r.pasDirectia2Cm);
    }
    if (r.diametruLongitudinalMm !== null) {
        const idx = (d: number) => DIAMETRE.reduce((b, x, i) => Math.abs(x - d) < Math.abs(DIAMETRE[b] - d) ? i : b, 0);
        const dIdx = idx(r.diametruLongitudinalMm), pIdx = idx(p.diametru);
        if (dIdx < pIdx) out.push({ nivel: 'problema', text: `Diametrul barelor pare ~Ø${DIAMETRE[dIdx]}, mai mic decât Ø${p.diametru} din proiect. Măsurați cu șublerul.` });
        else if (dIdx > pIdx) out.push({ nivel: 'atentie', text: `Diametrul barelor pare ~Ø${DIAMETRE[dIdx]}, față de Ø${p.diametru} din proiect.` });
        else out.push({ nivel: 'bun', text: `Diametrul aparent (~Ø${DIAMETRE[dIdx]}) corespunde.` });
    }
    if (r.distantieriVizibili === false) out.push({ nivel: 'atentie', text: 'Nu se văd distanțieri: verificați acoperirea cu beton înainte de turnare.' });
    r.probleme.forEach(t => out.push({ nivel: 'atentie', text: t }));
    return out;
}

interface Proiect { nrBare: number; diametru: number; pasEtrieri: number; pas1: number; pas2: number }

export const VerificareArmatura: React.FC = () => {
    const [tip, setTip] = useState<TipElement>('stalp');
    const [proiect, setProiect] = useState<Proiect>({ nrBare: 8, diametru: 16, pasEtrieri: 15, pas1: 15, pas2: 15 });
    const [referinta, setReferinta] = useState(true);
    const [poza, setPoza] = useState<{ data: string; mimeType: string; url: string } | null>(null);
    const [loading, setLoading] = useState(false);
    const [eroare, setEroare] = useState('');
    const [rez, setRez] = useState<RezultatAI | null>(null);

    const set = (k: keyof Proiect) => (v: number) => setProiect(p => ({ ...p, [k]: v }));
    const carcasa = tip === 'stalp' || tip === 'grinda';

    const alegePoza = async (f: File | undefined) => {
        if (!f) return;
        setRez(null); setEroare('');
        setPoza(await fileToBase64(f));
    };

    const verifica = async () => {
        if (!poza) return;
        if (!ai) { setEroare('Clientul AI nu e inițializat. Verificați cheia API (VITE_API_KEY).'); return; }
        setLoading(true); setEroare(''); setRez(null);
        const asteptat = carcasa
            ? `${proiect.nrBare} bare longitudinale Ø${proiect.diametru} mm, etrieri la ${proiect.pasEtrieri} cm`
            : `bare Ø${proiect.diametru} mm la ${proiect.pas1} cm pe direcția 1 și la ${proiect.pas2} cm pe direcția 2`;
        const prompt = `Ești diriginte de șantier și verifici armătura înainte de turnarea betonului (recepție lucrări ascunse).
Elementul din fotografie: ${TIPURI[tip]}. Conform proiectului: ${asteptat}.
${referinta ? 'În fotografie există o referință de scară (ruletă, metru sau obiect cunoscut): folosește-o pentru distanțe și diametre.' : 'Nu există o referință de scară sigură: dă diametre și distanțe doar dacă le poți deduce credibil, altfel null.'}
Numără ce vezi efectiv în fotografie. Nu presupune că proiectul e respectat și nu ghici: dacă o valoare nu se vede clar, întoarce null și explică în comentariu.
Pentru stâlpi și grinzi, numără barele longitudinale din toată carcasa (inclusiv colțurile), dacă sunt vizibile.`;
        try {
            const res = await ai.models.generateContent({
                model: 'gemini-2.5-flash',
                contents: [{ role: 'user', parts: [{ inlineData: { mimeType: poza.mimeType, data: poza.data } }, { text: prompt }] }],
                config: { responseMimeType: 'application/json', responseSchema: SCHEMA as any },
            });
            const j = JSON.parse(res.text ?? '{}');
            setRez({
                bareLongitudinale: j.bareLongitudinale ?? null,
                diametruLongitudinalMm: j.diametruLongitudinalMm ?? null,
                pasEtrieriCm: j.pasEtrieriCm ?? null,
                pasDirectia1Cm: j.pasDirectia1Cm ?? null,
                pasDirectia2Cm: j.pasDirectia2Cm ?? null,
                distantieriVizibili: j.distantieriVizibili ?? null,
                probleme: Array.isArray(j.probleme) ? j.probleme : [],
                incredere: j.incredere ?? 'scazuta',
                comentariu: j.comentariu ?? '',
            });
        } catch (e) {
            console.error(e);
            setEroare('Analiza AI a eșuat. Verificați conexiunea și cheia API, apoi reîncercați.');
        } finally { setLoading(false); }
    };

    const constatari = rez ? compara(tip, proiect, rez) : [];
    const nrProbleme = constatari.filter(c => c.nivel === 'problema').length;

    return (
        <Card>
            <Title subtitle="Fotografiați armătura înainte de turnare. AI-ul numără barele și estimează pașii, iar programul le compară cu planșa.">
                Verificarea armăturii din poză
            </Title>
            <div className="space-y-5">
                <section className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    <label className="block">
                        <span className="block text-sm font-medium text-slate-600 mb-1">Element</span>
                        <select value={tip} onChange={e => { setTip(e.target.value as TipElement); setRez(null); }} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                            {Object.entries(TIPURI).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                        </select>
                    </label>
                    <label className="block">
                        <span className="block text-sm font-medium text-slate-600 mb-1">Diametru bare principale</span>
                        <select value={proiect.diametru} onChange={e => set('diametru')(+e.target.value)} className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white">
                            {DIAMETRE.map(d => <option key={d} value={d}>Ø{d}</option>)}
                        </select>
                    </label>
                    {carcasa ? (
                        <>
                            <Num label="Nr. bare longitudinale" value={proiect.nrBare} onChange={set('nrBare')} step={1} min={2} />
                            <Num label="Pas etrieri" unit="cm" value={proiect.pasEtrieri} onChange={set('pasEtrieri')} step={1} min={5} />
                        </>
                    ) : (
                        <>
                            <Num label="Pas direcția 1" unit="cm" value={proiect.pas1} onChange={set('pas1')} step={1} min={5} />
                            <Num label="Pas direcția 2" unit="cm" value={proiect.pas2} onChange={set('pas2')} step={1} min={5} />
                        </>
                    )}
                </section>
                <label className="flex items-center gap-2 text-sm text-slate-700">
                    <input type="checkbox" checked={referinta} onChange={e => setReferinta(e.target.checked)} />
                    În poză e o ruletă sau un metru desfăcut lângă armătură (recomandat, pentru pași și diametre)
                </label>

                <section className="flex flex-wrap gap-3 items-center">
                    <label className="px-4 py-2 rounded-lg font-semibold bg-slate-200 hover:bg-slate-300 text-slate-800 cursor-pointer">
                        {poza ? 'Altă poză' : 'Fotografiază / alege poza'}
                        <input type="file" accept="image/*" capture="environment" className="hidden" onChange={e => alegePoza(e.target.files?.[0])} />
                    </label>
                    <Btn onClick={verifica} disabled={!poza || loading}>{loading ? 'Analizez…' : 'Verifică armătura'}</Btn>
                </section>

                {poza && <img src={poza.url} alt="Fotografia armăturii de verificat" className="max-h-96 rounded-lg border mx-auto" />}
                {eroare && <Status level="problema">{eroare}</Status>}

                {rez && (
                    <section className="space-y-3">
                        <div className={`rounded-xl p-4 text-center font-bold text-lg ${nrProbleme ? 'bg-red-600 text-white' : 'bg-green-700 text-white'}`}>
                            {nrProbleme ? `✖ ${nrProbleme} ${nrProbleme === 1 ? 'neconformitate' : 'neconformități'}: nu turnați până nu se verifică` : '✔ Nicio neconformitate detectată în poză'}
                        </div>
                        {constatari.map((c, i) => <Status key={i} level={c.nivel}>{c.text}</Status>)}
                        <p className="text-sm text-slate-600"><b>Încredere AI:</b> {{ scazuta: 'scăzută', medie: 'medie', ridicata: 'ridicată' }[rez.incredere]}. {rez.comentariu}</p>
                    </section>
                )}
                <Note>Rezultatul AI e un ajutor la recepție, nu o înlocuiește. Barele din spate pot fi ascunse în poză: fotografiați din mai multe unghiuri și confirmați neconformitățile cu ruleta și șublerul. Procesul-verbal de lucrări ascunse rămâne responsabilitatea dirigintelui de șantier.</Note>
            </div>
        </Card>
    );
};
