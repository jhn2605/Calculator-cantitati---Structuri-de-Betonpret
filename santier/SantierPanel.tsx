import React, { useState } from 'react';
import { VibratiiPlaca } from './VibratiiPlaca';
import { Planeitate } from './Planeitate';
import { VerificareArmatura } from './VerificareArmatura';
import { PlansaSuprapusa } from './PlansaSuprapusa';

const MODULE = [
    { k: 'vibratii', titlu: 'Placa care vibrează', desc: 'Frecvența proprie, măsurată cu accelerometrul', C: VibratiiPlaca },
    { k: 'planeitate', titlu: 'Planeitatea plăcii', desc: 'Profil și gol sub dreptar, din înclinări', C: Planeitate },
    { k: 'armatura', titlu: 'Armătura din poză', desc: 'AI numără barele și verifică pașii', C: VerificareArmatura },
    { k: 'plansa', titlu: 'Planșa peste cameră', desc: 'Suprapunere planșă – cofraj real', C: PlansaSuprapusa },
] as const;

export const SantierPanel: React.FC = () => {
    const [activ, setActiv] = useState<string>(MODULE[0].k);
    const M = MODULE.find(m => m.k === activ) ?? MODULE[0];
    return (
        <div className="max-w-4xl mx-auto space-y-6">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {MODULE.map(m => (
                    <button key={m.k} onClick={() => setActiv(m.k)}
                        className={`text-left rounded-xl p-4 border transition ${m.k === activ ? 'bg-blue-600 text-white border-blue-600 shadow-lg' : 'bg-white text-slate-800 border-slate-200 hover:border-blue-400'}`}>
                        <div className="font-bold">{m.titlu}</div>
                        <div className={`text-xs mt-1 ${m.k === activ ? 'text-blue-100' : 'text-slate-500'}`}>{m.desc}</div>
                    </button>
                ))}
            </div>
            {/* toate modulele rămân montate, ca măsurările să nu se piardă la comutare */}
            {MODULE.map(m => <div key={m.k} className={m.k === M.k ? '' : 'hidden'}><m.C /></div>)}
            <p className="text-xs text-center text-slate-500">Senzorii și camera funcționează doar pe telefon, cu pagina deschisă prin HTTPS.</p>
        </div>
    );
};
